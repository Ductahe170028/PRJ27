// Movement made by the game for sprites that have only ONE picture (Stage 5C): bobbing and leaning when walking, breathing when standing,
// a lunge when attacking, a kick when shooting, a flash and a push when hit, a fall when dying, and a boss's warning and rush. All of
// it is pure functions of REAL time and of what the thing is doing (never of the simulation's tick), so it is tested without a browser.
// Also: whether the player asked their system for less motion (the game then tones all of this down).
import type { EnemyType, MotionOverride } from '@game-creator/contracts';
import { MOVING_SPEED } from './anim';
import { clamp01 } from './interpolate';

export function prefersReducedMotion(): boolean {
  try {
    return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

export type MotionKey = 'hero' | EnemyType;

/** How one kind of thing moves. Lengths are in game px, angles in degrees, times in ms. */
export interface MotionParams {
  /** How high it bobs while walking. */
  bob: number;
  /** How much it squashes on the ground and stretches in the air (0.1 = 10%). */
  squash: number;
  /** How far the body leans from step to step. */
  tilt: number;
  /** How far it walks per step: the walking phase advances by the distance walked over this. */
  stride: number;
  /** Fast side-to-side shiver while walking (a swarmer). */
  jitter: number;
  /** Slow side-to-side sway while walking (a spitter). */
  sway: number;
  /** How far it lunges at what it attacks, and how long one lunge takes. */
  lunge: number;
  lungeMs: number;
  /** How far the body is pushed back when it shoots, and when it is hit. */
  kick: number;
  knock: number;
  /** How long the fall of its death takes, and how visible the body stays at the end (0 = it fades away). */
  dieMs: number;
  dieKeep: number;
  /** Each step shakes the screen a very little (a heavy thing). */
  stomp: boolean;
}

/** THE table to edit when a kind moves too much or too little. */
export const MOTION_BY_KIND: Record<MotionKey, MotionParams> = {
  hero:    { bob: 3,   squash: 0.06, tilt: 3,   stride: 30, jitter: 0, sway: 0, lunge: 0, lungeMs: 420, kick: 2, knock: 3, dieMs: 450,  dieKeep: 0.35, stomp: false },
  // runs: a high, fast bounce and a lot of lean
  runner:  { bob: 6,   squash: 0.12, tilt: 10,  stride: 22, jitter: 0, sway: 0, lunge: 5, lungeMs: 380, kick: 0, knock: 3, dieMs: 450,  dieKeep: 0, stomp: false },
  // heavy: a slow, low bob and almost no lean
  brute:   { bob: 3.5, squash: 0.08, tilt: 2.5, stride: 46, jitter: 0, sway: 0, lunge: 6, lungeMs: 480, kick: 0, knock: 2, dieMs: 450,  dieKeep: 0, stomp: false },
  // small: a quick low shiver
  swarmer: { bob: 2,   squash: 0.16, tilt: 8,   stride: 12, jitter: 1.4, sway: 1.5, lunge: 4, lungeMs: 320, kick: 0, knock: 3, dieMs: 450,  dieKeep: 0, stomp: false },
  // sways from side to side as it shuffles, spits with a kick
  spitter: { bob: 3,   squash: 0.08, tilt: 8,   stride: 28, jitter: 0, sway: 2, lunge: 4, lungeMs: 420, kick: 3, knock: 3, dieMs: 450,  dieKeep: 0, stomp: false },
  crusher: { bob: 2.5, squash: 0.05, tilt: 1.5, stride: 80, jitter: 0, sway: 0, lunge: 10, lungeMs: 560, kick: 0, knock: 1.5, dieMs: 1000, dieKeep: 0, stomp: true },
  gunner:  { bob: 2,   squash: 0.05, tilt: 1.5, stride: 70, jitter: 0, sway: 0, lunge: 8, lungeMs: 520, kick: 4, knock: 1.5, dieMs: 1000, dieKeep: 0, stomp: true },
};

/** The parameters of a kind, changed by a pack's own `motion` (a ready-made one to start from, then the numbers it gives). */
export function paramsFor(key: MotionKey, override?: MotionOverride): MotionParams {
  const base = MOTION_BY_KIND[override?.name ?? key];
  if (!override) return base;
  return {
    ...base,
    ...(override.bob !== undefined ? { bob: override.bob } : {}),
    ...(override.tilt !== undefined ? { tilt: override.tilt } : {}),
    ...(override.rate !== undefined ? { stride: base.stride / override.rate } : {}),
  };
}

/** What to draw: the sprite is moved by (dx, dy) px, its scale is multiplied by (scaleX, scaleY), turned by `rotation` (radians) about its feet,
 * made `alpha` opaque, and covered by a white flash of strength `flash` (0..1). */
export interface MotionTransform { dx: number; dy: number; scaleX: number; scaleY: number; rotation: number; alpha: number; flash: number }
export const newTransform = (): MotionTransform => ({ dx: 0, dy: 0, scaleX: 1, scaleY: 1, rotation: 0, alpha: 1, flash: 0 });

/** Everything the movement depends on. Times are real ms; `sinceX` is how long ago X began (a big number when it never did). */
export interface MotionInput {
  now: number;
  /** Where the walk is, in steps (see stepPhase). */
  phase: number;
  moving: boolean;
  attacking: boolean;
  /** How long the attack has gone on without a break (the lunge repeats while it lasts). */
  attackMs: number;
  /** The unit vector toward what it attacks. */
  aimX: number; aimY: number;
  sinceShot: number;
  /** The unit vector of the shot. */
  shotX: number; shotY: number;
  sinceHit: number;
  /** The horizontal way a hit pushes: -1 or +1 (away from where the thing looks). */
  back: number;
  dying: boolean;
  sinceDeath: number;
  /** Which way it looked when it died, for falling backward. */
  dir: number;
  /** A boss about to rush (it warns), or rushing along (chargeX, chargeY). */
  telegraph: boolean;
  charging: boolean;
  chargeX: number; chargeY: number;
  reduced: boolean;
  /** A number special to this thing, so that two of them do not breathe in step. */
  seed: number;
  /** How much of the walking bob and squash is left to this movement (1 = all of it; less when the puppet legs, or the pack's own walking
   * pictures, already make the walk). */
  walkMix: number;
  /** The horizontal way it is going, -1 to 1 (its speed over its nominal speed): the body leans a little that way. */
  heading: number;
}
export const newInput = (): MotionInput => ({
  now: 0, phase: 0, moving: false, attacking: false, attackMs: 0, aimX: 1, aimY: 0, sinceShot: 1e9, shotX: 1, shotY: 0, sinceHit: 1e9, back: -1,
  dying: false, sinceDeath: 0, dir: 1, telegraph: false, charging: false, chargeX: 0, chargeY: 0, reduced: false, seed: 0, walkMix: 1, heading: 0,
});

/** The lean of the body toward where it goes, at most this many degrees. */
export const HEADING_LEAN = 4;
/** A pack with pictures of its own for walking needs less of the game's own bobbing: the bob, squash and lean are this share of the table. */
export const OWN_FRAMES_SHARE = 0.3;
const lightCache = new WeakMap<MotionParams, MotionParams>();
/** The movement of a thing whose pack has walking pictures of its own (they make the walk; this only adds a little). */
export function lightParams(params: MotionParams): MotionParams {
  let light = lightCache.get(params);
  if (!light) { light = { ...params, bob: params.bob * OWN_FRAMES_SHARE, squash: params.squash * OWN_FRAMES_SHARE, tilt: params.tilt * OWN_FRAMES_SHARE }; lightCache.set(params, light); }
  return light;
}

// --- the pieces ----------------------------------------------------------------------------------------------------------------------
const RAD = Math.PI / 180;
/** The walking phase after `dtMs` more of walking at `speed` px/s: it grows with the DISTANCE walked (so the feet keep up with the speed), and
 * a thing that stands still does not move it. It wraps, so it never grows without end. */
export const STEP_WRAP = 1000;
export function stepPhase(phase: number, speed: number, dtMs: number, stride: number): number {
  if (speed < MOVING_SPEED || stride <= 0 || dtMs <= 0) return phase;
  return (phase + (speed * dtMs) / 1000 / stride) % STEP_WRAP;
}
/** A step is done (a foot comes down) when the phase passes a whole number. */
export const stepDone = (before: number, after: number): boolean => Math.floor(before) !== Math.floor(after);

/** 0 on the ground and 1 at the top of the bounce: |sin| of the phase, so one bounce per step. */
export const bounceOf = (phase: number): number => Math.abs(Math.sin(Math.PI * phase));

export const BREATH_HZ = 1.2;
export const BREATH = 0.02;
/** The vertical scale of a thing that stands still and breathes: 1 +- 2% at 1.2 Hz. */
export const breathScale = (now: number, seed = 0, amount = 1): number => 1 + BREATH * amount * Math.sin(2 * Math.PI * BREATH_HZ * (now / 1000) + seed);

/** How far a lunge or a kick has gone: 0 -> 1 -> 0 over `ms` (a half sine), 0 outside. */
export const lungeOf = (sinceMs: number, ms: number): number => (sinceMs < 0 || sinceMs >= ms ? 0 : Math.sin(Math.PI * (sinceMs / ms)));
/** The kick of a shot: full at the start, gone after `ms`. */
export const kickOf = (sinceMs: number, ms = 90): number => clamp01(1 - sinceMs / ms);

export const FLASH_MS = 80;
export const KNOCK_MS = 160;
/** The strength of the white flash `sinceHit` ms after a hit. */
export const flashOf = (sinceHit: number): number => (sinceHit >= 0 && sinceHit < FLASH_MS ? 1 - sinceHit / FLASH_MS : 0);

const easeOut = (t: number) => 1 - (1 - t) ** 3;
const smooth = (t: number) => t * t * (3 - 2 * t);
/** How long a death takes (ms) for a kind: its own fall, or a short fade for someone who asked for less motion. */
export const dieDuration = (params: MotionParams, reduced: boolean): number => (reduced ? 300 : params.dieMs);
/** Whether a death is over (the body is gone, or at rest for the hero). */
export const dieFinished = (params: MotionParams, sinceDeath: number, reduced: boolean): boolean => sinceDeath >= dieDuration(params, reduced);

/** The telegraph of a boss: swelling and shivering fast. */
const TELEGRAPH_HZ = 9;
const SHIVER_HZ = 28;

/** The whole movement of one thing at one moment, into `out`. */
export function motionFor(params: MotionParams, input: MotionInput, out: MotionTransform): MotionTransform {
  out.dx = 0; out.dy = 0; out.scaleX = 1; out.scaleY = 1; out.rotation = 0; out.alpha = 1; out.flash = 0;
  const reduced = input.reduced;
  const seconds = input.now / 1000;

  if (input.dying) {
    // falls backward about its feet in the first half, sinks a little, and fades out in the second half (the hero stays, a little faded)
    const duration = dieDuration(params, reduced);
    const t = clamp01(input.sinceDeath / duration);
    if (!reduced) {
      out.rotation = -input.dir * 85 * RAD * easeOut(clamp01(t / 0.5));
      out.dy = 8 * smooth(t);
      out.scaleY = 1 - 0.12 * t;
    }
    out.alpha = 1 - (1 - params.dieKeep) * smooth(clamp01((t - (reduced ? 0 : 0.5)) / (reduced ? 1 : 0.5)));
    return out;
  }

  if (input.moving) {
    const lift = bounceOf(input.phase);
    const squash = params.squash * (reduced ? 0.3 : 1);
    const mix = input.walkMix;
    out.dy -= lift * params.bob * (reduced ? 0.4 : 1) * mix;
    out.scaleY *= 1 + mix * (-squash + 1.6 * squash * lift);
    out.scaleX *= 1 + mix * (0.5 * squash - 0.8 * squash * lift);
    out.rotation += params.tilt * RAD * Math.sin(Math.PI * input.phase) * (reduced ? 0.3 : 1);
    // and a lean toward where it goes (not only from step to step)
    if (!reduced) out.rotation += input.heading * HEADING_LEAN * RAD;
    if (!reduced) {
      if (params.jitter > 0) out.dx += params.jitter * Math.sin(2 * Math.PI * 14 * seconds + input.seed);
      if (params.sway > 0) out.dx += params.sway * Math.sin(Math.PI * input.phase);
    }
  } else {
    out.scaleY *= breathScale(input.now, input.seed, reduced ? 0.5 : 1);
  }

  if (input.attacking && params.lunge > 0) {
    const lunge = lungeOf(input.attackMs % params.lungeMs, params.lungeMs) * (reduced ? 0.5 : 1);
    out.dx += input.aimX * params.lunge * lunge;
    out.dy += input.aimY * params.lunge * lunge;
    out.scaleX *= 1 + 0.1 * lunge;
    out.scaleY *= 1 - 0.06 * lunge;
  }

  if (params.kick > 0 && !reduced) {
    const kick = kickOf(input.sinceShot) * params.kick;
    out.dx -= input.shotX * kick;
    out.dy -= input.shotY * kick;
  }

  if (!reduced) {
    out.flash = flashOf(input.sinceHit);
    if (input.sinceHit >= 0 && input.sinceHit < KNOCK_MS) out.dx += input.back * params.knock * Math.sin(Math.PI * (input.sinceHit / KNOCK_MS));
  }

  if (input.telegraph) {
    const swell = 1 + (reduced ? 0.03 : 0.07) * Math.sin(2 * Math.PI * TELEGRAPH_HZ * seconds);
    out.scaleX *= swell;
    out.scaleY *= swell;
    if (!reduced) out.dx += 2.2 * Math.sin(2 * Math.PI * SHIVER_HZ * seconds);
  }

  if (input.charging) {
    // stretched along the rush, and leaning into it
    const ax = Math.abs(input.chargeX);
    const ay = Math.abs(input.chargeY);
    const stretch = reduced ? 0.5 : 1;
    out.scaleX *= 1 + stretch * (0.24 * ax - 0.1 * ay);
    out.scaleY *= 1 + stretch * (0.2 * ay - 0.1 * ax);
    out.rotation += 0.12 * input.chargeX * stretch;
  }
  return out;
}

/** Whether a kind shakes the screen at each step (a heavy one), and how long to wait between two shakes (ms). */
export const STOMP_SHAKE = { ms: 60, intensity: 0.0007, every: 220 } as const;
