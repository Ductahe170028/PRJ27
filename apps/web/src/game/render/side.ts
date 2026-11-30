// The pure part of the "side" way of drawing (Stage 5C): pictures that stand upright (seen from the front and a little above, like
// Enter the Gungeon) and are only flipped left or right, never rotated. How big to draw a sprite, which way it looks, where the gun
// sits in the hand, what is drawn in front of what. No Phaser and no clock here, so all of it is tested without a browser.
import type { EnemyType } from '@game-creator/contracts';

/** How tall a sprite looks on the screen, in game px, for the hero and for each kind of enemy. THE one table to edit when a kind looks too
 * big or too small: the scale of a side sprite is `VISUAL_HEIGHT[kind] / body.height` of its manifest. (The hit circle of the game sits
 * under the sprite's feet and is not changed by any of this.) */
export const VISUAL_HEIGHT = { hero: 72, runner: 56, swarmer: 38, spitter: 62, brute: 92, gunner: 130, crusher: 150 } as const satisfies Record<'hero' | EnemyType, number>;
export type SideKey = keyof typeof VISUAL_HEIGHT;

/** Where the feet are in a frame when the manifest does not say: the middle, near the bottom. This point is put on the thing's hit circle. */
export const DEFAULT_FOOT = { x: 0.5, y: 0.92 } as const;

/** The scale that makes a sprite whose visible height is `bodyHeight` px of its frame look `VISUAL_HEIGHT[key]` px tall. */
export function sideScale(bodyHeight: number | undefined, key: SideKey): number {
  return bodyHeight !== undefined && bodyHeight > 0 ? VISUAL_HEIGHT[key] / bodyHeight : 1;
}

// --- Which way it looks -----------------------------------------------------------------------------------------------------------
export type Dir = 1 | -1;
/** The direction a picture looks in its file. */
export const naturalDir = (facing: 'right' | 'left' | undefined): Dir => (facing === 'left' ? -1 : 1);
/** Whether the picture must be mirrored to look toward `dir` (+1 right, -1 left). */
export const needsFlip = (facing: 'right' | 'left' | undefined, dir: Dir): boolean => naturalDir(facing) !== dir;

export interface Facing { dir: Dir; since: number }
export const makeFacing = (dir: Dir = 1, now = 0): Facing => ({ dir, since: now });

/** Turns `facing` toward the way `wantDx` (a horizontal speed, or a distance to a target) points, with a little hysteresis so that a sprite
 * does not flicker when the thing hovers around zero: it only turns when |wantDx| is above `deadzone` AND the last turn is at least
 * `holdMs` ago. Works on `facing` in place (no allocation per frame); returns whether it turned. */
export function turnFacing(facing: Facing, wantDx: number, now: number, deadzone: number, holdMs: number): boolean {
  if (Math.abs(wantDx) <= deadzone) return false;
  const want: Dir = wantDx > 0 ? 1 : -1;
  if (want === facing.dir || now - facing.since < holdMs) return false;
  facing.dir = want;
  facing.since = now;
  return true;
}

// --- The gun in the hand -----------------------------------------------------------------------------------------------------------
/** A sprite as it is drawn: where its origin (the foot) is on the screen, its signed scales (a negative x scale is a mirror) and its turn. */
export interface Placed { x: number; y: number; scaleX: number; scaleY: number; rotation: number }

/** Where a point of a frame (px of the frame) ends up on the screen when the frame is drawn as `placed`. `out` is filled and returned. */
export function framePoint(placed: Placed, frame: { w: number; h: number }, anchor: { x: number; y: number }, point: { x: number; y: number }, out: { x: number; y: number }): { x: number; y: number } {
  const lx = (point.x - anchor.x * frame.w) * placed.scaleX;
  const ly = (point.y - anchor.y * frame.h) * placed.scaleY;
  const cos = Math.cos(placed.rotation);
  const sin = Math.sin(placed.rotation);
  out.x = placed.x + lx * cos - ly * sin;
  out.y = placed.y + lx * sin + ly * cos;
  return out;
}

/** The hand of a hero seen from the side: the manifest's `hand`, or a guess (a bit in front of the body, at chest height). */
export function handOf(manifest: { hand?: { x: number; y: number } | undefined; frame?: { w: number; h: number } | undefined; anchor?: { x: number; y: number } | undefined; body?: unknown }): { x: number; y: number } {
  if (manifest.hand) return manifest.hand;
  const frame = manifest.frame ?? { w: 96, h: 128 };
  const anchor = manifest.anchor ?? DEFAULT_FOOT;
  const body = manifest.body as { height?: number } | undefined;
  return { x: frame.w * (anchor.x + 0.18), y: frame.h * anchor.y - (body?.height ?? frame.h * 0.8) * 0.42 };
}

/** A gun aimed to the left (cos < 0) is flipped upside down, so that it is never drawn with its top underneath. */
export const gunFlipsY = (aim: number): boolean => Math.cos(aim) < 0;

/** The gun's grip as an origin (0..1) of its frame: the manifest's `grip` when it has one, else its `anchor`, else a default. */
export function gripOrigin(manifest: { grip?: { x: number; y: number } | undefined; anchor?: { x: number; y: number } | undefined; frame?: { w: number; h: number } | undefined }, fallback = { x: 0.3, y: 0.5 }): { x: number; y: number } {
  if (manifest.grip && manifest.frame) return { x: manifest.grip.x / manifest.frame.w, y: manifest.grip.y / manifest.frame.h };
  return manifest.anchor ?? fallback;
}

/** A gun is drawn BEHIND the hero when he aims away from the screen (up), else in front. */
export const gunBehind = (aim: number): boolean => Math.sin(aim) < -0.5;

// --- What is drawn in front of what ------------------------------------------------------------------------------------------------
/** Everything standing upright (hero, enemies, base, tall props, pickups) lies in this band of depths, ordered by the y of its FOOT: the
 * lower on the screen, the nearer, the later it is drawn. The ground and the shadows are below the band; bullets, effects and the bars
 * are above it. A tie-breaker `bias` (in 1e-5 steps) puts a gun or a flash just above or below its owner. */
export const SORT_BASE = 4;
export const SORT_STEP = 1 / 1000;
export const sortDepth = (footY: number, bias = 0): number => SORT_BASE + footY * SORT_STEP + bias * 1e-5;
/** The depth of the shadows: over the ground, under everything that stands. */
export const SHADOW_DEPTH = 1;

/** The size of the soft shadow under a thing: wide and flat, by its hit circle. */
export function shadowSize(radius: number): { w: number; h: number } {
  return { w: radius * 2.6, h: radius * 1.05 };
}
