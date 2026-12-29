// The catalogue: every catalog/<slug>/ joined with its repository's frank/
// folder and its latest release.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { GitHub, readJson, tagRegExp, writeAtomic } from './github.js';
import { imageProblem, imageSize } from './image.js';
import { entryProblems, LANGS, manifestProblems, picturesOf, withTranslations } from './manifest.js';
import { BOARDS, versionOf } from './names.js';
import { describeRelease } from './release.js';
import { inspectUf2, MAX_UF2 } from './uf2.js';

export const sha256 = (b) => createHash('sha256').update(b).digest('hex');
const parse = (text, what) => {
  try { return JSON.parse(text); } catch (e) { throw new Error(`${what} is not valid JSON: ${e.message}`); }
};
const fail = (list) => { if (list.length) throw new Error(list.join('\n')); };

/** The manifest and its pictures ({ path: Buffer }) of a folder on disk. */
export function localManifest(dir, slug) {
  const m = parse(readFileSync(join(dir, 'firmware.json'), 'utf8'), 'firmware.json');
  fail(manifestProblems(m, slug));
  const pictures = {};
  for (const p of picturesOf(m)) {
    if (!existsSync(join(dir, p))) fail([`${p}: the manifest names it, but it is not there`]);
    pictures[p] = readFileSync(join(dir, p));
  }
  fail(Object.entries(pictures).map(([p, b]) => imageProblem(p, b)).filter(Boolean));
  return { manifest: m, pictures };
}

const MAX_PICTURE = 3 * 1024 * 1024;
const MAX_SCREENSHOTS = 12;

async function cachedBlob(gh, repo, sha, blobDir) {
  const cached = blobDir && join(blobDir, sha);
  if (cached && existsSync(cached)) return readFileSync(cached);
  const b = await gh.blob(repo, sha);
  if (cached) writeAtomic(cached, b);
  return b;
}

/**
 * The pictures entry.json asks for ("screenshots/game.png", "screenshots/*",
 * "!screenshots/loading.png"), read from the repository as they are now: one
 * taken again for a release is in the catalogue without a second copy. A
 * picture that is gone or broken is left out with a warning.
 */
export async function repoScreenshots(gh, repo, patterns, blobDir) {
  const dirOf = (p) => p.replace(/^!/, '').replace(/\/[^/]*$/, '');
  const files = {};
  for (const d of new Set(patterns.map(dirOf))) Object.assign(files, await gh.folder(repo, d));
  const all = Object.keys(files).filter((p) => /\.(png|jpe?g)$/i.test(p)).sort();
  const re = (p) => new RegExp(`^${p.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*')}$`);
  const not = patterns.filter((p) => p.startsWith('!')).map((p) => re(p.slice(1)));
  const warnings = [];
  const pictures = {};
  const seen = new Set();
  for (const p of patterns.filter((x) => !x.startsWith('!'))) {
    const hits = all.filter((f) => re(p).test(f));
    if (!hits.length) warnings.push(`screenshots: there is no ${p} in ${repo}`);
    for (const f of hits) {
      if (Object.keys(pictures).length >= MAX_SCREENSHOTS || seen.has(files[f].sha) || not.some((r) => r.test(f))) continue;
      seen.add(files[f].sha);
      if (files[f].size > MAX_PICTURE) { warnings.push(`${f}: larger than 3 MB`); continue; }
      const b = await cachedBlob(gh, repo, files[f].sha, blobDir);
      const problem = imageProblem(f, b);
      if (problem) warnings.push(problem);
      else pictures[f] = b;
    }
  }
  return { pictures, warnings };
}

/** The same from a repository's frank/ folder; null when it has none. */
export async function repoManifest(gh, repo, slug, blobDir) {
  const tree = await gh.manifestTree(repo);
  if (!tree) return null;
  const get = async (path) => {
    const f = tree[path];
    if (!f) throw new Error(`frank/${path}: the manifest names it, but it is not in the repository`);
    if (f.size > MAX_PICTURE) throw new Error(`frank/${path}: larger than 3 MB`);
    return cachedBlob(gh, repo, f.sha, blobDir);
  };
  const m = parse((await get('firmware.json')).toString('utf8'), 'frank/firmware.json');
  fail(manifestProblems(m, slug));
  const pictures = {};
  for (const p of picturesOf(m)) pictures[p] = await get(p);
  fail(Object.entries(pictures).map(([p, b]) => imageProblem(`frank/${p}`, b)).filter(Boolean));
  return { manifest: m, pictures };
}

/**
 * The files of a release with their images looked into. inspected is the
 * cache: { key: { sha256, uf2 } }; only a new file is downloaded.
 */
export async function inspectAssets(gh, assets, inspected) {
  const list = assets.filter((x) => /\.uf2$/i.test(x.name));
  const key = (a) => a.sha256 ?? `${a.id}:${a.updated_at}:${a.size}`;
  const queue = list.filter((a) => !inspected[key(a)]);
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (queue.length) {
      const a = queue.shift();
      if (a.size > MAX_UF2) throw new Error(`${a.name}: larger than ${MAX_UF2 >> 20} MB`);
      const buf = await gh.download(a.url, MAX_UF2);
      const sum = sha256(buf);
      if (a.sha256 && sum !== a.sha256) throw new Error(`${a.name}: arrived damaged`);
      let uf2;
      try { uf2 = inspectUf2(buf); } catch (e) { uf2 = { error: e.message }; }
      inspected[key(a)] = { sha256: sum, uf2 };
    }
  }));
  const out = list.map((a) => ({ name: a.name, size: a.size, url: a.url, ...inspected[key(a)] }));
  const bad = out.filter((f) => f.uf2.error);
  if (bad.length) throw new Error(bad.map((f) => `${f.name}: ${f.uf2.error}`).join('\n'));
  return out;
}

/** One firmware as v2/catalog.json has it, and its pictures. */
export async function buildEntry({ slug, dir, gh, inspected, blobDir, previous }) {
  const reg = parse(readFileSync(join(dir, 'entry.json'), 'utf8'), 'entry.json');
  fail(entryProblems(reg));
  const r = await gh.repo(reg.repo);
  if (!r) throw new Error(`the repository ${reg.repo} is not there (renamed, private or deleted)`);
  if (r.id !== reg.repoId) throw new Error(`${reg.repo} is another repository now (id ${r.id}, registered ${reg.repoId})`);
  if (r.private) throw new Error(`${reg.repo} is private`);

  const own = await repoManifest(gh, reg.repo, slug, blobDir);
  const src = own ?? (existsSync(join(dir, 'firmware.json')) ? localManifest(dir, slug) : null);
  if (!src) throw new Error(`${reg.repo} has no frank/firmware.json, and the hub has none for it`);
  const m = own ? withTranslations(src.manifest, readJson(join(dir, 'i18n.json'), null)) : src.manifest;

  let screenshots = m.screenshots ?? [];
  let pictures = src.pictures;
  let pictureWarnings = [];
  if (reg.screenshots) {
    const s = await repoScreenshots(gh, reg.repo, reg.screenshots, blobDir);
    pictureWarnings = s.warnings;
    // none at all: the manifest's stay
    if (Object.keys(s.pictures).length) {
      screenshots = Object.keys(s.pictures).map((p) => `/${p}`); // apart from the manifest's own paths
      const covers = new Set(m.entries.map((e) => e.cover));
      pictures = Object.fromEntries([...Object.entries(src.pictures).filter(([p]) => covers.has(p)), ...Object.entries(s.pictures).map(([p, b]) => [`/${p}`, b])]);
    }
  }

  let release = null;
  let warnings = [];
  let entries = {};
  let version = '';
  const manual = reg.release;
  const rel = manual ? null : await gh.release(reg.repo, reg);
  if (manual || rel) {
    let assets;
    let head;
    if (manual) {
      version = manual.version;
      head = { tag: version, name: version, published_at: `${manual.date}T00:00:00Z`, html_url: manual.url, prerelease: false };
      // the same address keeps the same file: nothing to check against
      const plain = manual.files.filter((f) => !f.zip).map((f) => ({ id: f.url, name: f.name, url: f.url, size: 0, updated_at: '', sha256: null }));
      const seen = await inspectAssets(gh, plain, inspected);
      assets = manual.files.map((f) => seen.find((s) => s.url === f.url && !f.zip) ?? { name: f.name, url: f.url, size: null, uf2: null, zip: true });
      assets.forEach((a) => { if (a.size === 0) a.size = null; });
    } else {
      version = reg.tagPattern ? tagRegExp(reg.tagPattern).exec(rel.tag)?.[1] ?? versionOf(rel.tag) : versionOf(rel.tag);
      head = { tag: rel.tag, name: rel.name, published_at: rel.published_at, html_url: rel.html_url, prerelease: rel.prerelease };
      assets = await inspectAssets(gh, rel.assets, inspected);
    }
    const d = describeRelease(m, reg.repo, version, assets);
    warnings = d.warnings;
    entries = d.entries;
    release = { ...head, version, files: d.files };
  } else if (previous?.release) {
    warnings.push('the release that was here is gone');
  }

  const boards = [...new Set((release?.files ?? []).flatMap((f) => f.boards))].sort();
  const video = [...new Set((release?.files ?? []).filter((f) => f.role === 'master')
    // a name without a video output is an HDMI build
    .flatMap((f) => f.video.match(/HDMI|DVI|VGA|Composite|TFT/g) ?? ['HDMI']).map((v) => (v === 'DVI' ? 'HDMI' : v)))];
  return {
    warnings: [...warnings, ...pictureWarnings],
    unlisted: !!reg.unlisted,
    pictures,
    firmware: {
      slug, name: m.name, category: m.category, official: !!reg.official, authors: m.authors,
      repository: `https://github.com/${reg.repo}`,
      manifest: own ? 'repository' : 'hub',
      psram: m.psram ?? 'none', audio: m.audio ?? [], video: m.video ?? video, boards: m.boards ?? boards,
      text: m.text,
      screenshots,
      entries: m.entries.map((e) => ({
        id: e.id, title: e.title, description: e.description, controls: e.controls ?? '',
        cover: e.cover ?? null, coverCredit: e.coverCredit ?? null,
        defaults: entries[e.id]?.defaults ?? {}, launcher: entries[e.id]?.launcher ?? {},
      })),
      release,
    },
  };
}

/** The first catalogue format, for the FRANK Boot copies already installed. */
export function v1Entry(f, base = '') {
  const out = { slug: f.slug, name: f.name, category: f.category };
  const cap = (l) => l[0].toUpperCase() + l.slice(1);
  for (const field of ['excerpt', 'summary', 'history', 'highlights']) {
    for (const l of LANGS) {
      const v = f.text[l]?.[field] ?? (l === 'ru' && field !== 'history' ? f.text.en[field] ?? (field === 'highlights' ? [] : undefined) : undefined)
        ?? (l === 'en' && field === 'highlights' ? [] : undefined);
      if (v !== undefined) out[field + cap(l)] = v;
    }
  }
  return {
    ...out,
    videoOutputs: f.video, audio: f.audio, psram: f.psram,
    compatibility: f.boards.filter((b) => b === 'M1' || b === 'M2'),
    repository: f.repository, releases: `${f.repository}/releases`,
    thumbnail: f.screenshots[0] ?? `${base}/v1/img/placeholder.svg`, screenshots: f.screenshots,
    release: f.release && {
      tag: f.release.tag, name: f.release.name, published_at: f.release.published_at,
      html_url: f.release.html_url, prerelease: f.release.prerelease,
      assets: f.release.files.filter((x) => !x.zip).map((x) => ({ name: x.name, size: x.size ?? 0, url: x.url })),
    },
  };
}

/** Everything: reads catalog/, writes <pub>/v1 and <pub>/v2. */
export async function buildHub({ root, work, pub, base, gh, log = () => {}, only, rev = '', mirrorMs = 5 * 60e3 }) {
  gh ??= new GitHub({ cacheFile: join(work, 'github.json') });
  const inspectedFile = join(work, 'uf2.json');
  const inspected = readJson(inspectedFile, {});
  const config = readJson(join(root, 'hub.json'), null);
  const prevCat = readJson(join(pub, 'v2/catalog.json'), { firmware: {} });
  const prevStatus = readJson(join(pub, 'v2/status.json'), { firmware: {} });
  const now = new Date().toISOString();
  const status = {};
  const firmware = {};
  const slugs = readdirSync(join(root, 'catalog'), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name)
    .filter((s) => !only || only.includes(s)).sort();

  const one = async (slug) => {
    const dir = join(root, 'catalog', slug);
    const reg = readJson(join(dir, 'entry.json'), {});
    if (reg.hidden) return;
    const before = prevCat.firmware[slug];
    try {
      const b = await buildEntry({ slug, dir, gh, inspected, blobDir: join(work, 'blobs'), previous: before });
      // a picture's address changes with its content, so it can be cached for good
      const url = {};
      for (const [p, buf] of Object.entries(b.pictures)) {
        const name = `${p.replace(/^.*\//, '').replace(/\.\w+$/, '')}-${sha256(buf).slice(0, 10)}.${imageSize(buf).type}`;
        url[p] = `${base}/v2/img/${slug}/${name}`;
        const to = join(pub, 'v2/img', slug, name);
        if (!existsSync(to)) writeAtomic(to, buf);
      }
      b.firmware.screenshots = b.firmware.screenshots.map((p) => url[p]);
      for (const e of b.firmware.entries) if (e.cover) e.cover = url[e.cover];
      if (!b.unlisted) firmware[slug] = b.firmware;
      status[slug] = { ok: true, version: b.firmware.release?.version ?? null, manifest: b.firmware.manifest, checked: now, warnings: b.warnings };
    } catch (e) {
      // the last good version stays
      if (before) firmware[slug] = before;
      status[slug] = {
        ok: false, version: before?.release?.version ?? null, checked: now,
        since: prevStatus.firmware[slug]?.ok === false ? prevStatus.firmware[slug].since : now,
        errors: String(e.message).split('\n'), warnings: [],
      };
      log(`${slug}: ${e.message}`);
    }
  };
  const queue = [...slugs];
  await Promise.all(Array.from({ length: 8 }, async () => { while (queue.length) await one(queue.shift()); }));

  // an entry without a last good version is lost when its build fails: many at
  // once is the hub's trouble (no token, GitHub down), not theirs
  const lost = Object.entries(status).filter(([k, v]) => !v.ok && !firmware[k]).length;
  if (lost > 5 && lost > slugs.length / 10) {
    gh.save();
    writeAtomic(inspectedFile, JSON.stringify(inspected));
    throw new Error(`${lost} of ${slugs.length} entries could not be built and have no earlier version: nothing was written`);
  }

  // the launcher's file names are shared by all: the first to have one keeps it
  const owner = {};
  for (const slug of Object.keys(prevCat.firmware).filter((s) => firmware[s]).concat(Object.keys(firmware).sort())) {
    firmware[slug].entries = firmware[slug].entries.filter((e) => {
      if (owner[e.id] && owner[e.id] !== slug) {
        status[slug].warnings.push(`entry "${e.id}" is left out: ${owner[e.id]} has that id`);
        return false;
      }
      owner[e.id] = slug;
      return true;
    });
  }

  await mirror({ pub, base, gh, log, firmware, until: Date.now() + mirrorMs });

  const cats = config.categories.map((c) => c.id);
  const pos = (s) => { const i = config.order.indexOf(s); return i < 0 ? 1e6 : i; };
  const order = Object.keys(firmware).sort((a, b) =>
    pos(a) - pos(b) || cats.indexOf(firmware[a].category) - cats.indexOf(firmware[b].category) || a.localeCompare(b));
  const sorted = Object.fromEntries(order.map((s) => [s, firmware[s]]));
  const labels = {};
  for (const l of LANGS) labels[l] = Object.fromEntries(config.categories.map((c) => [c.id, c[l]]));
  const head = { generated: now, source: { 'frank-firmware': rev }, categoryOrder: cats, categoryLabels: labels };

  // v1 is the project's own firmware: what it always was
  const v1 = Object.entries(sorted).filter(([, f]) => f.official);
  writeAtomic(join(pub, 'v1/img/placeholder.svg'), readFileSync(new URL('../server/placeholder.svg', import.meta.url)));
  writeAtomic(join(pub, 'v2/catalog.json'), JSON.stringify({ version: 2, ...head, boards: BOARDS, order, firmware: sorted }));
  writeAtomic(join(pub, 'v1/catalog.json'), JSON.stringify({
    version: 1, ...head, order: v1.map(([s]) => s), firmware: Object.fromEntries(v1.map(([s, f]) => [s, v1Entry(f, base)])),
  }));
  writeAtomic(join(pub, 'v2/status.json'), JSON.stringify({ generated: now, firmware: Object.fromEntries(Object.entries(status).sort()) }, null, 1));
  if (!only) sweep(pub, sorted);
  gh.save();
  writeAtomic(inspectedFile, JSON.stringify(inspected));
  return { firmware: sorted, status };
}

/**
 * Our own firmware's files, kept under v2/uf2/<sha256>.uf2: a web page may not
 * read a file from GitHub (no CORS there), so frank2350.com's installer takes
 * it from here. f.mirror is set once the file is here; what does not fit into
 * this run's time comes with the next ones, and never holds the catalogue up.
 */
async function mirror({ pub, base, gh, log, firmware, until }) {
  const dir = join(pub, 'v2/uf2');
  mkdirSync(dir, { recursive: true });
  const queue = [];
  for (const f of Object.values(firmware)) for (const file of f.release?.files ?? []) {
    delete file.mirror;
    if (f.official && !file.zip && file.sha256) queue.push(file);
  }
  let got = 0;
  let left = 0;
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (queue.length) {
      const file = queue.shift();
      const to = join(dir, `${file.sha256}.uf2`);
      if (!existsSync(to)) {
        if (Date.now() > until) { left++; continue; }
        try {
          const buf = await gh.download(file.url, MAX_UF2);
          if (sha256(buf) !== file.sha256) throw new Error('arrived damaged');
          writeAtomic(to, buf);
          got++;
        } catch (e) { log(`mirror: ${file.name}: ${e.message}`); left++; continue; }
      }
      file.mirror = `${base}/v2/uf2/${file.sha256}.uf2`;
    }
  }));
  if (got || left) log(`mirror: ${got} files fetched, ${left} left for the next run`);
}

/** Pictures and mirrored files no entry has any more go after a day (open pages may still ask for them). */
function sweep(pub, firmware) {
  const all = Object.values(firmware);
  const used = new Set([
    ...all.flatMap((f) => [...f.screenshots, ...f.entries.map((e) => e.cover)]).filter(Boolean).map((u) => `img/${u.split('/').slice(-2).join('/')}`),
    ...all.flatMap((f) => f.release?.files ?? []).map((f) => `uf2/${f.sha256}.uf2`),
  ]);
  const file = join(pub, '../work-unused.json');
  const seen = readJson(file, {});
  const next = {};
  const root = join(pub, 'v2');
  mkdirSync(join(root, 'img'), { recursive: true });
  const have = [
    ...readdirSync(join(root, 'img')).flatMap((d) => readdirSync(join(root, 'img', d)).map((n) => `img/${d}/${n}`)),
    ...readdirSync(join(root, 'uf2')).map((n) => `uf2/${n}`),
  ];
  for (const k of have) {
    if (used.has(k)) continue;
    next[k] = seen[k] ?? Date.now();
    if (Date.now() - next[k] > 86400e3) { rmSync(join(root, k)); delete next[k]; }
  }
  writeAtomic(file, JSON.stringify(next));
}
