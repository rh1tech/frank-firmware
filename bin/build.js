#!/usr/bin/env node
// Rebuild the catalogue:  node bin/build.js <work dir> <public dir> [slug …]
// GITHUB_TOKEN lifts the API limit; PUBLIC_URL is where <public dir> is served.
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GitHub } from '../lib/github.js';
import { buildHub } from '../lib/hub.js';

const [work, pub, ...only] = process.argv.slice(2);
if (!work || !pub) { console.error('usage: build.js <work dir> <public dir> [slug …]'); process.exit(2); }
const root = fileURLToPath(new URL('..', import.meta.url));
const log = (...a) => console.log(new Date().toISOString(), ...a);
let rev = '';
try { rev = execFileSync('git', ['-C', root, 'rev-parse', '--short', 'HEAD'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { /* not a checkout */ }
const gh = new GitHub({ cacheFile: resolve(work, 'github.json') });
const result = await buildHub({
  root, work: resolve(work), pub: resolve(pub), gh, log, rev, only: only.length ? only : undefined,
  base: process.env.PUBLIC_URL || 'https://data.frank2350.com',
}).catch((e) => { log(`not built: ${e.message}`); process.exit(1); });
const { firmware, status } = result;
const bad = Object.values(status).filter((s) => !s.ok).length;
log(`catalog: ${Object.keys(firmware).length} firmware, frank-firmware ${rev}, ${gh.calls} API calls (${gh.unchanged} unchanged), ${bad} failed`);
