import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ENEMY_TYPES, ENEMY_TYPE_NAMES, SHOOTER_LEVELS, ShooterLevelSchema, createSim, step, type EnemyType, type ShooterState } from '@game-creator/contracts';
import { UNKNOWN_SHOT_LIFT, aimTarget, bodyLift, enemyUnderPointer, visibleBox, visibleHalfWidth, type AimEnemy } from '../src/game/render/aim';
import { VISUAL_HEIGHT, handOf, sideScale } from '../src/game/render/side';
import { withAimTest } from '../src/lib/shooter-variants';

// Stage 5E: aiming at enemies that stand up from their hit circle. The pointer is over a body, the simulation wants a point on the ground.
const heroManifest = JSON.parse(readFileSync(new URL('../public/art/hero/trooper-test/manifest.json', import.meta.url), 'utf8')) as {
  frame: { w: number; h: number }; anchor: { x: number; y: number }; body: { height: number }; hand: { x: number; y: number };
};
/** The height of the gun of the test hero, worked out as the game does it: the foot of the picture minus the hand, at his scale. */
const GUN_LIFT = Math.max(0, (heroManifest.anchor.y * heroManifest.frame.h - handOf(heroManifest).y) * sideScale(heroManifest.body.height, 'hero'));
const enemy = (type: EnemyType, x = 500, y = 300, id = 1): AimEnemy => ({ id, type, x, y });
const player = { x: 120, y: 305 };

describe('the box an enemy is seen in', () => {
  it('goes from its visual height above its feet to the bottom of its hit circle, and is wider than the circle', () => {
    for (const type of ENEMY_TYPE_NAMES) {
      const e = enemy(type, 400, 300);
      const box = visibleBox(e);
      expect(box.top, type).toBeCloseTo(300 - VISUAL_HEIGHT[type], 8);
      expect(box.bottom, type).toBeCloseTo(300 + ENEMY_TYPES[type].radius, 8);
      expect((box.right - box.left) / 2, type).toBeGreaterThanOrEqual(ENEMY_TYPES[type].radius + 6);
      expect(box.left + box.right).toBeCloseTo(800, 8);
    }
    expect(visibleHalfWidth('swarmer', VISUAL_HEIGHT.swarmer)).toBe(15); // radius 9 + 6 wins over 0.32 x 38
    expect(visibleHalfWidth('crusher', VISUAL_HEIGHT.crusher)).toBe(48); // 0.32 x 150 wins over 34 + 6
  });
});

describe('where the player aims', () => {
  it('has a gun above the ground for the test hero (his hand is at his chest)', () => {
    expect(GUN_LIFT).toBeGreaterThan(25);
    expect(GUN_LIFT).toBeLessThan(45);
  });

  it('pushes the pointer down by the height of the gun when it is over no enemy', () => {
    const result = aimTarget({ pointer: { x: 300, y: 250 }, player, enemies: [enemy('runner', 600, 300)], gunLift: GUN_LIFT });
    expect(result).toEqual({ x: 300, y: 250 + GUN_LIFT, target: undefined });
    expect(aimTarget({ pointer: { x: 300, y: 250 }, player, enemies: [], gunLift: 0 })).toEqual({ x: 300, y: 250, target: undefined });
  });

  for (const type of ENEMY_TYPE_NAMES) {
    describe(type, () => {
      const e = enemy(type, 500, 300);
      const height = VISUAL_HEIGHT[type];
      const half = visibleHalfWidth(type, height);
      const lockedOn = (px: number, py: number) => aimTarget({ pointer: { x: px, y: py }, player, enemies: [e], gunLift: GUN_LIFT });

      it('locks onto the centre of its hit circle when the pointer is in the middle of the body, on the head, or at the feet', () => {
        for (const py of [300 - height / 2, 300 - height + 1, 300 - 2, 300 + ENEMY_TYPES[type].radius - 1]) {
          const result = lockedOn(500, py);
          expect(result.target, `y ${py}`).toBe(e);
          expect([result.x, result.y]).toEqual([500, 300]);
        }
      });

      it('does not lock on a pixel outside its box (to the sides, above the head, under the circle), and aims lower by the gun\'s height', () => {
        for (const [px, py] of [[500 + half + 1, 300 - height / 2], [500 - half - 1, 300 - height / 2], [500, 300 - height - 1], [500, 300 + ENEMY_TYPES[type].radius + 1]] as const) {
          const result = lockedOn(px, py);
          expect(result.target, `${px},${py}`).toBeUndefined();
          expect([result.x, result.y]).toEqual([px, py + GUN_LIFT]);
        }
        // on the very edge it still locks
        expect(lockedOn(500 + half, 300 - height / 2).target).toBe(e);
      });
    });
  }

  it('chooses, among bodies that overlap, the one whose feet are nearest to the pointer in y (the one in front hides the one behind)', () => {
    const behind = enemy('brute', 500, 280, 1);
    const front = enemy('brute', 505, 330, 2);
    // the pointer is over both bodies (a brute is 92 px tall): its y is nearer to the feet of the one in front
    expect(enemyUnderPointer({ x: 502, y: 320 }, [behind, front])?.id).toBe(2);
    expect(enemyUnderPointer({ x: 502, y: 285 }, [behind, front])?.id).toBe(1);
    expect(enemyUnderPointer({ x: 502, y: 320 }, [front, behind])?.id).toBe(2); // whatever the order of the list
    // at a tie the lower one
    expect(enemyUnderPointer({ x: 502, y: 305 }, [behind, front])?.id).toBe(2);
    // a small one in front of a big one: the pointer over the small one locks on the small one only when its box holds the pointer
    const small = enemy('swarmer', 500, 340, 3);
    expect(enemyUnderPointer({ x: 500, y: 330 }, [enemy('crusher', 500, 300, 4), small])?.id).toBe(3);
    expect(enemyUnderPointer({ x: 500, y: 240 }, [enemy('crusher', 500, 300, 4), small])?.id).toBe(4);
  });

  it('draws a hit and an enemy shot at 40% of the visual height of the body, and an unknown shot at 22 px', () => {
    expect(bodyLift('runner')).toBeCloseTo(22.4, 8);
    expect(bodyLift('crusher')).toBeCloseTo(60, 8);
    expect(UNKNOWN_SHOT_LIFT).toBe(22);
  });
});

// The proof that matters: with the simulation itself. One enemy of each kind, the hero 80, 200 and 320 px away, the pointer put in the middle of its
// body. With the aim help the bullets hit; with the pointer taken as it is (what the game did before Stage 5E) they pass over the hit circle.
function trial(type: EnemyType, distance: number, help: boolean): boolean {
  const level = withAimTest(SHOOTER_LEVELS['art-aim-test'], type);
  expect(ShooterLevelSchema.safeParse(level).success).toBe(true);
  const state: ShooterState = createSim(level);
  const none = { moveX: 0 as const, moveY: 0 as const, aimX: 900, aimY: 305, fire: false };
  for (let i = 0; i < 200 && state.enemies.length === 0; i += 1) step(state, none);
  const target = state.enemies[0]!;
  state.player.x = Math.max(40, target.x - distance);
  state.player.y = target.y;
  const before = target.hp;
  for (let tick = 0; tick < 150 && state.status === 'playing'; tick += 1) {
    const now = state.enemies[0];
    if (!now) return true; // it is dead
    const height = VISUAL_HEIGHT[type];
    const pointer = { x: now.x, y: now.y - height / 2 }; // the middle of its body, as seen
    const aim = help ? aimTarget({ pointer, player: state.player, enemies: state.enemies, gunLift: GUN_LIFT }) : pointer;
    // keep the distance: the enemy walks, and the hero keeps his place against it
    const gap = now.x - state.player.x;
    step(state, { moveX: gap > distance + 6 ? 1 : gap < distance - 6 ? -1 : 0, moveY: 0, aimX: aim.x, aimY: aim.y, fire: true });
    if ((state.enemies.find((e) => e.id === now.id)?.hp ?? 0) < before) return true;
  }
  return state.enemies.length === 0 || (state.enemies[0]?.hp ?? before) < before;
}

describe('hitting what the pointer is over, in the simulation', () => {
  const trials = ENEMY_TYPE_NAMES.flatMap((type) => [80, 200, 320].map((distance) => [type, distance] as const));
  it('with the aim help: every kind of enemy, at 80, 200 and 320 px, loses hit points or dies within 2.5 seconds', () => {
    const failed = trials.filter(([type, distance]) => !trial(type, distance, true));
    expect(failed).toEqual([]);
  });

  it('without it (the pointer as it is, the old way) most of the shots pass over the hit circle', () => {
    const hits = trials.filter(([type, distance]) => trial(type, distance, false)).length;
    expect(hits / trials.length).toBeLessThan(0.5);
  });
});
