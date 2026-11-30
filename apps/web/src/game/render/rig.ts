// The "puppet legs" (Stage 5E) of a sprite that has ONE picture: it is cut at the waist into an upper body and two legs, and the legs
// swing when the thing walks. The pure part: where the cuts are, how the pose follows the walking phase, how the effect fades in and out.
// No Phaser here.
import type { EnemyType, Rig } from '@game-creator/contracts';
import { clamp01 } from './interpolate';
import type { MotionParams } from './motion';

export type RigKey = 'hero' | EnemyType;
export interface Rect { x: number; y: number; w: number; h: number }
/** Where the cuts are, px of the frame. */
export interface RigGeometry { waist: number; split: number }
export interface RigSpec extends RigGeometry {
  /** Degrees each leg swings at most. */
  swing: number;
  /** How high a foot is lifted, game px. */
  lift: number;
  /** How much the whole figure bobs, game px. */
  bob: number;
}

/** The upper body and the legs overlap by this many px of the frame, so that no gap or cut line shows. */
export const RIG_OVERLAP = 3;
/** Where the waist is when the pack does not say: this share of the visible height, counted from the top of the head. */
export const DEFAULT_WAIST = 0.55;
export const DEFAULT_SWING = 14;
export const DEFAULT_LIFT = 3;

/** A swarmer crawls (it has no legs to swing): it is never given a rig unless its pack asks for one. */
export const defaultRigApplies = (key: RigKey): boolean => key !== 'swarmer';

/** The cuts of a sprite: from its pack's `rig`, or (no `rig`) the default ones; undefined when there is no rig (`"rig": false`, a crawler, or no
 * body height to work from). */
export function rigGeometry(
  rig: Rig | undefined, key: RigKey, frame: { w: number; h: number }, anchor: { x: number; y: number }, bodyHeight: number | undefined,
): RigGeometry | undefined {
  if (rig === false) return undefined;
  if (rig) return { waist: rig.waist, split: rig.split ?? Math.round(frame.w / 2) };
  if (!defaultRigApplies(key) || bodyHeight === undefined || bodyHeight <= 0) return undefined;
  const top = anchor.y * frame.h - bodyHeight;
  return { waist: Math.round(top + DEFAULT_WAIST * bodyHeight), split: Math.round(frame.w / 2) };
}

/** The numbers of the swing (the pack's, or the defaults; the bob defaults to the kind's walking bob). */
export function rigSpec(rig: Rig | undefined, geometry: RigGeometry, params: Pick<MotionParams, 'bob'>): RigSpec {
  const own = rig === undefined || rig === false ? undefined : rig;
  return { ...geometry, swing: own?.swing ?? DEFAULT_SWING, lift: own?.lift ?? DEFAULT_LIFT, bob: own?.bob ?? params.bob };
}

/** The three pieces of a frame, as rectangles of the frame (the upper body down to just under the waist, the legs from just over it). */
export function rigCuts(g: RigGeometry, frame: { w: number; h: number }): { upper: Rect; legL: Rect; legR: Rect } {
  const waist = Math.min(Math.max(g.waist, 1), frame.h - 1);
  const split = Math.min(Math.max(g.split, 1), frame.w - 1);
  const legTop = Math.max(0, waist - RIG_OVERLAP);
  return {
    upper: { x: 0, y: 0, w: frame.w, h: Math.min(frame.h, waist + RIG_OVERLAP) },
    legL: { x: 0, y: legTop, w: split, h: frame.h - legTop },
    legR: { x: split, y: legTop, w: frame.w - split, h: frame.h - legTop },
  };
}

/** The point of the frame a leg turns about: the middle of the width of the leg, at the waist. */
export function legPivots(g: RigGeometry, frame: { w: number; h: number }): { L: { x: number; y: number }; R: { x: number; y: number } } {
  const split = Math.min(Math.max(g.split, 1), frame.w - 1);
  return { L: { x: split / 2, y: g.waist }, R: { x: split + (frame.w - split) / 2, y: g.waist } };
}

/** How strongly the rig shows (0 = the whole picture in one piece, 1 = the full swing): it eases in and out over about 120 ms, never jumps, and is
 * off for a player who asked for less motion. Below 0.01 it is exactly 0. */
export const RIG_EASE_MS = 120;
export function rigAmount(current: number, walking: boolean, dtMs: number, reduced: boolean): number {
  const target = walking && !reduced ? 1 : 0;
  const k = clamp01(dtMs / RIG_EASE_MS);
  const next = current + (target - current) * k;
  if (target === 0 && next < 0.01) return 0;
  return next > 0.999 && target === 1 ? 1 : next;
}
/** Whether the rig is shown at all (else one whole picture is drawn, as for any sprite). */
export const rigShown = (amount: number): boolean => amount > 0;

export interface RigPose {
  /** The turn of each leg, radians (opposite to each other). */
  legL: number; legR: number;
  /** How high each foot is lifted, game px. */
  liftL: number; liftR: number;
  /** How high the whole figure is, game px (the highest when the legs stand under the body, the lowest when they are spread). */
  bodyBob: number;
}
export const newPose = (): RigPose => ({ legL: 0, legR: 0, liftL: 0, liftR: 0, bodyBob: 0 });

/** The pose at walking phase `phase` (steps; a whole number is a foot coming down). `amount` 0 gives the zero pose. */
export function rigPose(spec: Pick<RigSpec, 'swing' | 'lift' | 'bob'>, phase: number, amount: number, out: RigPose = newPose()): RigPose {
  const sin = Math.sin(Math.PI * phase);
  const cos = Math.cos(Math.PI * phase);
  const swing = (spec.swing * Math.PI) / 180;
  out.legL = amount === 0 ? 0 : swing * sin * amount;
  out.legR = out.legL === 0 ? 0 : -out.legL;
  out.liftL = spec.lift * Math.max(0, cos) * amount;
  out.liftR = spec.lift * Math.max(0, -cos) * amount;
  out.bodyBob = spec.bob * Math.abs(cos) * amount;
  return out;
}

/** The name of a cut frame of a picture (made by registerPack): `rig:upper:0`, or `runner:rig:legL:0` for a kind of a family. */
export const rigFrameName = (part: 'upper' | 'legL' | 'legR', index: number, type?: string): string => `${type ? `${type}:` : ''}rig:${part}:${index}`;
