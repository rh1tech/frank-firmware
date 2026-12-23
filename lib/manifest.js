// frank/firmware.json and catalog/<slug>/entry.json: read and checked.
import { readFileSync } from 'node:fs';
import { validate } from './schema.js';
import { BOARDS, ruleRegExp } from './names.js';

const load = (n) => JSON.parse(readFileSync(new URL(`../schema/${n}.schema.json`, import.meta.url), 'utf8'));
const FIRMWARE = load('firmware');
const ENTRY = load('entry');
export const LANGS = ['en', 'ru', 'uk', 'be', 'de'];

const bytes = (s) => Buffer.byteLength(s ?? '');
const xml = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** A list of problems: what is wrong with a manifest, in words its author can act on. */
export function manifestProblems(m, slug) {
  const errors = validate(FIRMWARE, m);
  if (errors.length) return errors;
  if (slug && m.slug !== slug) errors.push(`slug: is "${m.slug}", the hub has this repository as "${slug}"`);
  const ids = m.entries.map((e) => e.id);
  if (new Set(ids).size !== ids.length) errors.push('entries: the same id twice');
  for (const e of m.entries) {
    // the launcher's buffers (frank-kickstart src/data/catalog.h), in UTF-8 bytes
    for (const [k, max] of [['title', 63], ['description', 1023], ['controls', 255]]) {
      if (bytes(e[k]) > max) errors.push(`entries ${e.id}.${k}: ${bytes(e[k])} bytes, the launcher holds ${max}`);
    }
    const total = bytes(xml(e.title) + xml(e.description) + xml(e.controls)) + bytes(m.authors.join(', ')) + 500;
    if (total > 4095) errors.push(`entries ${e.id}: its texts do not fit the launcher's 4 KB`);
  }
  for (const b of m.boards ?? []) if (!BOARDS.codes[b]) errors.push(`boards: ${b} is not a frank-sdk board`);
  for (const [i, r] of (m.files ?? []).entries()) {
    if (r.entry && !ids.includes(r.entry)) errors.push(`files[${i}].entry: there is no entry "${r.entry}"`);
    for (const b of r.boards ?? []) if (!BOARDS.codes[b]) errors.push(`files[${i}].boards: ${b} is not a frank-sdk board`);
    if ((r.match.match(/\*|\{/g) ?? []).length > 4) errors.push(`files[${i}].match: too many wildcards`);
    else ruleRegExp(r.match);
  }
  return errors;
}

export const entryProblems = (e) => validate(ENTRY, e);

/** The pictures a manifest names, each once. */
export const picturesOf = (m) => [...new Set([...(m.screenshots ?? []), ...m.entries.map((e) => e.cover).filter(Boolean)])];

/** The hub's translations fill in the languages the repository does not have. */
export function withTranslations(m, i18n) {
  if (!i18n) return m;
  const text = { ...m.text };
  for (const l of LANGS) if (!text[l] && i18n[l]) text[l] = i18n[l];
  return { ...m, text };
}

/** a >= b for dotted versions; a version with no numbers is never older. */
export function atLeast(a, b) {
  const n = (v) => (/^\d+(\.\d+)*/.exec(v)?.[0] ?? '').split('.').map(Number);
  if (!/^\d/.test(a)) return true;
  const [x, y] = [n(a), n(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  return true;
}
