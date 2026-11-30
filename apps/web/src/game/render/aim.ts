// Aiming and bullets seen from the side (Stage 5E). The simulation lives on the GROUND: a hit circle is under the feet, a bullet flies at
// ground level. A sprite seen from the side stands UP from its circle, so the player points at the body (20 to 150 px higher). This file turns
// "where the pointer is" into "where the ground is meant": the pointer is lifted back down by the height of the gun, and a pointer that is
// over the body of an enemy locks onto that enemy's hit circle. Pure: no Phaser, no clock. The simulation is not changed at all: it is only
// handed another aim point.
import { ENEMY_TYPES, type EnemyType } from '@game-creator/contracts';
import { VISUAL_HEIGHT } from './side';

export interface AimEnemy { id: number; type: EnemyType; x: number; y: number }
export interface AimResult {
  /** The ground point to aim at. */
  x: number; y: number;
  /** The enemy the pointer is locked onto, if any. */
  target: AimEnemy | undefined;
}
export interface AimInput {
  pointer: { x: number; y: number };
  player: { x: number; y: number };
  enemies: readonly AimEnemy[];
  /** How high the gun is above the ground, game px. */
  gunLift: number;
  visualHeights?: Readonly<Record<string, number>>;
}

/** Half the width of the box an enemy is seen in: wider than its hit circle, and in proportion to its height. */
export const visibleHalfWidth = (type: EnemyType, height: number): number => Math.max(ENEMY_TYPES[type].radius + 6, 0.32 * height);

/** The box an enemy is seen in: from its visual height above its feet to the bottom of its hit circle. */
export function visibleBox(enemy: AimEnemy, heights: Readonly<Record<string, number>> = VISUAL_HEIGHT): { left: number; right: number; top: number; bottom: number } {
  const height = heights[enemy.type] ?? 0;
  const half = visibleHalfWidth(enemy.type, height);
  return { left: enemy.x - half, right: enemy.x + half, top: enemy.y - height, bottom: enemy.y + ENEMY_TYPES[enemy.type].radius };
}

/** The enemy whose box holds the pointer; with several (they overlap), the one whose feet are nearest to the pointer in y (the one in front
 * hides the one behind; at an equal distance the lower one). */
export function enemyUnderPointer(pointer: { x: number; y: number }, enemies: readonly AimEnemy[], heights: Readonly<Record<string, number>> = VISUAL_HEIGHT): AimEnemy | undefined {
  let best: AimEnemy | undefined;
  let bestGap = Infinity;
  for (const enemy of enemies) {
    const box = visibleBox(enemy, heights);
    if (pointer.x < box.left || pointer.x > box.right || pointer.y < box.top || pointer.y > box.bottom) continue;
    const gap = Math.abs(enemy.y - pointer.y);
    if (gap < bestGap || (gap === bestGap && best !== undefined && enemy.y > best.y)) { best = enemy; bestGap = gap; }
  }
  return best;
}

/** Where to aim on the ground: at the centre of the hit circle of the enemy the pointer is over, else at the pointer pushed down by the gun's height. */
export function aimTarget(input: AimInput): AimResult {
  const target = enemyUnderPointer(input.pointer, input.enemies, input.visualHeights ?? VISUAL_HEIGHT);
  if (target) return { x: target.x, y: target.y, target };
  return { x: input.pointer.x, y: input.pointer.y + input.gunLift, target: undefined };
}

/** The height at which an enemy's bullet or a hit on it is drawn: 40% of its visual height. */
export const bodyLift = (type: EnemyType, heights: Readonly<Record<string, number>> = VISUAL_HEIGHT): number => 0.4 * (heights[type] ?? 0);
/** The height of an enemy bullet whose shooter is not known. */
export const UNKNOWN_SHOT_LIFT = 22;
