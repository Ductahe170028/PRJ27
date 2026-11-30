// How a sprite seen from the side walks (Stage 5E), worked out once per hero and per kind of enemy from its manifest: whether its pack has walking
// pictures of its own (then they make the walk and the game's own bobbing is lighter), or has one picture only (then it gets puppet legs, unless
// its pack says `"rig": false` or it is a crawler). Pure: no Phaser.
import type { Rig } from '@game-creator/contracts';
import { hasOwnFrames } from './anim';
import { lightParams, paramsFor, type MotionParams } from './motion';
import { rigCuts, rigGeometry, rigSpec, type Rect, type RigGeometry, type RigKey, type RigSpec } from './rig';
import { DEFAULT_FOOT } from './side';
import type { AnimationSpec, FamilyKind, Manifest } from '../art/manifest';

export interface WalkEntry {
  animations: Record<string, AnimationSpec>;
  rig?: Rig | undefined;
  body?: Manifest['body'] | FamilyKind['body'] | undefined;
  frame: { w: number; h: number };
  anchor?: { x: number; y: number } | undefined;
  motion?: Parameters<typeof paramsFor>[1];
}
export interface WalkInfo {
  /** The pack has pictures of its own for walking (several frames, or a frame that standing still does not show). */
  own: boolean;
  /** The frame (index) shown while it walks with puppet legs, and the one cut in three. */
  moveIndex: number;
  frame: { w: number; h: number };
  /** The puppet legs: where the cuts are and how they swing; undefined = no puppet legs for this one. */
  geometry: RigGeometry | undefined;
  spec: RigSpec | undefined;
  cuts: { upper: Rect; legL: Rect; legR: Rect } | undefined;
  /** The movement to use: the table's, or (own walking pictures) the lighter one. */
  params: MotionParams;
}

export function walkInfo(key: RigKey, entry: WalkEntry): WalkInfo {
  const { animations } = entry;
  const own = hasOwnFrames(animations.move, [animations.idle]);
  const full = paramsFor(key, entry.motion);
  const body = entry.body && 'height' in entry.body ? entry.body.height : undefined;
  const geometry = own ? undefined : rigGeometry(entry.rig, key, entry.frame, entry.anchor ?? DEFAULT_FOOT, body);
  return {
    own, frame: entry.frame, moveIndex: animations.move?.frames[0] ?? animations.idle?.frames[0] ?? 0, geometry,
    spec: geometry ? rigSpec(entry.rig, geometry, full) : undefined,
    cuts: geometry ? rigCuts(geometry, entry.frame) : undefined,
    params: own ? lightParams(full) : full,
  };
}
