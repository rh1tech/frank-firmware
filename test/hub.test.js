import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { GitHub, tagRegExp } from '../lib/github.js';
import { buildHub } from '../lib/hub.js';
import { atLeast, manifestProblems } from '../lib/manifest.js';
import { defaultFile, describeFile, parseName, versionOf } from '../lib/names.js';
import { inspectUf2, launcherProblem } from '../lib/uf2.js';

const RP2350 = 0xe48bff59;
const RP2040 = 0xe48bff56;
function uf2({ family = RP2350, addr = 0x10000000, blocks = 2, e10 = false } = {}) {
  const list = Array.from({ length: blocks }, (_, i) => [family, addr + i * 256]);
  if (e10) list.unshift([0xe48bff57, 0x10ffff00]);
  return Buffer.concat(list.map(([fam, a], i) => {
    const b = Buffer.alloc(512);
    [0x0a324655, 0x9e5d5157, 0x2000, a, 256, i, blocks, fam].forEach((v, k) => b.writeUInt32LE(v >>> 0, k * 4));
    b.writeUInt32LE(0x0ab16f30, 508);
    return b;
  }));
}
const manifest = (over = {}) => ({
  schema: 1, slug: 'demo', name: 'Demo', category: 'game', authors: ['A'],
  text: { en: { excerpt: 'x', summary: 'y' } }, entries: [{ id: 'demo', title: 'Demo', description: 'd' }], ...over,
});

test('versions and tags', () => {
  assert.equal(versionOf('v1.02'), '1.02');
  assert.equal(versionOf('release_2_03'), '2.03');
  assert.equal(versionOf('RC2'), 'RC2');
  assert.equal(tagRegExp('v.{version}-vector').exec('v.0.7.6-vector')[1], '0.7.6');
  assert.equal(tagRegExp('v.{version}-vector').exec('v.0.7.1-korvet'), null);
  assert.ok(atLeast('1.10', '1.09') && atLeast('2.0', '2.00') && !atLeast('1.04', '2.00'));
});

test('file names', () => {
  const p = (n, r, v) => { const f = parseName(n, r, v); return [f.board, f.role, f.video, f.clock, f.variant]; };
  assert.deepEqual(p('m2p2_frank-nes_1_12_hdmi_hstx.uf2', 'frank-nes', '1.12'), ['M2', 'master', 'HDMI (HSTX)', 0, '']);
  assert.deepEqual(p('pc_frank-duke3d_vga_504_2_06.uf2', 'frank-duke3d', '2.06'), ['OP', 'master', 'VGA', 504, '']);
  assert.deepEqual(p('frankos_m2_1_04_hdmi.uf2', 'frank-os', '1.04'), ['M2', 'master', 'HDMI', 0, '']);
  assert.deepEqual(p('franknext_a_slave_252_frank-test_1.13.uf2', 'frank-test', '1.13'), ['SL', 'slave', '', 252, '']);
  assert.deepEqual(p('frankpga_b_hdmi_504_frank-test_1.13.uf2', 'frank-test', '1.13'), ['PB', 'master', 'HDMI', 504, '']);
  assert.equal(parseName('m1p1-spec-VGA-1.2.uf2', 'pico-spec', '1.2').board, 'M1P1');
  assert.equal(parseName('frank-gamepad.uf2', 'frank-gamepad').board, null);
});

test('rules and the default file', () => {
  const o = { repo: 'frank-war2', version: '2.00', entries: [{ id: 'war2' }, { id: 'war2pc' }], rules: [{ match: '{board}_frank-war2-pc_{version}.uf2', entry: 'war2pc' }, { match: '*secret*', skip: true }] };
  assert.equal(describeFile('nb_frank-war2-pc_2_00.uf2', o).entry, 'war2pc');
  assert.equal(describeFile('nb_frank-war2_2_00.uf2', o).entry, 'war2');
  assert.equal(describeFile('m2_secret.uf2', o), null);
  assert.deepEqual(describeFile('UV-x.uf2', { ...o, rules: [{ match: 'UV-*', boards: ['M1', 'M2'] }] }).boards, ['M1', 'M2']);
  assert.deepEqual(describeFile('pc_frank-war2-pc_2_00.uf2', o).boards, ['OP']);
  const f = (n) => ({ name: n, ...describeFile(n, { ...o, rules: [] }) });
  assert.equal(defaultFile(['m2_x_composite_504.uf2', 'm2_x.uf2', 'm2_x_vga_504.uf2'].map(f)).name, 'm2_x.uf2');
  assert.equal(defaultFile(['m2_x_hdmi_252.uf2', 'm2_x_hdmi_504.uf2'].map(f)).name, 'm2_x_hdmi_504.uf2');
});

test('UF2 images', () => {
  assert.deepEqual(inspectUf2(uf2({ e10: true })), { chip: 'RP2350', start: 0x10000000, end: 0x10000200 });
  assert.equal(launcherProblem(inspectUf2(uf2({ e10: true }))), null);
  assert.match(launcherProblem(inspectUf2(uf2({ family: RP2040 }))), /RP2040/);
  // the launcher starts at 0x10FBF000: up to it is fine, one page more is not
  const upTo = (blocks) => launcherProblem({ ...inspectUf2(uf2({ addr: 0x10fbee00, blocks })), start: 0x10000000 });
  assert.equal(upTo(2), null);
  assert.match(upTo(3), /launcher/);
  assert.throws(() => inspectUf2(Buffer.from('PK')), /not a UF2/);
  assert.throws(() => inspectUf2(uf2().fill(0, 512, 516)), /bad block 1/);
});

test('manifests', () => {
  assert.deepEqual(manifestProblems(manifest(), 'demo'), []);
  assert.match(manifestProblems(manifest(), 'other')[0], /slug/);
  assert.match(manifestProblems(manifest({ colour: 1 }))[0], /unknown field/);
  assert.match(manifestProblems(manifest({ screenshots: ['../../etc/x.png'] }))[0], /right form/);
  assert.match(manifestProblems(manifest({ files: [{ match: '*', entry: 'no' }] }))[0], /no entry/);
  const many = (n) => manifest({ entries: Array.from({ length: n }, (_, i) => ({ id: `g${i}`, title: `Game ${i}`, description: 'd' })) });
  assert.deepEqual(manifestProblems(many(64)), []);
  assert.match(manifestProblems(many(65))[0], /the limit is 64/);
  // 63 bytes, not 63 letters
  assert.match(manifestProblems(manifest({ entries: [{ id: 'demo', title: 'Ж'.repeat(40), description: 'd' }] }))[0], /80 bytes/);
});

// A GitHub with one repository, whose answers a test can change.
function world() {
  const w = { id: 7, down: false, tag: 'v1.00', file: 'm2_demo_1_00.uf2', image: uf2(), own: null, downloads: 0, shots: {} };
  const blob = (b) => createHash('sha1').update(`blob ${b.length}\0`).update(b).digest('hex');
  w.fetch = async (url) => {
    if (w.down) throw new Error('network down');
    const json = (x) => new Response(JSON.stringify(x));
    const path = url.replace('https://api.github.com', '');
    if (path === '/repos/a/demo') return json({ id: w.id, private: false, full_name: 'a/demo' });
    const folder = /\/git\/trees\/HEAD%3A(.+)$/.exec(path)?.[1];
    if (folder) {
      const list = Object.entries(w.shots).filter(([p]) => p.slice(0, p.lastIndexOf('/')) === decodeURIComponent(folder));
      return list.length ? json({ tree: list.map(([p, b]) => ({ type: 'blob', path: p.split('/').pop(), sha: blob(b), size: b.length })) }) : new Response('', { status: 404 });
    }
    if (path.includes('/git/trees/')) {
      return w.own === null ? new Response('', { status: 404 }) : json({ tree: [{ type: 'blob', path: 'firmware.json', sha: blob(w.own), size: w.own.length }] });
    }
    if (path.includes('/git/blobs/')) return new Response(Object.values(w.shots).find((b) => path.endsWith(blob(b))) ?? w.own);
    if (path.endsWith('/releases/latest')) {
      return json({ tag_name: w.tag, published_at: '2026-01-01T00:00:00Z', html_url: 'https://github.com/a/demo', assets: [{ id: 1, state: 'uploaded', name: w.file, size: w.image.length, updated_at: w.tag, browser_download_url: 'https://github.com/dl', digest: `sha256:${createHash('sha256').update(w.image).digest('hex')}` }] });
    }
    if (url === 'https://github.com/dl') { w.downloads++; return new Response(w.image); }
    throw new Error(`unexpected ${url}`);
  };
  const root = mkdtempSync(join(tmpdir(), 'hub-'));
  mkdirSync(join(root, 'catalog/demo'), { recursive: true });
  cpSync(new URL('../hub.json', import.meta.url), join(root, 'hub.json'));
  writeFileSync(join(root, 'catalog/demo/entry.json'), JSON.stringify({ repo: 'a/demo', repoId: 7, official: true }));
  writeFileSync(join(root, 'catalog/demo/firmware.json'), JSON.stringify(manifest()));
  w.root = root;
  w.build = async (opts = {}) => {
    const r = await buildHub({ root, work: join(root, 'work'), pub: join(root, 'public'), base: 'https://x', gh: new GitHub({ fetch: w.fetch, token: 't' }), ...opts });
    return { fw: r.firmware.demo, st: r.status.demo, v1: JSON.parse(readFileSync(join(root, 'public/v1/catalog.json'))) };
  };
  return w;
}

test('a release arrives, and is downloaded once', async () => {
  const w = world();
  const a = await w.build();
  assert.equal(a.fw.release.version, '1.00');
  assert.deepEqual(a.fw.entries[0].launcher, { M2: 'm2_demo_1_00.uf2' });
  assert.equal(a.v1.firmware.demo.release.assets[0].url, 'https://github.com/dl');
  await w.build();
  assert.equal(w.downloads, 2); // once to look into, once for the mirror
});

test('our own files are mirrored under their hash; a failing mirror holds nothing up', async () => {
  const w = world();
  const sum = createHash('sha256').update(w.image).digest('hex');
  const { fw } = await w.build();
  assert.equal(fw.release.files[0].mirror, `https://x/v2/uf2/${sum}.uf2`);
  assert.deepEqual(readFileSync(join(w.root, 'public/v2/uf2', `${sum}.uf2`)), w.image);
  const late = world();
  const r = await late.build({ mirrorMs: -1 });
  assert.equal(r.fw.release.version, '1.00');
  assert.equal(r.fw.release.files[0].mirror, undefined);
  assert.equal((await late.build()).fw.release.files[0].mirror, `https://x/v2/uf2/${sum}.uf2`);
});

test('the repository\'s manifest wins over the hub\'s', async () => {
  const w = world();
  w.own = Buffer.from(JSON.stringify(manifest({ name: 'Own' })));
  const r = await w.build();
  assert.equal(r.fw.name, 'Own');
  assert.equal(r.st.manifest, 'repository');
});

test('screenshots follow the repository', async () => {
  const png = (n) => { // the smallest header imageSize reads, and a byte of its own
    const b = Buffer.alloc(40);
    Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').copy(b);
    b.writeUInt32BE(640, 16); b.writeUInt32BE(480, 20); b[39] = n;
    return b;
  };
  const w = world();
  const ask = (screenshots) => writeFileSync(join(w.root, 'catalog/demo/entry.json'), JSON.stringify({ repo: 'a/demo', repoId: 7, official: true, screenshots }));
  const names = (fw) => fw.screenshots.map((u) => u.split('/').pop().replace(/-[0-9a-f]+\.png$/, ''));
  ask(['screenshots/game.png', 'screenshots/*', '!screenshots/loading.png']);
  w.shots = { 'screenshots/browser.png': png(1), 'screenshots/copy.png': png(1), 'screenshots/game.png': png(2), 'screenshots/loading.png': png(3), 'screenshots/notes.txt': Buffer.from('x') };
  const a = await w.build();
  assert.deepEqual(names(a.fw), ['game', 'browser']);
  // taken again, and one more: no change in the hub
  w.shots['screenshots/game.png'] = png(4);
  w.shots['screenshots/settings.png'] = png(5);
  const b = await w.build();
  assert.deepEqual(names(b.fw), ['game', 'browser', 'settings']);
  assert.notEqual(b.fw.screenshots[0], a.fw.screenshots[0]);
  // renamed or broken: said, and the rest stays
  delete w.shots['screenshots/game.png'];
  w.shots['screenshots/settings.png'] = Buffer.from('not a picture');
  const c = await w.build();
  assert.deepEqual(names(c.fw), ['browser']);
  assert.equal(c.st.ok, true);
  assert.equal(c.st.warnings.length, 2);
  // the folder is gone: the manifest's own (none here)
  w.shots = {};
  assert.deepEqual((await w.build()).fw.screenshots, []);
  ask(['../secret/x.png']);
  assert.match((await w.build()).st.errors[0], /right form/);
});

const bad = {
  'a broken manifest': [(w) => { w.own = Buffer.from('{ nope'); }, /not valid JSON/],
  'a wrong slug': [(w) => { w.own = Buffer.from(JSON.stringify(manifest({ slug: 'else' }))); }, /slug/],
  'an RP2040 file named as M2': [(w) => { w.image = uf2({ family: RP2040 }); }, /RP2040 image, but its name says M2/],
  'a file that is no UF2': [(w) => { w.image = Buffer.alloc(1024); }, /not a UF2/],
  'another repository under the name': [(w) => { w.id = 8; }, /another repository/],
  'GitHub unreachable': [(w) => { w.down = true; }, /network down/],
};
for (const [name, [change, reason]] of Object.entries(bad)) {
  test(`${name} keeps the last good version`, async () => {
    const w = world();
    await w.build();
    w.tag = 'v2.00';
    change(w);
    const r = await w.build();
    assert.equal(r.fw.release.version, '1.00');
    assert.equal(r.st.ok, false);
    assert.match(r.st.errors.join('\n'), reason);
  });
}

test('an image over the launcher is listed, not offered to it', async () => {
  const w = world();
  w.image = uf2({ blocks: 0xfbf0 + 1 });
  const r = await w.build();
  assert.equal(r.fw.release.files.length, 1);
  assert.deepEqual(r.fw.entries[0].launcher, {});
  assert.match(r.st.warnings[0], /launcher's flash/);
});
