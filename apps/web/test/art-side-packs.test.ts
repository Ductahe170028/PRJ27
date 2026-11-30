import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { ManifestSchema, SHOOTER_LEVELS, ShooterLevelSchema, type Manifest } from '@game-creator/contracts';
import { frameRect, manifestFits } from '../src/game/art/manifest';
import { neededRefs } from '../src/game/art/refs';
import { effectiveLook } from '../src/game/render/look';
import { VISUAL_HEIGHT, sideScale } from '../src/game/render/side';

// Stage 5C: the five test packs (apps/web/scripts/make-test-art-side.mjs): they are valid, they fit their sheets, the feet of every sprite are on
// the anchor, the ground and wall pictures have no seam, and the level that uses them is valid. The test reads the PNG files itself.
const art = (kind: string, id: string, file: string) => new URL(`../public/art/${kind}/${id}/${file}`, import.meta.url);
const manifestOf = (kind: string, id: string): Manifest => ManifestSchema.parse(JSON.parse(readFileSync(art(kind, id, 'manifest.json'), 'utf8')));

interface Picture { w: number; h: number; rgba: Uint8Array }
/** A small PNG decoder (8-bit RGBA, no interlace, every filter): enough for the files this repo makes. */
function decode(path: URL): Picture {
  const bytes = readFileSync(path);
  expect([...bytes.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
  let offset = 8;
  let w = 0; let h = 0;
  const parts: Buffer[] = [];
  while (offset < bytes.length) {
    const length = bytes.readUInt32BE(offset);
    const type = bytes.toString('ascii', offset + 4, offset + 8);
    const data = bytes.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') { w = data.readUInt32BE(0); h = data.readUInt32BE(4); expect([data[8], data[9], data[12]]).toEqual([8, 6, 0]); }
    if (type === 'IDAT') parts.push(Buffer.from(data));
    offset += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(parts));
  const stride = w * 4;
  const rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    const filter = raw[y * (stride + 1)]!;
    for (let i = 0; i < stride; i += 1) {
      const x = raw[y * (stride + 1) + 1 + i]!;
      const a = i >= 4 ? rgba[y * stride + i - 4]! : 0;
      const b = y > 0 ? rgba[(y - 1) * stride + i]! : 0;
      const c = i >= 4 && y > 0 ? rgba[(y - 1) * stride + i - 4]! : 0;
      let value = x;
      if (filter === 1) value = x + a;
      else if (filter === 2) value = x + b;
      else if (filter === 3) value = x + ((a + b) >> 1);
      else if (filter === 4) { const p = a + b - c; const pa = Math.abs(p - a); const pb = Math.abs(p - b); const pc = Math.abs(p - c); value = x + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c); }
      rgba[y * stride + i] = value & 255;
    }
  }
  return { w, h, rgba };
}
const alphaAt = (p: Picture, x: number, y: number) => p.rgba[(y * p.w + x) * 4 + 3]!;
/** The lowest and the highest row that has an opaque pixel inside a block of the sheet. */
function opaqueRows(p: Picture, rect: { x: number; y: number; w: number; h: number }): { top: number; bottom: number } {
  let top = -1; let bottom = -1;
  for (let y = 0; y < rect.h; y += 1) {
    for (let x = 0; x < rect.w; x += 1) if (alphaAt(p, rect.x + x, rect.y + y) > 128) { if (top < 0) top = y; bottom = y; break; }
  }
  return { top, bottom };
}
const channel = (p: Picture, x: number, y: number, k: number) => p.rgba[(y * p.w + x) * 4 + k]!;
/** The mean difference of colour between two columns (or two rows) of a tile. */
function columnDiff(p: Picture, rect: { x: number; y: number; w: number; h: number }, a: number, b: number): number {
  let sum = 0;
  for (let y = 0; y < rect.h; y += 1) for (let k = 0; k < 3; k += 1) sum += Math.abs(channel(p, rect.x + a, rect.y + y, k) - channel(p, rect.x + b, rect.y + y, k));
  return sum / (rect.h * 3);
}
function rowDiff(p: Picture, rect: { x: number; y: number; w: number; h: number }, a: number, b: number): number {
  let sum = 0;
  for (let x = 0; x < rect.w; x += 1) for (let k = 0; k < 3; k += 1) sum += Math.abs(channel(p, rect.x + x, rect.y + a, k) - channel(p, rect.x + x, rect.y + b, k));
  return sum / (rect.w * 3);
}
const innerMean = (diff: (a: number, b: number) => number, size: number) => { let s = 0; for (let i = 0; i < size - 1; i += 1) s += diff(i, i + 1); return s / (size - 1); };

const PACKS = [['hero', 'trooper-test'], ['family', 'mutant-test'], ['base', 'bunker-test'], ['weapon', 'rifle-test'], ['biome', 'test-side']] as const;

describe('the test packs seen from the side', () => {
  it('are listed in the index, drawn from the side, procedural and valid, and fit their sheets', () => {
    const index = JSON.parse(readFileSync(new URL('../public/art/index.json', import.meta.url), 'utf8')) as Array<{ kind: string; id: string }>;
    for (const [kind, id] of PACKS) {
      expect(index, `${kind}/${id}`).toContainEqual({ kind, id });
      expect(id.includes('test')).toBe(true);
      const m = manifestOf(kind, id);
      expect(m.view).toBe('side');
      expect(m.license).toBe('procedural');
      expect(m.source).toBe('png');
      const picture = decode(art(kind, id, 'sheet.png'));
      expect(manifestFits(m, picture.w, picture.h), `${kind}/${id} fits`).toBe(true);
    }
    expect(index).toContainEqual({ kind: 'hero', id: 'grunt-test' }); // the older test pack is still there
  });

  it('have the hero\'s feet, and those of all six kinds of enemy, on their anchor (the point that sits on the hit circle)', () => {
    const hero = manifestOf('hero', 'trooper-test');
    const sheet = decode(art('hero', 'trooper-test', 'sheet.png'));
    const foot = Math.round(hero.anchor!.y * hero.frame!.h) - 1;
    const rows = opaqueRows(sheet, frameRect(hero.frame!, hero.columns!, 0));
    expect(Math.abs(rows.bottom - foot)).toBeLessThanOrEqual(2);
    expect(rows.top).toBeGreaterThanOrEqual(0);
    // he looks about as tall as the body says
    expect(rows.bottom - rows.top + 1).toBeGreaterThanOrEqual((hero.body as { height: number }).height - 4);
    const family = manifestOf('family', 'mutant-test');
    const picture = decode(art('family', 'mutant-test', 'sheet.png'));
    for (const [type, entry] of Object.entries(family.kinds!)) {
      const r = opaqueRows(picture, frameRect(entry.frame, entry.columns, 0, entry.offset));
      const kindFoot = Math.round((entry.anchor?.y ?? 0.92) * entry.frame.h) - 1;
      expect(Math.abs(r.bottom - kindFoot), `${type} foot`).toBeLessThanOrEqual(2);
      expect(r.bottom - r.top + 1, `${type} height`).toBeLessThanOrEqual(entry.body.height! + 4);
    }
  });

  it('give all six kinds in one sheet, with two that look left in the picture, and the bosses taller than the rest on the screen', () => {
    const family = manifestOf('family', 'mutant-test');
    expect(Object.keys(family.kinds!).sort()).toEqual(['brute', 'crusher', 'gunner', 'runner', 'spitter', 'swarmer']);
    expect(family.kinds!.swarmer!.facing).toBe('left');
    expect(family.kinds!.spitter!.facing).toBe('left');
    expect(family.kinds!.runner!.facing).toBe('right');
    expect(family.kinds!.spitter!.muzzle).toBeDefined();
    expect(family.kinds!.gunner!.muzzle).toBeDefined();
    for (const [type, entry] of Object.entries(family.kinds!)) {
      const key = type as keyof typeof VISUAL_HEIGHT;
      const height = entry.body.height!;
      expect(sideScale(height, key) * height).toBeCloseTo(VISUAL_HEIGHT[key], 8);
    }
    // the blocks of frames do not overlap each other in the sheet
    const rects = Object.values(family.kinds!).map((e) => frameRect(e.frame, e.columns, 0, e.offset));
    for (let i = 0; i < rects.length; i += 1) for (let j = i + 1; j < rects.length; j += 1) {
      const a = rects[i]!; const b = rects[j]!;
      expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, `${i} and ${j} overlap`).toBe(true);
    }
  });

  it('has a base whose square lies inside the frame, a roof above it, and a destroyed picture', () => {
    const base = manifestOf('base', 'bunker-test');
    expect(base.animations!.destroyed).toBeDefined();
    const body = base.body as { w: number; h: number };
    const centre = base.anchor!.y * base.frame!.h;
    expect(centre - body.h / 2).toBeGreaterThanOrEqual(0);
    expect(centre + body.h / 2).toBeLessThanOrEqual(base.frame!.h);
    const sheet = decode(art('base', 'bunker-test', 'sheet.png'));
    const idle = opaqueRows(sheet, frameRect(base.frame!, base.columns!, 0));
    expect(idle.top).toBeLessThan(centre - body.h / 2); // the building rises above its square
    expect(idle.bottom).toBeGreaterThanOrEqual(centre + body.h / 2 - 8); // and stands on it
  });

  it('has a gun whose barrel ends at the muzzle and whose grip is inside the picture', () => {
    const gun = manifestOf('weapon', 'rifle-test');
    const sheet = decode(art('weapon', 'rifle-test', 'sheet.png'));
    expect(gun.grip!.x).toBeLessThan(gun.frame!.w / 2);
    expect(alphaAt(sheet, gun.muzzle!.x - 2, gun.muzzle!.y)).toBeGreaterThan(128); // the barrel is there, just before its tip
    expect(alphaAt(sheet, gun.grip!.x, gun.grip!.y)).toBeGreaterThan(0);
  });

  it('have ground tiles and a wall texture with no seam: the edge that meets the opposite edge differs no more than two neighbouring lines do', () => {
    const m = manifestOf('biome', 'test-side');
    const sheet = decode(art('biome', 'test-side', 'sheet.png'));
    const size = m.tiles!.size ?? 64;
    const tiles = Array.from({ length: m.tiles!.count }, (_, i) => ({ x: (m.tiles!.offset?.x ?? 0) + i * size, y: m.tiles!.offset?.y ?? 0, w: size, h: size }));
    const wall = m.wall!;
    for (const rect of [...tiles, wall]) {
      const cols = columnDiff(sheet, rect, 0, rect.w - 1);
      const rows = rowDiff(sheet, rect, 0, rect.h - 1);
      expect(cols, `columns ${rect.x},${rect.y}`).toBeLessThanOrEqual(innerMean((a, b) => columnDiff(sheet, rect, a, b), rect.w) + 1.5);
      expect(rows, `rows ${rect.x},${rect.y}`).toBeLessThanOrEqual(innerMean((a, b) => rowDiff(sheet, rect, a, b), rect.h) + 1.5);
    }
    // two different tiles side by side meet as well: the right edge of one with the left edge of the other
    const [a, b] = tiles as [typeof tiles[number], typeof tiles[number]];
    let sum = 0;
    for (let y = 0; y < size; y += 1) for (let k = 0; k < 3; k += 1) sum += Math.abs(channel(sheet, a.x + size - 1, a.y + y, k) - channel(sheet, b.x, b.y + y, k));
    expect(sum / (size * 3)).toBeLessThanOrEqual(innerMean((p, q) => columnDiff(sheet, a, p, q), size) + 1.5);
    // the two tiles have about the same average colour, so that mixing them does not look patchy
    const mean = (r: typeof a, k: number) => { let s = 0; for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) s += channel(sheet, r.x + x, r.y + y, k); return s / (size * size); };
    for (let k = 0; k < 3; k += 1) expect(Math.abs(mean(a, k) - mean(b, k))).toBeLessThan(8);
    // the props have a foot (anchorY) and fit
    expect(m.props!.length).toBeGreaterThanOrEqual(3);
    for (const prop of m.props!) expect(prop.anchorY).toBeGreaterThan(0.5);
  });
});

describe('the level that shows them', () => {
  it('is valid, looks with the five side packs, and asks for exactly those packs', () => {
    const level = SHOOTER_LEVELS['art-side-test'];
    expect(ShooterLevelSchema.safeParse(level).success).toBe(true);
    expect(effectiveLook(level)).toEqual({ biome: 'test-side', hero: 'trooper-test', family: 'mutant-test', base: 'bunker-test', weapon: 'rifle-test' });
    expect(neededRefs(effectiveLook(level)).map((r) => `${r.kind}/${r.id}`)).toEqual(['biome/test-side', 'hero/trooper-test', 'family/mutant-test', 'base/bunker-test', 'weapon/rifle-test', 'pickup/health', 'fx/basic']);
    expect(level.base!.size).toBe(72);
    expect(level.obstacles.length).toBeGreaterThanOrEqual(4);
  });
});

describe('the test packs of Stage 5E: a fist, a hand at the chest, walking pictures', () => {
  it('give the soldier arms that hang, a hand at the chest (not at the hip), and a fist inside the sheet that is not empty', () => {
    for (const id of ['trooper-test', 'walker-test']) {
      const hero = manifestOf('hero', id);
      const sheet = decode(art('hero', id, 'sheet.png'));
      const body = hero.body as { height: number };
      const top = hero.anchor!.y * hero.frame!.h - body.height;
      expect(hero.hand!.y, id).toBeLessThan(top + 0.55 * body.height); // above the waist: at the chest
      expect(hero.hand!.y, id).toBeGreaterThan(top + 0.2 * body.height); // under the neck
      expect(hero.fist, id).toBeDefined();
      expect(manifestFits(hero, sheet.w, sheet.h), id).toBe(true);
      let opaque = 0;
      for (let y = 0; y < hero.fist!.h; y += 1) for (let x = 0; x < hero.fist!.w; x += 1) if (alphaAt(sheet, hero.fist!.x + x, hero.fist!.y + y) > 128) opaque += 1;
      expect(opaque / (hero.fist!.w * hero.fist!.h), `${id} fist`).toBeGreaterThan(0.35);
    }
  });

  it('keep the trooper a single picture (puppet legs) with the two legs apart under the hips, and give the walker a cycle of 4 frames that really differ', () => {
    const trooper = manifestOf('hero', 'trooper-test');
    expect(trooper.animations!.move!.frames).toEqual([0]);
    const sheet = decode(art('hero', 'trooper-test', 'sheet.png'));
    const foot = Math.round(trooper.anchor!.y * trooper.frame!.h) - 1;
    // a gap between the legs: the column at the split is empty from the knees to the foot line
    for (let y = foot - 18; y <= foot; y += 1) expect(alphaAt(sheet, 48, y), `y ${y}`).toBeLessThan(40);
    const walker = manifestOf('hero', 'walker-test');
    expect(walker.animations!.move!.frames).toEqual([1, 2, 3, 4]);
    expect(walker.animations!.idle!.frames).toEqual([0]);
    const walkSheet = decode(art('hero', 'walker-test', 'sheet.png'));
    const differ = (a: number, b: number) => {
      const ra = frameRect(walker.frame!, walker.columns!, a); const rb = frameRect(walker.frame!, walker.columns!, b);
      let count = 0;
      for (let y = 0; y < ra.h; y += 1) for (let x = 0; x < ra.w; x += 1) if ((alphaAt(walkSheet, ra.x + x, ra.y + y) > 128) !== (alphaAt(walkSheet, rb.x + x, rb.y + y) > 128)) count += 1;
      return count;
    };
    expect(differ(1, 3)).toBeGreaterThan(200);
    expect(differ(2, 4)).toBeGreaterThan(100);
    expect(differ(1, 2)).toBeGreaterThan(50);
    for (const index of [0, 1, 2, 3, 4]) { // the feet are on the foot line in every frame
      const rows = opaqueRows(walkSheet, frameRect(walker.frame!, walker.columns!, index));
      expect(Math.abs(rows.bottom - foot), `frame ${index}`).toBeLessThanOrEqual(2);
    }
  });

  it('give three kinds of the family a walk of 4 frames and leave the other three as one picture (for the puppet legs and the crawler)', () => {
    const family = manifestOf('family', 'mutant-test');
    for (const type of ['runner', 'brute', 'spitter'] as const) {
      const entry = family.kinds![type]!;
      expect(entry.columns, type).toBe(5);
      expect(entry.animations.move!.frames, type).toEqual([1, 2, 3, 4]);
      expect(entry.animations.idle!.frames, type).toEqual([0]);
    }
    for (const type of ['swarmer', 'gunner', 'crusher'] as const) expect(family.kinds![type]!.animations.move!.frames, type).toEqual([0]);
    const picture = decode(art('family', 'mutant-test', 'sheet.png'));
    expect(manifestFits(family, picture.w, picture.h)).toBe(true);
  });
});
