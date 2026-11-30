import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ManifestSchema, type Manifest } from '@game-creator/contracts';
import { frameByPhase } from '../src/game/render/anim';
import { HEADING_LEAN, MOTION_BY_KIND, OWN_FRAMES_SHARE, lightParams, motionFor, newInput, newTransform, paramsFor, type MotionInput } from '../src/game/render/motion';
import {
  DEFAULT_LIFT, DEFAULT_SWING, DEFAULT_WAIST, RIG_EASE_MS, RIG_OVERLAP, defaultRigApplies, legPivots, newPose, rigAmount, rigCuts, rigFrameName, rigGeometry, rigPose, rigShown, rigSpec,
} from '../src/game/render/rig';
import { walkInfo } from '../src/game/render/walk';
import { cutFramesOf } from '../src/game/render/frames';

// Stage 5E: puppet legs for a sprite with one picture, walking pictures of a pack's own, and the small extras of walking.
const manifestOf = (kind: string, id: string): Manifest => ManifestSchema.parse(JSON.parse(readFileSync(new URL(`../public/art/${kind}/${id}/manifest.json`, import.meta.url), 'utf8')));
const frame = { w: 96, h: 128 };
const anchor = { x: 0.5, y: 0.92 };

describe('where the legs are cut', () => {
  it('puts the default waist at 55% of the visible height, counted from the top of the head, and the split in the middle', () => {
    const g = rigGeometry(undefined, 'hero', frame, anchor, 112)!;
    const top = 0.92 * 128 - 112;
    expect(DEFAULT_WAIST).toBe(0.55);
    expect(g.waist).toBe(Math.round(top + 0.55 * 112));
    expect(g.split).toBe(48);
    // a kind with another frame
    expect(rigGeometry(undefined, 'brute', { w: 128, h: 168 }, { x: 0.5, y: 0.92 }, 154)).toEqual({ waist: Math.round(0.92 * 168 - 154 + 0.55 * 154), split: 64 });
  });

  it('takes the waist and the split of the pack when it gives them, and none when the pack says rig: false', () => {
    expect(rigGeometry({ waist: 70, split: 40 }, 'hero', frame, anchor, 112)).toEqual({ waist: 70, split: 40 });
    expect(rigGeometry({ waist: 70 }, 'hero', frame, anchor, 112)).toEqual({ waist: 70, split: 48 });
    expect(rigGeometry(false, 'hero', frame, anchor, 112)).toBeUndefined();
  });

  it('gives no legs to a swarmer (it crawls) unless its pack asks, and none when there is no body height to work from', () => {
    expect(defaultRigApplies('swarmer')).toBe(false);
    for (const key of ['hero', 'runner', 'brute', 'spitter', 'gunner', 'crusher'] as const) expect(defaultRigApplies(key)).toBe(true);
    expect(rigGeometry(undefined, 'swarmer', frame, anchor, 64)).toBeUndefined();
    expect(rigGeometry({ waist: 30 }, 'swarmer', frame, anchor, 64)).toEqual({ waist: 30, split: 48 });
    expect(rigGeometry(undefined, 'hero', frame, anchor, undefined)).toBeUndefined();
  });

  it('cuts three pieces that overlap by 3 px at the hips (no gap), cover the whole frame, and never overlap each other left to right', () => {
    const g = { waist: 70, split: 48 };
    const { upper, legL, legR } = rigCuts(g, frame);
    expect(RIG_OVERLAP).toBe(3);
    expect(upper).toEqual({ x: 0, y: 0, w: 96, h: 73 });
    expect(legL).toEqual({ x: 0, y: 67, w: 48, h: 61 });
    expect(legR).toEqual({ x: 48, y: 67, w: 48, h: 61 });
    expect(legL.y).toBeLessThan(upper.y + upper.h); // the legs start above where the upper body ends
    expect(legL.y + legL.h).toBe(frame.h);
    expect(legL.x + legL.w).toBe(legR.x);
    expect(legR.x + legR.w).toBe(frame.w);
    // an odd waist or split near the edges stays inside the frame
    const edge = rigCuts({ waist: 127, split: 95 }, frame);
    expect(edge.upper.h).toBeLessThanOrEqual(frame.h);
    expect(edge.legR.w).toBeGreaterThanOrEqual(1);
  });

  it('turns each leg about the middle of its width, at the waist', () => {
    expect(legPivots({ waist: 70, split: 48 }, frame)).toEqual({ L: { x: 24, y: 70 }, R: { x: 72, y: 70 } });
    expect(legPivots({ waist: 70, split: 40 }, frame)).toEqual({ L: { x: 20, y: 70 }, R: { x: 68, y: 70 } });
  });

  it('names the cut frames by the frame they came from, and by the kind in a family', () => {
    expect(rigFrameName('upper', 0)).toBe('rig:upper:0');
    expect(rigFrameName('legL', 3, 'runner')).toBe('runner:rig:legL:3');
  });
});

describe('the swing of the legs', () => {
  const spec = { swing: 14, lift: 3, bob: 3 };
  it('is the zero pose, exactly, when the amount is 0 (the whole picture is shown)', () => {
    for (const phase of [0, 0.3, 0.5, 1.7]) expect(rigPose(spec, phase, 0, newPose())).toEqual({ legL: 0, legR: 0, liftL: 0, liftR: 0, bodyBob: 0 });
  });

  it('swings the two legs in opposite directions by at most the pack\'s angle', () => {
    expect(DEFAULT_SWING).toBe(14);
    expect(DEFAULT_LIFT).toBe(3);
    const wide = rigPose(spec, 0.5, 1);
    expect(wide.legL).toBeCloseTo((14 * Math.PI) / 180, 10);
    expect(wide.legR).toBeCloseTo(-wide.legL, 10);
    const next = rigPose(spec, 1.5, 1);
    expect(next.legL).toBeCloseTo(-wide.legL, 10); // the next step: the other way round
    for (let i = 0; i < 100; i += 1) expect(Math.abs(rigPose(spec, i / 7, 1).legL)).toBeLessThanOrEqual((14 * Math.PI) / 180 + 1e-12);
    expect(rigPose(spec, 1, 1).legL).toBeCloseTo(0, 10); // a foot has come down: the legs stand under the body
  });

  it('lifts one foot at a time, in the half of the step in which that leg goes forward, by at most the lift', () => {
    for (let i = 0; i < 200; i += 1) {
      const pose = rigPose(spec, i / 13, 1);
      expect(Math.min(pose.liftL, pose.liftR)).toBe(0);
      expect(Math.max(pose.liftL, pose.liftR)).toBeLessThanOrEqual(3 + 1e-12);
    }
    expect(rigPose(spec, 0, 1).liftL).toBeCloseTo(3, 10);
    expect(rigPose(spec, 1, 1).liftR).toBeCloseTo(3, 10);
  });

  it('bobs the figure up when the legs stand under it and down when they are spread, and scales everything with the amount', () => {
    expect(rigPose(spec, 0, 1).bodyBob).toBeCloseTo(3, 10);
    expect(rigPose(spec, 0.5, 1).bodyBob).toBeCloseTo(0, 10);
    const half = rigPose(spec, 0.25, 0.5);
    const full = rigPose(spec, 0.25, 1);
    expect(half.legL).toBeCloseTo(full.legL / 2, 10);
    expect(half.bodyBob).toBeCloseTo(full.bodyBob / 2, 10);
  });

  it('takes the numbers of the pack, and the bob of the kind when the pack gives none', () => {
    const g = { waist: 70, split: 48 };
    expect(rigSpec(undefined, g, { bob: 6 })).toEqual({ ...g, swing: 14, lift: 3, bob: 6 });
    expect(rigSpec({ waist: 70, swing: 20, lift: 5, bob: 2 }, g, { bob: 6 })).toEqual({ waist: 70, split: 48, swing: 20, lift: 5, bob: 2 });
  });
});

describe('the legs fade in and out', () => {
  it('rises smoothly when it walks (never a jump), reaches 1, and falls back to exactly 0 when it stops', () => {
    let amount = 0;
    const seen: number[] = [];
    for (let ms = 0; ms < 800; ms += 16) { amount = rigAmount(amount, true, 16, false); seen.push(amount); }
    expect(seen[0]!).toBeGreaterThan(0);
    expect(seen[0]!).toBeLessThan(0.2); // no jump
    for (let i = 1; i < seen.length; i += 1) { expect(seen[i]!).toBeGreaterThanOrEqual(seen[i - 1]!); expect(seen[i]! - seen[i - 1]!).toBeLessThan(0.2); }
    expect(amount).toBe(1);
    for (let ms = 0; ms < 1500 && amount > 0; ms += 16) amount = rigAmount(amount, false, 16, false);
    expect(amount).toBe(0);
    expect(rigShown(0)).toBe(false);
    expect(rigShown(0.02)).toBe(true);
    expect(RIG_EASE_MS).toBe(120);
  });

  it('is off at once for a player who asked for less motion', () => {
    expect(rigAmount(0, true, 16, true)).toBe(0);
    expect(rigAmount(0.6, true, 16, true)).toBeLessThan(0.6); // an amount in progress falls away
  });
});

describe('the walking of a pack', () => {
  const walkOf = (kind: string, id: string, type?: string) => {
    const m = manifestOf(kind, id);
    const entry = type ? m.kinds![type as 'runner']! : m;
    return walkInfo((type ?? 'hero') as 'hero', {
      animations: entry.animations!, rig: entry.rig, body: entry.body, frame: entry.frame!, anchor: entry.anchor, motion: entry.motion,
    });
  };

  it('gives puppet legs to a hero or an enemy that has one picture, and the lighter movement to one that has walking pictures of its own', () => {
    const trooper = walkOf('hero', 'trooper-test');
    expect(trooper.own).toBe(false);
    expect(trooper.geometry).toBeDefined();
    expect(trooper.cuts).toBeDefined();
    expect(trooper.params).toBe(MOTION_BY_KIND.hero);
    const walker = walkOf('hero', 'walker-test');
    expect(walker.own).toBe(true);
    expect(walker.geometry).toBeUndefined(); // no puppet legs on top of the pack's own walk
    expect(walker.params.bob).toBeCloseTo(MOTION_BY_KIND.hero.bob * OWN_FRAMES_SHARE, 10);
    const runner = walkOf('family', 'mutant-test', 'runner');
    expect(runner.own).toBe(true);
    const crusher = walkOf('family', 'mutant-test', 'crusher');
    expect(crusher.own).toBe(false);
    expect(crusher.geometry).toBeDefined();
    const swarmer = walkOf('family', 'mutant-test', 'swarmer');
    expect(swarmer.geometry).toBeUndefined(); // it crawls
    expect(swarmer.params).toBe(MOTION_BY_KIND.swarmer);
  });

  it('lets a pack turn the legs off (rig: false) or place them', () => {
    const base = { animations: { idle: { frames: [0], fps: 1, loop: true }, move: { frames: [0], fps: 1, loop: true } }, body: { height: 112 }, frame, anchor };
    expect(walkInfo('hero', { ...base, rig: false }).geometry).toBeUndefined();
    expect(walkInfo('hero', { ...base, rig: { waist: 66, split: 40 } }).geometry).toEqual({ waist: 66, split: 40 });
    expect(walkInfo('hero', { ...base, rig: { waist: 66, swing: 25 } }).spec!.swing).toBe(25);
    expect(walkInfo('hero', base).moveIndex).toBe(0);
  });

  it('lightens the bob, the squash and the lean of a pack that has walking pictures (not what a hit or an attack does)', () => {
    const full = MOTION_BY_KIND.runner;
    const light = lightParams(full);
    expect(light.bob).toBeCloseTo(full.bob * 0.3, 10);
    expect(light.squash).toBeCloseTo(full.squash * 0.3, 10);
    expect(light.tilt).toBeCloseTo(full.tilt * 0.3, 10);
    expect(light.lunge).toBe(full.lunge);
    expect(light.knock).toBe(full.knock);
    expect(lightParams(full)).toBe(light); // made once
    expect(paramsFor('runner')).toBe(full);
  });

  it('cuts the three frames of a sprite with one picture into the texture, and none for a pack with walking pictures, rig: false or a crawler', () => {
    const cut = (kind: string, id: string) => cutFramesOf(manifestOf(kind, id)).map((frame) => frame.name).filter((name) => /rig|fist/.test(name));
    expect(cut('hero', 'trooper-test')).toEqual(['fist', 'rig:upper:0', 'rig:legL:0', 'rig:legR:0']);
    expect(cut('hero', 'walker-test')).toEqual(['fist']);
    const family = cut('family', 'mutant-test');
    expect(family).toContain('crusher:rig:upper:0');
    expect(family).toContain('gunner:rig:legR:0');
    expect(family.some((name) => name.startsWith('swarmer:rig'))).toBe(false);
    expect(family.some((name) => name.startsWith('runner:rig'))).toBe(false);
    expect(family.some((name) => name.startsWith('brute:rig'))).toBe(false);
  });
});

describe('walking pictures of a pack', () => {
  const move = { frames: [1, 2, 3, 4], fps: 8, loop: true };
  it('change with the distance walked: a cycle of 4 frames is 2 steps long, and a thing that stands still keeps its frame', () => {
    expect(frameByPhase(move, 0)).toBe(1);
    expect(frameByPhase(move, 0.49)).toBe(1);
    expect(frameByPhase(move, 0.5)).toBe(2);
    expect(frameByPhase(move, 1)).toBe(3);
    expect(frameByPhase(move, 1.5)).toBe(4);
    expect(frameByPhase(move, 2)).toBe(1); // the cycle comes round
    expect(frameByPhase(move, 101.2)).toBe(frameByPhase(move, 1.2));
    expect(frameByPhase(move, 3.3)).toBe(frameByPhase(move, 3.3));
  });

  it('go twice as fast when the thing goes twice as fast (the phase is the distance), and are independent of the clock', () => {
    // the phase after 1 s at 60 and at 120 px/s with a stride of 30: 2 and 4 steps
    const at = (speed: number) => (speed * 1) / 30;
    expect(frameByPhase(move, at(60))).toBe(1); // 2 steps: one whole cycle
    expect(frameByPhase(move, at(120))).toBe(1); // 4 steps: two cycles
    expect(frameByPhase(move, at(45))).toBe(4); // 1.5 steps
    expect(frameByPhase({ frames: [7], fps: 8, loop: true }, 5.5)).toBe(7);
  });
});

describe('the lean toward where it goes and the lighter walk', () => {
  const input = (patch: Partial<MotionInput>): MotionInput => ({ ...newInput(), ...patch });
  const run = (patch: Partial<MotionInput>) => ({ ...motionFor(MOTION_BY_KIND.hero, input(patch), newTransform()) });

  it('leans at most 4 degrees toward the way it goes, and not when it stands still or when motion is reduced', () => {
    expect(HEADING_LEAN).toBe(4);
    const right = run({ moving: true, phase: 1, heading: 1 }).rotation;
    const left = run({ moving: true, phase: 1, heading: -1 }).rotation;
    expect(right).toBeCloseTo((4 * Math.PI) / 180, 8); // phase 1: no lean from the step itself
    expect(left).toBeCloseTo(-(4 * Math.PI) / 180, 8);
    expect(run({ moving: true, phase: 1, heading: 0.5 }).rotation).toBeCloseTo((2 * Math.PI) / 180, 8);
    expect(run({ moving: false, heading: 1 }).rotation).toBe(0);
    expect(run({ moving: true, phase: 1, heading: 1, reduced: true }).rotation).toBeCloseTo(0, 10);
  });

  it('keeps only the share of the bob and squash that walkMix leaves (the puppet legs make the rest)', () => {
    const full = run({ moving: true, phase: 0.5, walkMix: 1 });
    const none = run({ moving: true, phase: 0.5, walkMix: 0 });
    const half = run({ moving: true, phase: 0.5, walkMix: 0.5 });
    expect(none.dy).toBe(0);
    expect(none.scaleY).toBe(1);
    expect(none.scaleX).toBe(1);
    expect(half.dy).toBeCloseTo(full.dy / 2, 8);
    expect(full.dy).toBeLessThan(0);
    // the lean from step to step stays whatever walkMix is
    expect(run({ moving: true, phase: 0.5, walkMix: 0 }).rotation).toBeCloseTo(run({ moving: true, phase: 0.5, walkMix: 1 }).rotation, 10);
  });

  it('shakes a swarmer sideways and squashes it more than before (it has no legs to swing)', () => {
    expect(MOTION_BY_KIND.swarmer.sway).toBeGreaterThan(0);
    expect(MOTION_BY_KIND.swarmer.jitter).toBeGreaterThan(MOTION_BY_KIND.runner.jitter);
    expect(MOTION_BY_KIND.swarmer.squash).toBeGreaterThan(MOTION_BY_KIND.runner.squash - 0.01);
  });
});
