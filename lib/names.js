// What a release file name says: board, video output, sound, clock, variant.
//
// The convention is frank-sdk's: <board>_<firmware>_[video]_[clock]_<version>.uf2,
// with the parts in any order. A board is a code from boards.json, with p1
// (RP2040) or p2 (RP2350) after it at will; the first board-like word counts,
// later ones are variants. A manifest's "files" rules correct what a name
// does not say.
import { readFileSync } from 'node:fs';

export const BOARDS = JSON.parse(readFileSync(new URL('../boards.json', import.meta.url), 'utf8'));

const NAMED = Object.keys(BOARDS.names).sort((a, b) => b.length - a.length);
const CODE = new Map(Object.keys(BOARDS.codes).filter((c) => c.length === 2).map((c) => [c.toLowerCase(), c]));
for (const [k, v] of Object.entries(BOARDS.aliases)) CODE.set(k, v);
// "os" is a word (frank-os) before it is a board: Oldskool builds are named in full
CODE.delete('os');

const VIDEO = {
  hdmi: 'HDMI', dvi: 'DVI', vga: 'VGA', vgapio: 'VGA (PIO)', composite: 'Composite',
  softcomposite: 'Composite', tv: 'Composite', cvbs: 'Composite', hstx: 'HSTX', pio: 'PIO',
  tft: 'TFT', ili9341: 'TFT ILI9341', ili9341v: 'TFT ILI9341V', st7789: 'TFT ST7789', st7789v: 'TFT ST7789V',
};
const AUDIO = { i2s: 'I2S', pwm: 'PWM', hway: 'AY', ay: 'AY' };
const WORDS = { i2s: 'I2S audio', console: 'USB console', next: 'Dual-chip', ru: 'Russian', en: 'English' };
const NOISE = new Set(['frank', 'master', 'slave', 'uf2']);

const cap = (t) => (t.length <= 3 ? t.toUpperCase() : t[0].toUpperCase() + t.slice(1));
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** "v1.02", "release_2_03", "v.0.7.6-vector" -> "1.02", "2.03", "0.7.6-vector"; "RC2" stays. */
export function versionOf(tag) {
  const m = /\d+[._]\d.*/.exec(tag);
  return m ? m[0].replace(/_/g, '.') : tag;
}

/** The code a board word stands for: { code, rp2040 } or null. */
export function boardCode(word) {
  const w = String(word).toLowerCase();
  if (BOARDS.names[w]) return { code: BOARDS.names[w], rp2040: false };
  const up = w.toUpperCase();
  if (BOARDS.codes[up]) return { code: up, rp2040: BOARDS.codes[up].chip === 'RP2040' };
  const m = /^(.+?)(p1|p2)?$/.exec(w);
  const code = CODE.get(m[1]);
  if (!code) return null;
  return m[2] === 'p1' ? { code: `${code}P1`, rp2040: true } : { code, rp2040: false };
}

/** The convention alone. board is null when the name has none. */
export function parseName(name, repo, version = '') {
  let base = name.toLowerCase().replace(/\.(uf2|zip|bin)$/, '').replace('ay-3-8910', 'ay');
  let board = null;
  const named = NAMED.find((p) => base.startsWith(p));
  let tokens;
  if (version) {
    const v = new RegExp(`(^|[_.-])v?${version.toLowerCase().split(/[._]/).map(esc).join('[._]')}(?=$|[_.-])`);
    base = base.replace(v, '$1');
  }
  tokens = base.split(/[_.-]+/).filter(Boolean);
  if (named) {
    board = BOARDS.names[named];
    const drop = new Set(named.split(/[_-]+/));
    tokens = tokens.filter((t) => !drop.has(t));
  } else {
    const i = tokens.findIndex((t) => boardCode(t));
    if (i >= 0) {
      board = boardCode(tokens[i]).code;
      tokens.splice(i, 1);
    }
  }
  const slaveWord = /(^|[_-])slave([_.-]|$)/.test(base);
  if (slaveWord && BOARDS.slaves[board]) board = BOARDS.slaves[board];
  const role = slaveWord || BOARDS.codes[board]?.role === 'slave' ? 'slave' : 'master';

  const own = new Set([...repo.toLowerCase().split(/[-_]/), repo.toLowerCase().replace(/-/g, '')]);
  tokens = tokens.filter((t) => !own.has(t) && !NOISE.has(t));
  // a version other than the tag's (1_08)
  for (let i = 0; i + 1 < tokens.length; i++) {
    if (/^\d$/.test(tokens[i]) && /^\d\d$/.test(tokens[i + 1])) { tokens.splice(i, 2); i--; }
  }

  const video = [];
  const clocks = [];
  const extra = [];
  let audio = '';
  for (const t of tokens) {
    if (AUDIO[t]) audio = AUDIO[t];
    if (VIDEO[t]) { if (!video.includes(VIDEO[t])) video.push(VIDEO[t]); }
    else if (/^\d{3}$/.test(t)) clocks.push(+t);
    else if (/^(oc)?\d{3}(mhz)?$/.test(t)) clocks.push(+/\d+/.exec(t)[0]);
    else if (/^p\d{3}mhz$/.test(t)) clocks.push(+/\d+/.exec(t)[0]);
    else if (t !== 'soft') extra.push(WORDS[t] ?? cap(t));
  }
  let v = video.join(' + ');
  if (video.length === 2 && (video[1] === 'HSTX' || video[1] === 'PIO')) v = `${video[0]} (${video[1]})`;
  return {
    board, role, video: v, audio,
    clock: clocks[0] || 0, psramClock: clocks[1] || 0, variant: extra.join(' '),
  };
}

const FIELD = { board: '([a-z0-9]+)', version: '([a-z0-9._-]+?)' };

/** A "files" rule's pattern: * is any text, {board} {version} {video} {clock} {variant} name a part. */
export function ruleRegExp(match) {
  const names = [];
  const src = match.split(/(\*|\{\w+\})/).map((p) => {
    if (p === '*') return '.*';
    const m = /^\{(\w+)\}$/.exec(p);
    if (!m) return esc(p);
    names.push(m[1]);
    return FIELD[m[1]] ?? '([^_-]+)';
  }).join('');
  return { re: new RegExp(`^${src}$`, 'i'), names };
}

/**
 * One release file, after the manifest's rules (all that match apply, in
 * order). null when a rule says to skip it.
 */
export function describeFile(name, { repo, version, rules = [], entries = [] }) {
  const { board, ...said } = parseName(name, repo, version);
  const f = { ...said, boards: board ? [board] : [], entry: entries[0]?.id ?? null, prefer: false, launcher: true };
  for (const rule of rules) {
    const { re, names } = ruleRegExp(rule.match);
    const m = re.exec(name);
    if (!m) continue;
    if (rule.skip) return null;
    names.forEach((n, i) => {
      if (n === 'board') { const c = boardCode(m[i + 1]); if (c) f.boards = [c.code]; }
      else if (n === 'clock') f.clock = parseInt(m[i + 1], 10) || f.clock;
      else if (n !== 'version') f[n] = n === 'video' ? VIDEO[m[i + 1].toLowerCase()] ?? m[i + 1] : m[i + 1];
    });
    for (const k of ['entry', 'boards', 'video', 'audio', 'clock', 'variant', 'role', 'prefer', 'launcher']) {
      if (rule[k] !== undefined) f[k] = rule[k];
    }
  }
  return f;
}

const score = (f) =>
  (f.prefer ? 1e8 : 0)
  // no video in the name: the firmware's only output, HDMI nearly always
  + (/HDMI/.test(f.video) ? 3e6 : f.video === '' || /^(PIO|HSTX)$/.test(f.video) ? 2e6 : /DVI/.test(f.video) ? 1e6 : 0)
  + (/HSTX/.test(f.video) ? 1e5 : 0)
  + f.clock * 10
  + (f.variant === '' ? 5 : 0)
  + ({ I2S: 3, PWM: 2, AY: 1 }[f.audio] ?? 4);

/** The file to take when nobody chooses: preferred, HDMI, fastest, plainest, then this version's and the shortest name. */
export function defaultFile(files, version = '') {
  const cur = (f) => (version && f.name.replace(/_/g, '.').toLowerCase().includes(version.toLowerCase()) ? 1 : 0);
  return [...files].sort((a, b) => score(b) - score(a) || cur(b) - cur(a) || a.name.length - b.name.length)[0] ?? null;
}
