import { describe, expect, it } from 'vitest';
import { FIELD, SHOOTER_LEVELS } from '@game-creator/contracts';
import { FRONT_LIGHT, WALL_FRONT, paintGround, tileOrientation, wallFrontRect, wallTopRect, type GroundContext } from '../src/game/render/background';
import { placeProps, tileSizeOf, tileVariant } from '../src/game/render/props';
import { BIOME_PACKS } from '../src/game/art/procedural/biomes';

// Stage 5C: the front face of every wall, the size of a ground tile, tiles that are turned by cell, and a scenery seen from the side that keeps
// its props out of the ground (they are sprites, ordered by their foot).
function recorder() {
  const calls: string[] = [];
  const gradient = { addColorStop: () => undefined };
  const state: Record<string, unknown> = {};
  const ctx = new Proxy({}, {
    get: (_target, name: string) => {
      if (name in state) return state[name];
      if (name === 'createRadialGradient') return () => gradient;
      if (name === 'createPattern') return () => 'PATTERN';
      return (...args: unknown[]) => { calls.push(`${name} ${args.filter((a) => typeof a === 'number').join(',')}`); };
    },
    set: (_target, name: string, value: unknown) => { state[name] = value; if (name === 'imageSmoothingEnabled') calls.push(`smooth ${String(value)}`); if (name === 'fillStyle') calls.push(`fill ${typeof value === 'string' ? value : 'object'}`); return true; },
  }) as unknown as GroundContext;
  return { ctx, calls };
}
const biome = BIOME_PACKS['zombie-city']!.manifest;
const level = SHOOTER_LEVELS.pillars;
const noTile = () => ({}) as CanvasImageSource;
const sheet = {} as CanvasImageSource;

describe('the front face of a wall', () => {
  it('is a strip right under the block, as wide as the block and 16 px tall, that never overlaps the top face', () => {
    expect(WALL_FRONT).toBe(16);
    for (const block of [{ x: 250, y: 190, width: 60, height: 60 }, { x: 480, y: 300, width: 200, height: 24 }, { x: 10, y: 100, width: 30, height: 90 }]) {
      const top = wallTopRect(block);
      const front = wallFrontRect(block)!;
      expect(front.x).toBe(top.x);
      expect(front.w).toBe(top.w);
      expect(front.h).toBe(16);
      expect(front.y).toBe(top.y + top.h); // it begins exactly where the top face ends
      expect(front.y).toBeGreaterThanOrEqual(top.y + top.h); // no overlap
    }
  });

  it('is cut short where the field ends, and is left out when there is no room', () => {
    const lowBlock = { x: 100, y: FIELD.bottom - 30, width: 40, height: 40 }; // its bottom edge is 10 px above the end
    expect(wallFrontRect(lowBlock)!.h).toBe(10);
    expect(wallFrontRect({ x: 100, y: FIELD.bottom - 20, width: 40, height: 40 })).toBeUndefined(); // it touches the end
  });

  it('is painted for every wall of every level, with every scenery: darker than the top (a black layer of 45%) with a thin light line on top', () => {
    expect(FRONT_LIGHT).toBe(0.55);
    for (const name of ['pillars', 'wall', 'base-siege', 'art-side-test'] as const) {
      const lvl = SHOOTER_LEVELS[name];
      const { ctx, calls } = recorder();
      paintGround(ctx, lvl, biome, sheet, placeProps(lvl, biome.props ?? []), noTile);
      for (const block of lvl.obstacles) {
        const front = wallFrontRect(block);
        if (!front) continue;
        expect(calls, `${name} front`).toContain(`fillRect ${front.x},${front.y},${front.w},${front.h}`);
        expect(calls, `${name} light line`).toContain(`fillRect ${front.x},${front.y},${front.w},1.5`);
      }
    }
  });

  it('is painted after every shadow and before every top, so that it never covers the top of another wall', () => {
    const lvl = { ...SHOOTER_LEVELS.pillars, obstacles: [{ x: 300, y: 200, width: 80, height: 60 }, { x: 300, y: 262, width: 80, height: 60 }] }; // the second stands 2 px under the first
    const { ctx, calls } = recorder();
    paintGround(ctx, lvl, biome, sheet, [], noTile);
    const index = (text: string) => calls.indexOf(text);
    const strokes = calls.map((c, i) => (c.startsWith('strokeRect') ? i : -1)).filter((i) => i >= 0);
    const first = wallFrontRect(lvl.obstacles[0]!)!;
    const frontAt = index(`fillRect ${first.x},${first.y},${first.w},${first.h}`);
    const shadowAt = index(`fillRect ${300 - 40 + 4},${200 - 30 + 4},80,60`);
    expect(shadowAt).toBeGreaterThan(-1);
    expect(frontAt).toBeGreaterThan(shadowAt);
    expect(Math.min(...strokes)).toBeGreaterThan(frontAt); // the tops (their edges) come last
  });
});

describe('the ground tiles of a pack', () => {
  it('are 64 px unless the pack says its tiles are another size', () => {
    expect(tileSizeOf({})).toBe(64);
    expect(tileSizeOf({ tiles: {} })).toBe(64);
    expect(tileSizeOf({ tiles: { size: 128 } })).toBe(128);
    const { ctx, calls } = recorder();
    paintGround(ctx, level, { ...biome, tiles: { count: 1, size: 128 } }, sheet, [], noTile);
    const cells = calls.filter((c) => c.startsWith('drawImage') && c.endsWith(',128,128'));
    expect(cells).toHaveLength(Math.ceil(960 / 128) * Math.ceil(540 / 128));
    expect(calls.filter((c) => c.endsWith(',64,64'))).toHaveLength(0);
  });

  it('are laid straight when there is one tile, and turned and mirrored by cell, by the level\'s seed, when a picture pack has two or more', () => {
    const two = { ...biome, tiles: { count: 2, size: 64 } };
    const straight = recorder();
    paintGround(straight.ctx, level, two, sheet, [], noTile, { orient: false });
    expect(straight.calls.filter((c) => c.startsWith('rotate'))).toHaveLength(0);
    const turned = recorder();
    paintGround(turned.ctx, level, two, sheet, [], noTile, { orient: true });
    expect(turned.calls.filter((c) => c.startsWith('rotate')).length).toBeGreaterThan(40);
    expect(turned.calls.filter((c) => c.startsWith('scale -1')).length).toBeGreaterThan(20);
    const one = recorder();
    paintGround(one.ctx, level, { ...biome, tiles: { count: 1, size: 64 } }, sheet, [], noTile, { orient: true });
    expect(one.calls.filter((c) => c.startsWith('rotate'))).toHaveLength(0); // one tile: laid straight
    // the same level always looks the same; another seed looks different
    const again = recorder();
    paintGround(again.ctx, level, two, sheet, [], noTile, { orient: true });
    expect(again.calls).toEqual(turned.calls);
    const other = recorder();
    paintGround(other.ctx, { ...level, seed: level.seed + 1 }, two, sheet, [], noTile, { orient: true });
    expect(other.calls).not.toEqual(turned.calls);
  });

  it('uses all four quarter turns and both mirrors, evenly enough', () => {
    const seen = new Set<string>();
    for (let row = 0; row < 9; row += 1) for (let col = 0; col < 15; col += 1) { const o = tileOrientation(4401, col, row); seen.add(`${o.turns}${o.flip}`); }
    expect(seen.size).toBe(8);
    expect(tileOrientation(1, 2, 3)).toEqual(tileOrientation(1, 2, 3));
    // the variant (which tile) is still chosen as before
    expect(tileVariant(4401, 3, 4, 2)).toBe(tileVariant(4401, 3, 4, 2));
  });

  it('are smoothed (not hard pixels) when the scenery is seen from the side, and hard pixels otherwise', () => {
    const side = recorder();
    paintGround(side.ctx, level, { ...biome, view: 'side' }, sheet, [], noTile);
    expect(side.calls).toContain('smooth true');
    const top = recorder();
    paintGround(top.ctx, level, biome, sheet, [], noTile);
    expect(top.calls).toContain('smooth false');
    expect(top.calls).not.toContain('smooth true');
  });
});

describe('the props of a scenery seen from the side', () => {
  it('are not painted into the ground (they are sprites, ordered by their foot); from above they are painted as they always were', () => {
    const props = placeProps(level, biome.props ?? []);
    expect(props.length).toBeGreaterThanOrEqual(25);
    const above = recorder();
    paintGround(above.ctx, level, biome, sheet, props, noTile);
    const side = recorder();
    paintGround(side.ctx, level, { ...biome, view: 'side' }, sheet, props, noTile);
    const draws = (calls: string[]) => calls.filter((c) => c.startsWith('drawImage')).length;
    expect(draws(above.calls) - draws(side.calls)).toBe(props.length);
  });
});
