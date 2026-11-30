import { describe, expect, it } from 'vitest';
import { ENEMY_TYPE_NAMES } from '@game-creator/contracts';
import { hasOwnFrames } from '../src/game/render/anim';
import {
  DEFAULT_FOOT, SHADOW_DEPTH, SORT_BASE, VISUAL_HEIGHT, framePoint, gripOrigin, gunBehind, gunFlipsY, handOf, makeFacing, naturalDir, needsFlip, shadowSize, sideScale, sortDepth, turnFacing,
  type Placed,
} from '../src/game/render/side';

describe('how big a sprite seen from the side is drawn', () => {
  it('has the heights of the spec in one table, one for the hero and one for every kind of enemy', () => {
    expect(VISUAL_HEIGHT).toEqual({ hero: 72, runner: 56, swarmer: 38, spitter: 62, brute: 92, gunner: 130, crusher: 150 });
    for (const type of ENEMY_TYPE_NAMES) expect(VISUAL_HEIGHT[type]).toBeGreaterThan(0);
    // the bosses stand taller than every ordinary enemy
    expect(Math.min(VISUAL_HEIGHT.gunner, VISUAL_HEIGHT.crusher)).toBeGreaterThan(Math.max(VISUAL_HEIGHT.runner, VISUAL_HEIGHT.brute, VISUAL_HEIGHT.swarmer, VISUAL_HEIGHT.spitter));
  });

  it('scales a sprite by VISUAL_HEIGHT over the height of its body', () => {
    expect(sideScale(112, 'hero')).toBeCloseTo(72 / 112, 10);
    expect(sideScale(100, 'runner')).toBeCloseTo(0.56, 10);
    expect(sideScale(220, 'crusher')).toBeCloseTo(150 / 220, 10);
    // a sprite then looks exactly its visual height tall
    for (const [key, height] of Object.entries(VISUAL_HEIGHT)) expect(sideScale(300, key as keyof typeof VISUAL_HEIGHT) * 300).toBeCloseTo(height, 8);
    expect(sideScale(undefined, 'hero')).toBe(1);
    expect(sideScale(0, 'hero')).toBe(1);
  });
});

describe('which way a picture looks', () => {
  it('is flipped only when it looks the other way than where the thing looks', () => {
    expect(naturalDir(undefined)).toBe(1);
    expect(naturalDir('right')).toBe(1);
    expect(naturalDir('left')).toBe(-1);
    expect(needsFlip('right', 1)).toBe(false);
    expect(needsFlip('right', -1)).toBe(true);
    expect(needsFlip(undefined, -1)).toBe(true);
    expect(needsFlip('left', -1)).toBe(false);
    expect(needsFlip('left', 1)).toBe(true);
  });

  it('turns when the way has changed enough, and not before: a small change or a quick change makes no flicker', () => {
    const facing = makeFacing(1, 0);
    expect(turnFacing(facing, -3, 1000, 8, 160)).toBe(false); // inside the dead zone
    expect(facing.dir).toBe(1);
    expect(turnFacing(facing, -50, 1000, 8, 160)).toBe(true);
    expect(facing.dir).toBe(-1);
    expect(turnFacing(facing, 50, 1100, 8, 160)).toBe(false); // too soon after the last turn
    expect(facing.dir).toBe(-1);
    expect(turnFacing(facing, 50, 1161, 8, 160)).toBe(true);
    expect(facing.dir).toBe(1);
    expect(turnFacing(facing, 50, 5000, 8, 160)).toBe(false); // already looking that way
    // a thing that hovers around zero never flips
    const hover = makeFacing(1, 0);
    let turns = 0;
    for (let i = 0; i < 200; i += 1) if (turnFacing(hover, i % 2 === 0 ? 4 : -4, i * 16, 8, 160)) turns += 1;
    expect(turns).toBe(0);
    // the hero follows his aim at once (no dead zone to speak of, no hold)
    const hero = makeFacing(1, 0);
    expect(turnFacing(hero, Math.cos(Math.PI * 0.9), 10, 0.05, 0)).toBe(true);
    expect(hero.dir).toBe(-1);
  });
});

describe('the gun in the hand', () => {
  const frame = { w: 96, h: 128 };
  const anchor = { x: 0.5, y: 0.92 };

  it('puts a point of the frame where the drawn sprite shows it: unflipped, flipped, scaled and turned', () => {
    const out = { x: 0, y: 0 };
    const plain: Placed = { x: 100, y: 200, scaleX: 0.5, scaleY: 0.5, rotation: 0 };
    // the foot (the anchor) is the origin: it lands exactly on the position
    expect(framePoint(plain, frame, anchor, { x: 48, y: 0.92 * 128 }, out)).toEqual({ x: 100, y: 200 });
    // 20 px to the right and 40 px up in the picture are 10 and 20 on the screen
    framePoint(plain, frame, anchor, { x: 68, y: 0.92 * 128 - 40 }, out);
    expect(out.x).toBeCloseTo(110, 8); expect(out.y).toBeCloseTo(180, 8);
    // a mirrored sprite (negative x scale) shows the same point on the other side of the foot
    framePoint({ ...plain, scaleX: -0.5 }, frame, anchor, { x: 68, y: 0.92 * 128 - 40 }, out);
    expect(out.x).toBeCloseTo(90, 8); expect(out.y).toBeCloseTo(180, 8);
    // a quarter turn about the foot: right becomes down
    framePoint({ ...plain, rotation: Math.PI / 2 }, frame, anchor, { x: 68, y: 0.92 * 128 }, out);
    expect(out.x).toBeCloseTo(100, 8); expect(out.y).toBeCloseTo(210, 8);
  });

  it('puts the gun\'s grip exactly on the hero\'s hand (the point a gun is held by is where it is drawn from)', () => {
    const hand = handOf({ hand: { x: 70, y: 70 }, frame, anchor });
    const placed: Placed = { x: 300, y: 250, scaleX: -0.64, scaleY: 0.66, rotation: 0.05 };
    const world = framePoint(placed, frame, anchor, hand, { x: 0, y: 0 });
    const grip = gripOrigin({ grip: { x: 24, y: 30 }, frame: { w: 96, h: 48 } });
    expect(grip).toEqual({ x: 0.25, y: 0.625 });
    // the gun image is placed at `world` with its origin at the grip: the grip pixel is drawn at `world`
    expect(world.x).toBeCloseTo(300 + (70 - 48) * -0.64 * Math.cos(0.05) - (70 - 117.76) * 0.66 * Math.sin(0.05), 8);
  });

  it('guesses a hand when the pack has none, and a grip from the anchor when there is no grip', () => {
    const guessed = handOf({ frame, anchor, body: { height: 112 } });
    expect(guessed.x).toBeGreaterThan(48); // in front of the body
    expect(guessed.y).toBeLessThan(0.92 * 128); // above the feet
    expect(gripOrigin({ anchor: { x: 0.2, y: 0.4 } })).toEqual({ x: 0.2, y: 0.4 });
    expect(gripOrigin({})).toEqual({ x: 0.3, y: 0.5 });
  });

  it('flips the gun upside down when it aims to the left, so its top is never underneath', () => {
    expect(gunFlipsY(0)).toBe(false);
    expect(gunFlipsY(Math.PI / 2 - 0.01)).toBe(false);
    expect(gunFlipsY(Math.PI / 2 + 0.01)).toBe(true);
    expect(gunFlipsY(Math.PI)).toBe(true);
    expect(gunFlipsY(-Math.PI + 0.1)).toBe(true);
    expect(gunFlipsY(-0.3)).toBe(false);
  });

  it('is behind the hero only when he aims away from the screen', () => {
    expect(gunBehind(-Math.PI / 2)).toBe(true);
    expect(gunBehind(Math.PI / 2)).toBe(false);
    expect(gunBehind(0)).toBe(false);
  });
});

describe('what is drawn in front of what', () => {
  it('orders upright things by the y of their feet: the lower on the screen, the later', () => {
    const things = [{ id: 'a', y: 400 }, { id: 'b', y: 120 }, { id: 'c', y: 305 }, { id: 'd', y: 539 }];
    const drawn = [...things].sort((p, q) => sortDepth(p.y) - sortDepth(q.y)).map((t) => t.id);
    expect(drawn).toEqual(['b', 'c', 'a', 'd']);
    expect(sortDepth(100)).toBeLessThan(sortDepth(101));
  });

  it('keeps every upright thing above the shadows and below the bullets, the effects and the bars', () => {
    expect(SHADOW_DEPTH).toBeLessThan(SORT_BASE);
    expect(sortDepth(0)).toBeGreaterThanOrEqual(SORT_BASE);
    expect(sortDepth(540, 5)).toBeLessThan(5.5); // bullets
  });

  it('puts a gun just above (or below) its owner, whatever the owner\'s y, and never above one that stands lower', () => {
    expect(sortDepth(300, 2)).toBeGreaterThan(sortDepth(300));
    expect(sortDepth(300, -2)).toBeLessThan(sortDepth(300));
    expect(sortDepth(300, 3)).toBeLessThan(sortDepth(301));
  });

  it('draws a shadow wide and flat, by the hit circle', () => {
    const small = shadowSize(10);
    const big = shadowSize(34);
    expect(small.w).toBeGreaterThan(small.h * 2);
    expect(big.w / small.w).toBeCloseTo(3.4, 8);
  });

  it('puts the feet at 92% of the frame down unless the pack says otherwise', () => {
    expect(DEFAULT_FOOT).toEqual({ x: 0.5, y: 0.92 });
  });
});

describe('which pictures of a pack are its own', () => {
  const idle = { frames: [0], fps: 1, loop: true };
  const move = { frames: [0], fps: 1, loop: true };
  it('are the ones with several frames, or with a frame that idle and move do not show', () => {
    expect(hasOwnFrames({ frames: [1, 2, 3], fps: 8, loop: false }, [idle, move])).toBe(true);
    expect(hasOwnFrames({ frames: [4], fps: 8, loop: false }, [idle, move])).toBe(true);
    expect(hasOwnFrames({ frames: [0], fps: 8, loop: false }, [idle, move])).toBe(false); // the same picture: the game makes the movement
    expect(hasOwnFrames(undefined, [idle, move])).toBe(false);
    expect(hasOwnFrames({ frames: [3], fps: 8, loop: false }, [undefined, undefined])).toBe(true);
  });
});
