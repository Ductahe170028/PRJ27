// The frames cut out of a pack's sheet (by name and rectangle), worked out from its manifest alone: the frames of every animation, the fist of a
// hero, the three cuts of a sprite that gets puppet legs, the props of a scenery seen from the side. The world registers them as Phaser frames;
// they are listed here, pure, so that they can be tested without a browser.
import type { EnemyType } from '@game-creator/contracts';
import { bodyHeightOf, frameRect, type AnimationSpec, type FamilyKind, type Manifest, type Rect } from '../art/manifest';
import { hasOwnFrames } from './anim';
import { rigCuts, rigFrameName, rigGeometry, type RigKey } from './rig';
import { DEFAULT_FOOT } from './side';

/** The name of frame `index` (of a kind of a family, when there is one). */
export const frameName = (index: number, type?: EnemyType): string => (type ? `${type}:${index}` : String(index));

export interface NamedFrame { name: string; rect: Rect }

/** The three cut frames of a sprite with one picture (upper body, left leg, right leg): none when its pack has walking pictures of its own, says
 * `rig: false`, or it is a crawler. `where` is the frame's place in the sheet. */
function rigFrames(
  key: RigKey, type: string | undefined, rig: Manifest['rig'], frame: { w: number; h: number }, where: Rect, anchor: { x: number; y: number } | undefined,
  body: Manifest['body'] | FamilyKind['body'] | undefined, animations: Record<string, AnimationSpec>,
): NamedFrame[] {
  if (hasOwnFrames(animations.move, [animations.idle])) return [];
  const geometry = rigGeometry(rig, key, frame, anchor ?? DEFAULT_FOOT, bodyHeightOf(body));
  if (!geometry) return [];
  const index = animations.move?.frames[0] ?? animations.idle?.frames[0] ?? 0;
  const cuts = rigCuts(geometry, frame);
  return (['upper', 'legL', 'legR'] as const).map((part) => ({ name: rigFrameName(part, index, type), rect: { x: where.x + cuts[part].x, y: where.y + cuts[part].y, w: cuts[part].w, h: cuts[part].h } }));
}

/** Every frame to cut out of the sheet of a pack. */
export function cutFramesOf(m: Manifest): NamedFrame[] {
  const out: NamedFrame[] = [];
  if (m.frame && m.columns && m.animations) {
    const indexes = new Set<number>(Object.values(m.animations).flatMap((animation) => animation.frames));
    for (const index of indexes) out.push({ name: frameName(index), rect: frameRect(m.frame, m.columns, index) });
  }
  for (const [type, entry] of Object.entries(m.kinds ?? {})) {
    const indexes = new Set<number>(Object.values(entry.animations).flatMap((animation) => animation.frames));
    for (const index of indexes) out.push({ name: frameName(index, type as EnemyType), rect: frameRect(entry.frame, entry.columns, index, entry.offset) });
  }
  if (m.view === 'side') {
    // a hero seen from the side: the fist (a rectangle of the sheet) is a frame of its own, and a sprite with one picture is also cut in three
    if (m.kind === 'hero') {
      if (m.fist) out.push({ name: 'fist', rect: m.fist });
      if (m.frame && m.columns && m.animations) {
        const first = m.animations.move?.frames[0] ?? m.animations.idle?.frames[0] ?? 0;
        out.push(...rigFrames('hero', undefined, m.rig, m.frame, frameRect(m.frame, m.columns, first), m.anchor, m.body, m.animations));
      }
    }
    for (const [type, entry] of Object.entries(m.kinds ?? {})) {
      const first = entry.animations.move?.frames[0] ?? entry.animations.idle?.frames[0] ?? 0;
      out.push(...rigFrames(type as RigKey, type, entry.rig, entry.frame, frameRect(entry.frame, entry.columns, first, entry.offset), entry.anchor, entry.body, entry.animations));
    }
    // a scenery seen from the side keeps its props as sprites: one frame per prop (named prop:<index>)
    if (m.kind === 'biome') (m.props ?? []).forEach((prop, index) => out.push({ name: `prop:${index}`, rect: { x: prop.x, y: prop.y, w: prop.w, h: prop.h } }));
  }
  return out;
}
