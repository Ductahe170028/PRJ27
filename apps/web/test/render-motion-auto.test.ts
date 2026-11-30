import { describe, expect, it } from 'vitest';
import { ENEMY_TYPE_NAMES } from '@game-creator/contracts';
import {
  BREATH, MOTION_BY_KIND, STEP_WRAP, bounceOf, breathScale, dieDuration, dieFinished, flashOf, kickOf, lungeOf, motionFor, newInput, newTransform, paramsFor, stepDone, stepPhase,
  type MotionInput, type MotionKey,
} from '../src/game/render/motion';

// Stage 5C: the movement that the game makes for a sprite that has one picture. Pure functions of real time and of what the thing does.
const input = (patch: Partial<MotionInput> = {}): MotionInput => ({ ...newInput(), ...patch });
const run = (key: MotionKey, patch: Partial<MotionInput> = {}, override?: Parameters<typeof paramsFor>[1]) => ({ ...motionFor(paramsFor(key, override), input(patch), newTransform()) });
const KEYS = Object.keys(MOTION_BY_KIND) as MotionKey[];

describe('the table of movements', () => {
  it('has one for the hero and one for each kind of enemy', () => {
    expect(KEYS.sort()).toEqual(['hero', ...ENEMY_TYPE_NAMES].sort());
  });

  it('makes each kind move as the spec says: a runner bounces high and leans, a brute is slow and heavy, a swarmer shivers, a spitter sways, the bosses stomp', () => {
    const t = MOTION_BY_KIND;
    expect(t.runner.bob).toBeGreaterThan(t.brute.bob);
    expect(t.runner.tilt).toBeGreaterThan(t.brute.tilt);
    expect(t.runner.stride).toBeLessThan(t.brute.stride); // more steps for the same distance: quick
    expect(t.brute.stride).toBeGreaterThan(t.hero.stride); // slow
    expect(t.swarmer.jitter).toBeGreaterThan(0);
    expect(t.swarmer.bob).toBeLessThan(t.runner.bob); // low
    expect(t.spitter.sway).toBeGreaterThan(0);
    expect(t.crusher.stomp && t.gunner.stomp).toBe(true);
    expect(t.runner.stomp || t.brute.stomp || t.hero.stomp).toBe(false);
    expect(Math.min(t.crusher.stride, t.gunner.stride)).toBeGreaterThan(t.brute.stride); // the slowest steps of all
    expect(t.crusher.dieMs).toBe(1000);
    expect(t.runner.dieMs).toBe(450);
    expect(t.crusher.lunge).toBeGreaterThan(t.brute.lunge); // a boss lunges harder
  });

  it('lets a pack start from another kind\'s movement and change the numbers', () => {
    expect(paramsFor('brute')).toBe(MOTION_BY_KIND.brute);
    expect(paramsFor('brute', { name: 'runner' })).toEqual(MOTION_BY_KIND.runner);
    expect(paramsFor('brute', { bob: 9 }).bob).toBe(9);
    expect(paramsFor('brute', { bob: 9 }).tilt).toBe(MOTION_BY_KIND.brute.tilt);
    expect(paramsFor('brute', { tilt: 12 }).tilt).toBe(12);
    expect(paramsFor('brute', { rate: 2 }).stride).toBe(MOTION_BY_KIND.brute.stride / 2); // twice the steps for the same walk
    expect(paramsFor('brute', {})).toEqual(MOTION_BY_KIND.brute);
  });
});

describe('walking', () => {
  it('advances the phase with the distance walked, and stops it when the thing stands still', () => {
    const stride = 30;
    // 60 px/s for one second is two strides: two steps
    expect(stepPhase(0, 60, 1000, stride)).toBeCloseTo(2, 10);
    // the same distance in many small frames gives the same phase
    let phase = 0;
    for (let i = 0; i < 60; i += 1) phase = stepPhase(phase, 60, 1000 / 60, stride);
    expect(phase).toBeCloseTo(2, 8);
    // standing (or nearly): the phase does not move
    expect(stepPhase(1.37, 0, 1000, stride)).toBe(1.37);
    expect(stepPhase(1.37, 7.9, 1000, stride)).toBe(1.37);
    expect(stepPhase(1.37, 60, 0, stride)).toBe(1.37);
  });

  it('makes the phase faster at a higher speed (so the feet keep up with the ground)', () => {
    const slow = stepPhase(0, 80, 500, 30);
    const fast = stepPhase(0, 240, 500, 30);
    expect(fast).toBeCloseTo(slow * 3, 10);
  });

  it('wraps the phase so that it never grows without end', () => {
    expect(stepPhase(STEP_WRAP - 0.1, 300, 1000, 30)).toBeLessThan(STEP_WRAP);
    expect(stepPhase(STEP_WRAP - 0.1, 300, 1000, 30)).toBeGreaterThanOrEqual(0);
    expect(stepDone(1.9, 2.1)).toBe(true);
    expect(stepDone(1.1, 1.9)).toBe(false);
  });

  it('bobs once per step: on the ground at whole steps, highest between them', () => {
    expect(bounceOf(0)).toBeCloseTo(0, 10);
    expect(bounceOf(1)).toBeCloseTo(0, 10);
    expect(bounceOf(0.5)).toBeCloseTo(1, 10);
    expect(bounceOf(1.5)).toBeCloseTo(1, 10);
  });

  it('is deterministic: the same moment gives the same movement', () => {
    const patch = { now: 4321, phase: 3.3, moving: true, sinceHit: 40, seed: 2 };
    expect(run('runner', patch)).toEqual(run('runner', patch));
  });

  it('bobs up (and squashes on the ground, stretches in the air) while it walks, and leans from side to side', () => {
    const ground = run('runner', { moving: true, phase: 1 });
    const air = run('runner', { moving: true, phase: 1.5 });
    expect(ground.dy).toBeCloseTo(0, 8);
    expect(air.dy).toBeCloseTo(-MOTION_BY_KIND.runner.bob, 8);
    expect(ground.scaleY).toBeLessThan(1);
    expect(air.scaleY).toBeGreaterThan(1);
    expect(ground.scaleX).toBeGreaterThan(air.scaleX); // wide on the ground, narrow in the air
    const left = run('runner', { moving: true, phase: 0.5 }).rotation;
    const right = run('runner', { moving: true, phase: 1.5 }).rotation;
    expect(left).toBeGreaterThan(0);
    expect(right).toBeLessThan(0);
    expect(left).toBeCloseTo((MOTION_BY_KIND.runner.tilt * Math.PI) / 180, 8);
  });

  it('does not bob when it stands still, whatever its phase: it breathes instead', () => {
    for (const phase of [0, 0.5, 1.5, 3.7]) {
      const t = run('runner', { moving: false, phase, now: 0 });
      expect(t.dy).toBe(0);
      expect(t.rotation).toBe(0);
      expect(t.dx).toBe(0);
    }
  });
});

describe('standing still', () => {
  it('breathes: the height changes by 2% at 1.2 Hz and the width not at all', () => {
    expect(breathScale(0)).toBe(1);
    const quarter = 1000 / 1.2 / 4; // a quarter of a breath: the top
    expect(breathScale(quarter)).toBeCloseTo(1 + BREATH, 8);
    expect(breathScale(3 * quarter)).toBeCloseTo(1 - BREATH, 8);
    expect(breathScale(1000 / 1.2)).toBeCloseTo(1, 8);
    const t = run('brute', { now: quarter, moving: false });
    expect(t.scaleY).toBeCloseTo(1.02, 8);
    expect(t.scaleX).toBe(1);
  });

  it('breathes out of step with its neighbour (a seed of its own)', () => {
    expect(breathScale(500, 0)).not.toBeCloseTo(breathScale(500, 2), 3);
  });
});

describe('attacking, shooting, being hit', () => {
  it('lunges toward what it attacks by 4 to 6 px (a boss more) and comes back, again and again while it attacks', () => {
    const p = MOTION_BY_KIND.runner;
    expect(lungeOf(0, p.lungeMs)).toBe(0);
    expect(lungeOf(p.lungeMs / 2, p.lungeMs)).toBeCloseTo(1, 10);
    expect(lungeOf(p.lungeMs, p.lungeMs)).toBe(0);
    const peak = run('runner', { attacking: true, attackMs: p.lungeMs / 2, aimX: 1, aimY: 0 });
    expect(peak.dx).toBeCloseTo(p.lunge, 8);
    expect(peak.dx).toBeGreaterThanOrEqual(4);
    expect(peak.dx).toBeLessThanOrEqual(6);
    expect(peak.scaleX).toBeGreaterThan(1); // it stretches with the lunge
    expect(run('runner', { attacking: true, attackMs: p.lungeMs * 3 + p.lungeMs / 2, aimX: 1 }).dx).toBeCloseTo(p.lunge, 8); // the next lunge
    const down = run('runner', { attacking: true, attackMs: p.lungeMs / 2, aimX: 0, aimY: 1 });
    expect(down.dx).toBeCloseTo(0, 8);
    expect(down.dy).toBeCloseTo(p.lunge, 8);
    expect(run('crusher', { attacking: true, attackMs: MOTION_BY_KIND.crusher.lungeMs / 2, aimX: 1 }).dx).toBeGreaterThan(8);
    expect(run('runner', { attacking: false, attackMs: p.lungeMs / 2, aimX: 1 }).dx).toBe(0);
  });

  it('kicks back 2 to 4 px against the aim when it shoots, and the kick dies down fast', () => {
    expect(kickOf(0)).toBe(1);
    expect(kickOf(45)).toBeCloseTo(0.5, 8);
    expect(kickOf(90)).toBe(0);
    expect(kickOf(500)).toBe(0);
    const hero = run('hero', { sinceShot: 0, shotX: 1, shotY: 0 });
    expect(hero.dx).toBeCloseTo(-2, 8);
    expect(run('spitter', { sinceShot: 0, shotX: 0, shotY: -1 }).dy).toBeCloseTo(3, 8);
    expect(run('gunner', { sinceShot: 0, shotX: 1 }).dx).toBeCloseTo(-4, 8);
    expect(run('hero', { sinceShot: 200, shotX: 1 }).dx).toBe(0);
  });

  it('flashes white for 80 ms and is pushed back 3 px, then comes back', () => {
    expect(flashOf(0)).toBe(1);
    expect(flashOf(40)).toBeCloseTo(0.5, 8);
    expect(flashOf(80)).toBe(0);
    expect(flashOf(1e9)).toBe(0);
    expect(run('runner', { sinceHit: 0 }).flash).toBe(1);
    expect(run('runner', { sinceHit: 100 }).flash).toBe(0);
    expect(run('runner', { sinceHit: 80, back: -1 }).dx).toBeCloseTo(-3, 8); // the middle of the push
    expect(run('runner', { sinceHit: 80, back: 1 }).dx).toBeCloseTo(3, 8);
    expect(run('runner', { sinceHit: 0, back: 1 }).dx).toBeCloseTo(0, 8);
    expect(run('runner', { sinceHit: 160, back: 1 }).dx).toBe(0);
    expect(run('runner', { sinceHit: 1e9, back: 1 }).dx).toBe(0);
  });
});

describe('dying', () => {
  it('falls backward about 85 degrees in the first half, then fades, and is over after 450 ms (a boss after 1 s)', () => {
    expect(dieDuration(MOTION_BY_KIND.runner, false)).toBe(450);
    expect(dieDuration(MOTION_BY_KIND.crusher, false)).toBe(1000);
    const start = run('runner', { dying: true, sinceDeath: 0, dir: 1 });
    expect(start.rotation).toBeCloseTo(0, 8);
    expect(start.alpha).toBe(1);
    const mid = run('runner', { dying: true, sinceDeath: 225, dir: 1 });
    expect(mid.rotation).toBeCloseTo(-(85 * Math.PI) / 180, 8); // fallen, backward (it looked right: it falls to the left)
    expect(mid.alpha).toBeCloseTo(1, 8); // not yet fading
    expect(run('runner', { dying: true, sinceDeath: 225, dir: -1 }).rotation).toBeCloseTo((85 * Math.PI) / 180, 8);
    const late = run('runner', { dying: true, sinceDeath: 337.5, dir: 1 });
    expect(late.alpha).toBeGreaterThan(0);
    expect(late.alpha).toBeLessThan(1);
    expect(late.dy).toBeGreaterThan(0); // it sinks
    const end = run('runner', { dying: true, sinceDeath: 450, dir: 1 });
    expect(end.alpha).toBe(0);
    expect(dieFinished(MOTION_BY_KIND.runner, 449, false)).toBe(false);
    expect(dieFinished(MOTION_BY_KIND.runner, 450, false)).toBe(true);
    expect(dieFinished(MOTION_BY_KIND.crusher, 999, false)).toBe(false);
    expect(dieFinished(MOTION_BY_KIND.crusher, 1000, false)).toBe(true);
    // a boss falls slower: at 450 ms it is not yet down
    expect(Math.abs(run('crusher', { dying: true, sinceDeath: 250, dir: 1 }).rotation)).toBeLessThan((85 * Math.PI) / 180);
  });

  it('never gets lighter and then darker, and never turns back: a smooth fall', () => {
    let alpha = 1;
    let turn = 0;
    for (let ms = 0; ms <= 450; ms += 10) {
      const t = run('brute', { dying: true, sinceDeath: ms, dir: 1 });
      expect(t.alpha).toBeLessThanOrEqual(alpha + 1e-12);
      expect(Math.abs(t.rotation)).toBeGreaterThanOrEqual(turn - 1e-12);
      alpha = t.alpha; turn = Math.abs(t.rotation);
    }
  });

  it('leaves the hero lying (a little faded) rather than gone', () => {
    const end = run('hero', { dying: true, sinceDeath: 450, dir: 1 });
    expect(end.alpha).toBeCloseTo(MOTION_BY_KIND.hero.dieKeep, 8);
    expect(end.rotation).toBeCloseTo(-(85 * Math.PI) / 180, 8);
  });
});

describe('a boss rushing', () => {
  it('swells and shivers fast while it warns, and stretches along the rush while it charges', () => {
    const quiet = run('crusher', { now: 0 });
    const warn = run('crusher', { now: 1000 / 9 / 4, telegraph: true }); // the top of the swelling
    expect(warn.scaleX).toBeGreaterThan(quiet.scaleX);
    expect(warn.scaleY).toBeGreaterThan(quiet.scaleY);
    const shiver = new Set([0, 1, 2, 3, 4, 5, 6].map((i) => run('crusher', { now: i * 9, telegraph: true }).dx.toFixed(3)));
    expect(shiver.size).toBeGreaterThan(3);
    const right = run('crusher', { charging: true, chargeX: 1, chargeY: 0 });
    expect(right.scaleX).toBeGreaterThan(1.2);
    expect(right.scaleY).toBeLessThan(1);
    expect(right.rotation).toBeGreaterThan(0); // it leans into the rush
    const down = run('crusher', { charging: true, chargeX: 0, chargeY: 1 });
    expect(down.scaleY).toBeGreaterThan(1.15);
    expect(down.scaleX).toBeLessThan(1);
    expect(run('crusher', { charging: false, chargeX: 1 }).scaleX).toBe(1);
  });
});

describe('for a player who asked for less motion', () => {
  const walking = { moving: true, phase: 1.5, sinceHit: 0, back: 1, now: 0 };
  it('bobs less, leans less, squashes less, does not flash and is not pushed', () => {
    const full = run('runner', { ...walking, reduced: false });
    const calm = run('runner', { ...walking, reduced: true });
    expect(Math.abs(calm.dy)).toBeLessThan(Math.abs(full.dy) * 0.5);
    expect(calm.flash).toBe(0);
    expect(full.flash).toBe(1);
    expect(Math.abs(run('runner', { moving: true, phase: 0.5, reduced: true }).rotation)).toBeLessThan(Math.abs(run('runner', { moving: true, phase: 0.5 }).rotation) * 0.5);
    expect(Math.abs(calm.scaleY - 1)).toBeLessThan(Math.abs(full.scaleY - 1));
    expect(run('runner', { sinceHit: 80, back: 1, reduced: true }).dx).toBe(0);
  });

  it('has no shiver, no kick and no shake, and dies by fading only, in 300 ms', () => {
    expect(run('swarmer', { moving: true, phase: 0.3, now: 123, reduced: true }).dx).toBe(0);
    expect(run('spitter', { moving: true, phase: 0.5, reduced: true }).dx).toBe(0);
    expect(run('hero', { sinceShot: 0, shotX: 1, reduced: true }).dx).toBe(0);
    expect(run('crusher', { telegraph: true, now: 7, reduced: true }).dx).toBe(0);
    expect(dieDuration(MOTION_BY_KIND.crusher, true)).toBe(300);
    const falling = run('brute', { dying: true, sinceDeath: 150, dir: 1, reduced: true });
    expect(falling.rotation).toBe(0);
    expect(falling.alpha).toBeCloseTo(0.5, 8);
    expect(run('brute', { dying: true, sinceDeath: 300, dir: 1, reduced: true }).alpha).toBe(0);
  });
});
