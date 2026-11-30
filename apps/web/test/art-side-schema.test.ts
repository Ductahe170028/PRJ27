import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ManifestSchema, MOTION_NAMES, MotionSchema } from '@game-creator/contracts';
import { bodyHeightOf, bodyScale, manifestFits } from '../src/game/art/manifest';
import { validSuppliedPacks } from '../src/game/art/loader';
import { fetchArtPacks } from '../src/lib/art-fetch';
import { PROCEDURAL_PACKS } from '../src/game/art/registry';

// Stage 5C: the new, optional fields of a manifest (view, facing, body.height, hand, grip, motion, tiles.size, props[].anchorY) and the
// rules that go with them. Every pack that existed before must stay valid and mean what it meant.
const problems = (value: unknown) => {
  const result = ManifestSchema.safeParse(value);
  return result.success ? [] : result.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`);
};
const base = { version: 1, source: 'png', license: 'CC0', author: 'someone', origin: '', sheet: 'sheet.png', view: 'side' } as const;
const one = { frames: [0], fps: 1, loop: true };
const hero = (patch: Record<string, unknown> = {}) => ({
  ...base, kind: 'hero', id: 'side-hero', frame: { w: 96, h: 128 }, columns: 1, body: { height: 112 }, anchor: { x: 0.5, y: 0.92 }, facing: 'right', hand: { x: 70, y: 70 },
  animations: { idle: one, move: one }, ...patch,
});
const kind = (patch: Record<string, unknown> = {}) => ({ frame: { w: 72, h: 112 }, columns: 1, body: { height: 100 }, animations: { move: one }, ...patch });
const family = (patch: Record<string, unknown> = {}) => ({ ...base, kind: 'family', id: 'side-family', kinds: { runner: kind(), spitter: kind({ facing: 'left', muzzle: { x: 8, y: 30 } }) }, ...patch });
const bunker = (patch: Record<string, unknown> = {}) => ({
  ...base, kind: 'base', id: 'side-base', frame: { w: 240, h: 240 }, columns: 2, body: { w: 160, h: 160 }, anchor: { x: 0.5, y: 0.65 },
  animations: { idle: one, destroyed: { frames: [1], fps: 1, loop: false } }, ...patch,
});
const rifle = (patch: Record<string, unknown> = {}) => ({
  ...base, kind: 'weapon', id: 'side-rifle', frame: { w: 96, h: 48 }, columns: 1, grip: { x: 24, y: 30 }, muzzle: { x: 94, y: 22 }, bullet: { style: 'dot', color: '#ffd24a' },
  animations: { idle: one, fire: one }, ...patch,
});
const biome = (patch: Record<string, unknown> = {}) => ({
  ...base, kind: 'biome', id: 'side-biome', tiles: { count: 2, size: 128, offset: { x: 0, y: 0 } }, wall: { x: 0, y: 128, w: 64, h: 64 },
  props: [{ x: 0, y: 192, w: 48, h: 80, anchorY: 0.95 }], ...patch,
});

describe('a pack seen from the side', () => {
  it('accepts a complete example of every kind of pack', () => {
    expect(problems(hero())).toEqual([]);
    expect(problems(family())).toEqual([]);
    expect(problems(bunker())).toEqual([]);
    expect(problems(rifle())).toEqual([]);
    expect(problems(biome())).toEqual([]);
    expect(problems({ ...base, kind: 'pickup', id: 'health', frame: { w: 24, h: 24 }, columns: 1, animations: { idle: one }, body: { radius: 10 } })).toEqual([]);
  });

  it('needs the height of a hero and of each enemy, and the grip of a gun', () => {
    expect(problems(hero({ body: { radius: 14 } })).join(' ')).toContain('body.height');
    expect(problems(family({ kinds: { runner: kind({ body: { radius: 11 } }) } })).join(' ')).toContain('body.height');
    expect(problems(rifle({ grip: undefined })).join(' ')).toContain('grip');
    // a pack seen from above still needs its radius
    expect(problems(hero({ view: undefined, body: { height: 112 } })).join(' ')).toContain('body.radius');
    expect(problems(hero({ view: 'topdown', body: { radius: 14 } }))).toEqual([]);
    expect(problems(family({ view: undefined })).join(' ')).toContain('body.radius');
  });

  it('accepts both a radius and a height in a body, and nothing else', () => {
    expect(problems(hero({ body: { radius: 14, height: 112 } }))).toEqual([]);
    expect(problems(hero({ body: { height: 0 } })).length).toBeGreaterThan(0);
    expect(problems(hero({ body: { height: 112, w: 3 } })).length).toBeGreaterThan(0);
  });

  it('knows only the two views and the two facings', () => {
    expect(problems(hero({ view: 'isometric' })).length).toBeGreaterThan(0);
    expect(problems(hero({ facing: 'up' })).length).toBeGreaterThan(0);
    expect(problems(family({ kinds: { runner: kind({ facing: 'left' }) } }))).toEqual([]);
    expect(problems(family({ kinds: { runner: kind({ facing: 'north' }) } })).length).toBeGreaterThan(0);
    expect(problems({ ...base, kind: 'fx', id: 'basic', frame: { w: 32, h: 32 }, columns: 1, animations: { puff: one } }).join(' ')).toContain('view');
  });

  it('keeps a base with its square inside the frame and its roof at most 60% of the frame', () => {
    expect(problems(bunker({ overhang: 56 }))).toEqual([]);
    expect(problems(bunker({ overhang: 145 })).join(' ')).toContain('overhang'); // more than 60% of 240
    expect(problems(bunker({ overhang: 144 }))).toEqual([]);
    // the square's top is at 0.65 * 240 - 80 = 76; an anchor lower down would put too much roof above it
    expect(problems(bunker({ anchor: { x: 0.5, y: 0.95 } }))).not.toEqual([]); // the square then leaves the frame at the bottom
    expect(problems(bunker({ anchor: { x: 0.5, y: 0.7 }, body: { w: 40, h: 40 } })).join(' ')).toContain('60%'); // its top is at 148 of 240
    // seen from above the old limit of 24 is kept
    expect(problems({ ...bunker({ view: undefined, overhang: 25 }), body: { w: 56, h: 56 } }).join(' ')).toContain('overhang');
    expect(problems({ ...bunker({ view: undefined, overhang: 24 }), body: { w: 56, h: 56 } })).toEqual([]);
  });
});

describe('the movement a pack may ask for', () => {
  it('is optional, picks one of the ready-made movements and bounds its numbers', () => {
    expect(problems(hero({ motion: { name: 'runner', bob: 4, tilt: 10, rate: 1.5 } }))).toEqual([]);
    expect(problems(hero({ motion: {} }))).toEqual([]);
    expect(problems(family({ kinds: { brute: kind({ motion: { name: 'crusher' } }) } }))).toEqual([]);
    expect(MOTION_NAMES).toEqual(['hero', 'runner', 'brute', 'swarmer', 'spitter', 'crusher', 'gunner']);
    for (const bad of [{ name: 'dancer' }, { bob: -1 }, { bob: 25 }, { tilt: 31 }, { rate: 0.1 }, { rate: 5 }, { speed: 3 }]) {
      expect(MotionSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });
});

describe('the scenery', () => {
  it('has a tile size of 32 to 256 and a foot (anchorY) for a prop, both optional', () => {
    expect(problems(biome())).toEqual([]);
    expect(problems(biome({ tiles: { count: 1 } }))).toEqual([]);
    expect(problems(biome({ tiles: { count: 2, size: 31 } })).length).toBeGreaterThan(0);
    expect(problems(biome({ tiles: { count: 2, size: 257 } })).length).toBeGreaterThan(0);
    expect(problems(biome({ props: [{ x: 0, y: 0, w: 20, h: 20, anchorY: 1.2 }] })).length).toBeGreaterThan(0);
    expect(problems(biome({ props: [{ x: 0, y: 0, w: 20, h: 20 }] }))).toEqual([]);
  });

  it('checks that the tiles of a given size, the wall and the props fit the sheet', () => {
    const m = ManifestSchema.parse(biome());
    expect(manifestFits(m, 256, 300)).toBe(true);
    expect(manifestFits(m, 255, 300)).toBe(false); // two tiles of 128 need 256 across
    expect(manifestFits(ManifestSchema.parse(biome({ tiles: { count: 2 } })), 128, 300)).toBe(true); // the old size, 64
  });

  it('lets a block of frames start far into a big sheet', () => {
    expect(problems(family({ kinds: { runner: kind({ offset: { x: 0, y: 3000 } }) } }))).toEqual([]);
    expect(problems(family({ kinds: { runner: kind({ offset: { x: 0, y: 5000 } }) } })).length).toBeGreaterThan(0);
  });
});

describe('packs that existed before', () => {
  it('are still valid, and mean what they meant: from above, facing right, no side fields', () => {
    for (const kindOfPack of Object.values(PROCEDURAL_PACKS)) {
      for (const pack of Object.values(kindOfPack)) {
        expect(problems(pack.manifest), pack.manifest.id).toEqual([]);
        expect(pack.manifest.view, pack.manifest.id).toBeUndefined();
      }
    }
    const grunt = JSON.parse(readFileSync(new URL('../public/art/hero/grunt-test/manifest.json', import.meta.url), 'utf8'));
    expect(problems(grunt)).toEqual([]);
    expect(grunt.view).toBeUndefined();
  });

  it('keep the scale of their body: radius for a disk, width for a square, and no scale of its own for a body that has only a height', () => {
    expect(bodyScale({ radius: 14 }, 14)).toBe(1);
    expect(bodyScale({ radius: 7 }, 14)).toBe(2);
    expect(bodyScale({ w: 80, h: 80 }, 72)).toBeCloseTo(0.9, 6);
    expect(bodyScale({ height: 112 }, 72)).toBe(1);
    expect(bodyScale({ radius: 14, height: 112 }, 14)).toBe(1);
    expect(bodyHeightOf({ height: 112 })).toBe(112);
    expect(bodyHeightOf({ radius: 14 })).toBeUndefined();
  });
});

describe('a side pack that is broken does not break the game', () => {
  const png = 'data:image/png;base64,iVBORw0KGgo=';
  it('is dropped by the game (and the game then draws the pack made by code), the good ones stay', () => {
    const good = { kind: 'hero', id: 'side-hero', manifest: hero(), image: png };
    const broken = { kind: 'hero', id: 'broken-hero', manifest: hero({ id: 'broken-hero', body: { radius: 14 } }), image: png };
    expect(validSuppliedPacks([broken, good]).map((p) => p.id)).toEqual(['side-hero']);
    expect(validSuppliedPacks([broken])).toEqual([]);
  });

  it('is left out by the page, and counted as a fallback', async () => {
    const respond = (body: unknown) => Promise.resolve({ ok: true, json: () => Promise.resolve(body), arrayBuffer: () => Promise.resolve(new Uint8Array([137, 80, 78, 71]).buffer) });
    const broken = hero({ id: 'side-hero', body: { radius: 14 } });
    const result = await fetchArtPacks([{ kind: 'hero', id: 'side-hero' }], [{ kind: 'hero', id: 'side-hero' }], { baseUrl: '/', fetch: (url) => respond(url.endsWith('manifest.json') ? broken : {}) });
    expect(result.art).toEqual([]);
    expect(result.fallbacks).toBe(1);
  });
});

describe('the fist and the puppet legs (Stage 5E)', () => {
  it('accepts a fist: a rectangle of the sheet, 4 to 128 px, anywhere in it', () => {
    expect(problems(hero({ fist: { x: 0, y: 130, w: 24, h: 24 } }))).toEqual([]);
    expect(problems(hero({ fist: { x: 4000, y: 4000, w: 128, h: 4 } }))).toEqual([]);
    for (const bad of [{ x: 0, y: 0, w: 3, h: 24 }, { x: 0, y: 0, w: 24, h: 129 }, { x: -1, y: 0, w: 24, h: 24 }, { x: 4097, y: 0, w: 24, h: 24 }, { x: 0, y: 0, w: 24.5, h: 24 }, { x: 0, y: 0, w: 24 }]) {
      expect(problems(hero({ fist: bad })).length, JSON.stringify(bad)).toBeGreaterThan(0);
    }
    expect(problems(rifle({ fist: { x: 0, y: 0, w: 24, h: 24 } })).join(' ')).toContain('fist');
  });

  it('checks that the fist lies inside the sheet', () => {
    const m = ManifestSchema.parse(hero({ fist: { x: 0, y: 130, w: 24, h: 24 } }));
    expect(manifestFits(m, 96, 160)).toBe(true);
    expect(manifestFits(m, 96, 153)).toBe(false);
    expect(manifestFits(m, 96, 128)).toBe(false);
  });

  it('takes rig: false, or a rig with a waist inside the frame (the split, the swing 0..30, the lift 0..10, the bob 0..10 are optional)', () => {
    expect(problems(hero({ rig: false }))).toEqual([]);
    expect(problems(hero({ rig: { waist: 70 } }))).toEqual([]);
    expect(problems(hero({ rig: { waist: 70, split: 40, swing: 30, lift: 10, bob: 10 } }))).toEqual([]);
    expect(problems(hero({ rig: true }))).not.toEqual([]);
    expect(problems(hero({ rig: {} }))).not.toEqual([]); // the waist is required
    for (const bad of [{ waist: 70, swing: 31 }, { waist: 70, lift: 11 }, { waist: 70, bob: 11 }, { waist: 70, swing: -1 }, { waist: 70, extra: 1 }, { waist: 1.5 }]) {
      expect(problems(hero({ rig: bad })).length, JSON.stringify(bad)).toBeGreaterThan(0);
    }
    // the waist and the split must lie inside the frame (96 x 128)
    expect(problems(hero({ rig: { waist: 128 } })).join(' ')).toContain('rig.waist');
    expect(problems(hero({ rig: { waist: 0 } })).join(' ')).toContain('rig.waist');
    expect(problems(hero({ rig: { waist: 70, split: 96 } })).join(' ')).toContain('rig.split');
    expect(problems(hero({ rig: { waist: 70, split: 95 } }))).toEqual([]);
  });

  it('takes a rig on each kind of a family (against the kind\'s own frame), and not on the family as a whole', () => {
    expect(problems(family({ kinds: { runner: kind({ rig: { waist: 60 } }), spitter: kind({ rig: false }) } }))).toEqual([]);
    expect(problems(family({ kinds: { runner: kind({ rig: { waist: 112 } }) } })).join(' ')).toContain('kinds.runner'); // the frame is 112 tall
    expect(problems(family({ rig: { waist: 60 } })).join(' ')).toContain('rig');
  });

  it('is optional: a pack that does not say anything is valid and means what it meant', () => {
    expect(problems(hero())).toEqual([]);
    expect(ManifestSchema.parse(hero()).rig).toBeUndefined();
    expect(ManifestSchema.parse(hero()).fist).toBeUndefined();
  });
});
