// A release's files, joined with what the manifest and the images say.
import { BOARDS, defaultFile, describeFile } from './names.js';
import { atLeast } from './manifest.js';
import { launcherProblem } from './uf2.js';

/**
 * files: [{ name, size, url, sha256, uf2: { chip, start, end } | null, zip? }]
 * -> { files, entries, warnings }; throws when a file is for another chip than its name says.
 */
export function describeRelease(manifest, repo, version, files) {
  const warnings = [];
  const errors = [];
  const out = [];
  const opts = { repo: repo.split('/')[1], version, rules: manifest.files, entries: manifest.entries };
  for (const f of files) {
    const d = describeFile(f.name, opts);
    if (!d) continue;
    if (!d.boards.length) warnings.push(`${f.name}: no board in the name (add a "files" rule with "boards")`);
    for (const b of d.boards) {
      const chip = BOARDS.codes[b]?.chip ?? (/P1$/.test(b) ? 'RP2040' : 'RP2350');
      if (f.uf2 && chip.slice(0, 6) !== f.uf2.chip.slice(0, 6)) {
        errors.push(`${f.name}: is an ${f.uf2.chip} image, but its name says ${b} (${chip})`);
      }
    }
    const entry = manifest.entries.find((e) => e.id === d.entry);
    let why = null;
    if (entry.launcher === false || !d.launcher) why = 'not for the launcher (manifest)';
    else if (entry.launcher?.since && !atLeast(version, entry.launcher.since)) why = `writes the launcher's flash before version ${entry.launcher.since}`;
    else if (f.uf2) why = launcherProblem(f.uf2);
    if (why && f.uf2?.chip === 'RP2350' && /launcher's flash \(/.test(why)) warnings.push(`${f.name}: ${why}`);
    if (!why && d.role === 'slave') why = 'slave image';
    if (!why && d.video && !/HDMI|DVI|HSTX|PIO/.test(d.video.replace('VGA (PIO)', 'VGA'))) why = `no HDMI (${d.video})`;
    out.push({
      name: f.name, size: f.size, url: f.url, sha256: f.sha256 ?? null, ...(f.zip ? { zip: true } : {}),
      entry: d.entry, boards: d.boards, role: d.role,
      chip: f.uf2?.chip ?? null, flashStart: f.uf2?.start ?? null, flashEnd: f.uf2?.end ?? null,
      video: d.video, audio: d.audio, clock: d.clock, psramClock: d.psramClock, variant: d.variant,
      launcher: !why, ...(why ? { launcherReason: why } : {}), prefer: d.prefer,
    });
  }
  if (errors.length) throw new Error(errors.join('\n'));

  const entries = {};
  for (const e of manifest.entries) {
    const mine = out.filter((f) => f.entry === e.id);
    const pick = (list) => {
      const r = {};
      for (const b of new Set(list.flatMap((f) => f.boards))) r[b] = defaultFile(list.filter((f) => f.boards.includes(b)), version).name;
      return Object.fromEntries(Object.entries(r).sort(([a], [b]) => a.localeCompare(b)));
    };
    entries[e.id] = {
      defaults: pick(mine),
      launcher: Object.fromEntries(Object.entries(pick(mine.filter((f) => f.launcher))).filter(([b]) => BOARDS.launcher.includes(b))),
    };
    if (!mine.length) warnings.push(`entry "${e.id}": no file of this release belongs to it`);
  }
  for (const f of out) delete f.prefer;
  return { files: out, entries, warnings };
}
