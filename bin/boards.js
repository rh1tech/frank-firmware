#!/usr/bin/env node
// boards.json from the frank-sdk board files:
//   node bin/boards.js <murr checkout>/boards
// The aliases are the other spellings release files use for the same boards.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
if (!dir) { console.error('usage: boards.js <frank-sdk>/boards'); process.exit(2); }
const codes = {};
for (const f of readdirSync(dir).filter((n) => n.endsWith('.yaml')).sort()) {
  const get = (k) => new RegExp(`^${k}:\\s*([^#\\n]*)`, 'm').exec(readFileSync(join(dir, f), 'utf8'))?.[1].trim();
  codes[get('id')] = { name: get('name'), chip: get('mcu').toUpperCase(), role: get('role') };
}
const out = {
  codes,
  // short codes that were renamed or have a second spelling
  aliases: { pc: 'OP', z2: 'Z0', core2: 'C2', rp2350a: 'GA', rp2350b: 'GB' },
  // boards spelled out at the start of a file name (frank-test); longest first where one is a prefix of another
  names: {
    'adafruit-fruit-jam': 'AF', frankcore2: 'C2', frankm2: 'M2', frankmini: 'MN', franknano: 'FN',
    franknext_a: 'NA', franknext_b: 'NB', frankoldskool: 'OS', frankpga_a: 'PA', frankpga_b: 'PB',
    frankz0: 'FZ', frankzx: 'ZX', megafrank: 'MF', microfrank: 'MC', murmulator1: 'M1',
    'olimex-pico-pc': 'OP', 'olimex-pico-op': 'OP', 'olimex-rp2350pc': 'OL', 'pimoroni-pico-dv': 'DV',
    uktailwind: 'TW', 'waveshare-rp2350-pizero': 'Z0', zerofrank: 'ZF', xt8086: 'XT',
  },
  // the slave image that belongs to a master board
  slaves: { NA: 'SL', NB: 'SB', C2: 'SL' },
  // the boards frank-kickstart runs on (its src/data/catalog.h)
  launcher: ['M1', 'M2', 'Z0', 'NA', 'NB', 'FZ', 'FN', 'OP', 'AF', 'OL', 'PB', 'TW'],
};
writeFileSync(new URL('../boards.json', import.meta.url), `${JSON.stringify(out, null, 2)}\n`);
console.log(Object.keys(codes).length, 'boards');
