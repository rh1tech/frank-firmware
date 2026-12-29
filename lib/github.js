// The GitHub API with an ETag cache: an unchanged answer is a 304, which
// does not count against the hourly limit when a token is given.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export const readJson = (p, d) => { try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return d; } };
export function writeAtomic(path, data) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp-${process.pid}`;
  writeFileSync(tmp, data);
  renameSync(tmp, path);
}

export class GitHub {
  constructor({ cacheFile, token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN, fetch: f = globalThis.fetch } = {}) {
    this.cacheFile = cacheFile;
    this.cache = cacheFile ? readJson(cacheFile, {}) : {};
    this.used = {};
    this.token = token;
    this.fetch = f;
    this.calls = 0;
    this.unchanged = 0;
  }

  /** The JSON of an API path (reduced by pick, so the cache stays small); null for a 404. */
  async api(path, pick = (x) => x) {
    const headers = { Accept: 'application/vnd.github+json', 'User-Agent': 'frank-firmware-hub' };
    if (this.token) headers.Authorization = `Bearer ${this.token}`;
    const prev = this.cache[path];
    if (prev) this.used[path] = prev; // kept even when this call fails
    if (prev?.etag) headers['If-None-Match'] = prev.etag;
    this.calls++;
    const res = await this.fetch(`https://api.github.com${path}`, { headers, signal: AbortSignal.timeout(30000) });
    if (res.status === 304 && prev) { this.unchanged++; return prev.body; }
    if (res.status === 404 || res.status === 409) return null; // 409: an empty repository
    if (!res.ok) {
      const left = res.headers.get('x-ratelimit-remaining');
      throw new Error(`GitHub answered ${res.status} for ${path}${left === '0' ? ' (hourly limit reached)' : ''}`);
    }
    const body = pick(await res.json());
    this.used[path] = { etag: res.headers.get('etag'), body };
    return body;
  }

  repo(repo) {
    return this.api(`/repos/${repo}`, (r) => ({ id: r.id, private: r.private, archived: r.archived, full_name: r.full_name }));
  }

  /** The files of the repository's frank/ folder: { path: { sha, size } }, or null. */
  async manifestTree(repo) {
    const t = await this.api(`/repos/${repo}/git/trees/HEAD:frank?recursive=1`, (r) =>
      Object.fromEntries((r.tree ?? []).filter((x) => x.type === 'blob' && x.mode !== '120000').map((x) => [x.path, { sha: x.sha, size: x.size }])));
    return t && t['firmware.json'] ? t : null;
  }

  /** The files directly in a folder of the repository: { path: { sha, size } }; empty when there is none. */
  async folder(repo, dir) {
    return await this.api(`/repos/${repo}/git/trees/${encodeURIComponent(`HEAD:${dir}`)}`, (r) =>
      Object.fromEntries((r.tree ?? []).filter((x) => x.type === 'blob' && x.mode !== '120000').map((x) => [`${dir}/${x.path}`, { sha: x.sha, size: x.size }]))) ?? {};
  }

  /** A blob's bytes, verified against its sha. */
  async blob(repo, sha) {
    const headers = { Accept: 'application/vnd.github.raw+json', 'User-Agent': 'frank-firmware-hub' };
    if (this.token) headers.Authorization = `Bearer ${this.token}`;
    this.calls++;
    const res = await this.fetch(`https://api.github.com/repos/${repo}/git/blobs/${sha}`, { headers, signal: AbortSignal.timeout(60000) });
    if (!res.ok) throw new Error(`GitHub answered ${res.status} for a file of ${repo}`);
    const buf = Buffer.from(await res.arrayBuffer());
    const got = createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex');
    if (got !== sha) throw new Error(`a file of ${repo} arrived damaged`);
    return buf;
  }

  /** The release an entry follows, or null. */
  async release(repo, { pin, tagPattern } = {}) {
    const pick = (r) => ({
      tag: r.tag_name, name: r.name || r.tag_name, published_at: r.published_at, html_url: r.html_url,
      prerelease: !!r.prerelease, draft: !!r.draft,
      assets: (r.assets ?? []).filter((a) => a.state === 'uploaded').map((a) => ({
        id: a.id, name: a.name, size: a.size, url: a.browser_download_url, updated_at: a.updated_at,
        sha256: /^sha256:([0-9a-f]{64})$/.exec(a.digest ?? '')?.[1] ?? null,
      })),
    });
    if (pin) return this.api(`/repos/${repo}/releases/tags/${encodeURIComponent(pin)}`, pick);
    if (!tagPattern) return this.api(`/repos/${repo}/releases/latest`, pick);
    const list = await this.api(`/repos/${repo}/releases?per_page=100`, (l) => l.map(pick)) ?? [];
    const re = tagRegExp(tagPattern);
    return list.filter((r) => !r.draft && !r.prerelease && re.test(r.tag))
      .sort((a, b) => b.published_at.localeCompare(a.published_at))[0] ?? null;
  }

  async download(url, max) {
    const res = await this.fetch(url, { headers: { 'User-Agent': 'frank-firmware-hub' }, signal: AbortSignal.timeout(300000) });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    const parts = [];
    let n = 0;
    for await (const c of res.body) {
      n += c.length;
      if (n > max) throw new Error(`${url} is larger than ${max >> 20} MB`);
      parts.push(c);
    }
    return Buffer.concat(parts);
  }

  save() { if (this.cacheFile) writeAtomic(this.cacheFile, JSON.stringify(this.used)); }
}

/** "v.{version}-vector" as a RegExp with the version as its group. */
export const tagRegExp = (p) =>
  new RegExp(`^${p.split('{version}').map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('(\\d[A-Za-z0-9._]*)')}$`);
