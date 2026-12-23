#!/usr/bin/env node
// Check a firmware's manifest and release files the way the hub will.
//
//   check.js <frank dir>  --repo OWNER/NAME [--tag TAG]    a repository (its CI)
//   check.js <frank dir>  --repo OWNER/NAME --uf2 FILE…    before the release is made
//   check.js --entry <slug>                                a hub entry (pull requests)
//
// Exit code 1 and the reasons when the hub would refuse it.
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GitHub, readJson } from '../lib/github.js';
import { buildEntry, inspectAssets, localManifest, sha256 } from '../lib/hub.js';
import { versionOf } from '../lib/names.js';
import { describeRelease } from '../lib/release.js';
import { inspectUf2 } from '../lib/uf2.js';

const args = process.argv.slice(2);
const opt = (n) => { const i = args.indexOf(`--${n}`); return i < 0 ? undefined : args[i + 1]; };
const root = fileURLToPath(new URL('..', import.meta.url));
const ci = !!process.env.GITHUB_ACTIONS;
const clean = (s) => String(s).replace(/[\r\n]+/g, ' ');
const say = (kind, msg) => console.log(ci ? `::${kind}::${clean(msg).replace(/%/g, '%25')}` : `${kind}: ${msg}`);
const gh = new GitHub();

function report(name, version, files, entries, warnings) {
  for (const w of warnings) say('warning', w);
  const cell = (s) => String(s ?? '').replace(/[|<>`\r\n]/g, ' ');
  const rows = files.map((f) => [f.boards.join(' ') || '?', f.name, f.entry, [f.video, f.clock && `${f.clock} MHz`, f.variant].filter(Boolean).join(', '),
    f.launcher ? (Object.values(entries[f.entry].launcher).includes(f.name) ? 'yes, default' : 'yes') : f.launcherReason]);
  const md = [`### ${cell(name)} ${cell(version)}`, '', '| Board | File | Entry | Build | Launcher |', '|---|---|---|---|---|',
    ...rows.map((r) => `| ${r.map(cell).join(' | ')} |`), '', '[What the hub shows now](https://data.frank2350.com/v2/status.json)', ''].join('\n');
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md);
  else console.log(md);
}

try {
  if (opt('entry')) {
    const slug = opt('entry');
    if (!/^[a-z0-9][a-z0-9-]*$/.test(slug)) throw new Error(`catalog/${slug}: the folder name must be lower-case letters, digits and -`);
    const dir = join(root, 'catalog', slug);
    if (readJson(join(dir, 'entry.json'), {}).hidden) {
      if (existsSync(join(dir, 'firmware.json'))) localManifest(dir, slug);
      console.log(`${slug}: hidden, only its manifest was checked`);
    } else {
      const b = await buildEntry({ slug, dir, gh, inspected: {}, previous: null });
      const f = b.firmware;
      report(f.name, f.release?.version ?? 'no release', f.release?.files ?? [], Object.fromEntries(f.entries.map((e) => [e.id, e])), b.warnings);
    }
  } else {
    const dir = args[0];
    const repo = opt('repo');
    if (!dir || dir.startsWith('--') || !repo) throw new Error('usage: check.js <frank dir> --repo OWNER/NAME [--tag TAG | --uf2 FILE…]');
    const { manifest } = localManifest(dir);
    const at = args.indexOf('--uf2');
    let files;
    let version;
    if (at >= 0) {
      version = opt('tag') ? versionOf(opt('tag')) : '';
      files = args.slice(at + 1).map((p) => {
        const buf = readFileSync(p);
        try { return { name: basename(p), size: buf.length, url: '', sha256: sha256(buf), uf2: inspectUf2(buf) }; } catch (e) { throw new Error(`${basename(p)}: ${e.message}`); }
      });
    } else {
      const rel = await gh.release(repo, { pin: opt('tag') || undefined });
      if (!rel) say('notice', 'the repository has no release yet: only the manifest was checked');
      version = rel ? versionOf(rel.tag) : '';
      files = rel ? await inspectAssets(gh, rel.assets, {}) : [];
      if (rel && !files.length) say('warning', `the release ${rel.tag} has no .uf2 files`);
    }
    if (files.length) {
      const d = describeRelease(manifest, repo, version, files);
      report(manifest.name, version, d.files, d.entries, d.warnings);
    }
  }
  console.log('OK');
} catch (e) {
  for (const l of e.message.split('\n')) say('error', l);
  process.exit(1);
}
