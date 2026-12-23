// What a UF2 image is: chip, flash range. Parsed, never run.
const MAGIC0 = 0x0a324655;
const MAGIC1 = 0x9e5d5157;
const MAGIC_END = 0x0ab16f30;
const NOT_MAIN_FLASH = 0x1;
const HAS_FAMILY = 0x2000;
const FAMILY = {
  0xe48bff56: 'RP2040',
  0xe48bff59: 'RP2350',
  0xe48bff5a: 'RP2350 RISC-V',
  0xe48bff5b: 'RP2350 NS',
};
const ABSOLUTE = 0xe48bff57; // the RP2350-E10 workaround block

export const LAUNCHER_AREA = 0x10fbf000; // frank-kickstart: ZERO_BLOCK, then the launcher
export const MAX_UF2 = 64 * 1024 * 1024;

/** { chip, start, end } of a Buffer; throws with the reason when it is not a usable UF2. */
export function inspectUf2(buf) {
  if (buf.length < 512 || buf.length % 512) throw new Error('not a UF2 file (its size is not a multiple of 512)');
  let start = Infinity;
  let end = 0;
  const chips = new Set();
  for (let o = 0; o < buf.length; o += 512) {
    if (buf.readUInt32LE(o) !== MAGIC0 || buf.readUInt32LE(o + 4) !== MAGIC1 || buf.readUInt32LE(o + 508) !== MAGIC_END) {
      throw new Error(`not a UF2 file (bad block ${o / 512})`);
    }
    const flags = buf.readUInt32LE(o + 8);
    if (flags & NOT_MAIN_FLASH) continue;
    const family = flags & HAS_FAMILY ? buf.readUInt32LE(o + 28) : 0;
    if (family === ABSOLUTE) continue;
    if (!FAMILY[family]) throw new Error(`UF2 for an unknown chip (family 0x${family.toString(16)})`);
    chips.add(FAMILY[family]);
    const addr = buf.readUInt32LE(o + 12);
    const size = buf.readUInt32LE(o + 16);
    if (size > 476) throw new Error(`not a UF2 file (bad block ${o / 512})`);
    start = Math.min(start, addr);
    end = Math.max(end, addr + size);
  }
  if (!chips.size) throw new Error('the UF2 has no image in it');
  if (chips.size > 1) throw new Error(`the UF2 holds images for several chips (${[...chips].join(', ')})`);
  return { chip: [...chips][0], start, end };
}

/** Why frank-kickstart cannot install this image, or null. */
export function launcherProblem(u) {
  if (u.chip === 'RP2040') return 'RP2040 image';
  if (u.chip !== 'RP2350') return `${u.chip} image`;
  if (u.start !== 0x10000000) return `starts at 0x${u.start.toString(16)}, not at the start of the flash`;
  if (u.end > LAUNCHER_AREA) return `ends at 0x${u.end.toString(16)}, inside the launcher's flash (0x${LAUNCHER_AREA.toString(16)} and up)`;
  return null;
}
