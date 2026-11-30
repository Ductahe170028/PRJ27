// The ground of a level, painted ONCE onto a canvas (never again per frame): tiles of the scenery, the walls of the obstacles with their
// shadow and their FRONT face, the small props, and a light darkening of the corners. It only reads the level, a scenery pack's sheet and
// the props' placements, all of which are decided before it runs, so it can be tested with a fake canvas.
import { FIELD, type Manifest, type ShooterLevel } from '@game-creator/contracts';
import type { PlacedProp } from './props';
import { hash32, tileSizeOf, tileVariant } from './props';

export const SHADOW_OFFSET = 4;
/** How tall the front face of a wall looks (game px): the wall seems to have a body, not only a top. It is only to look at. */
export const WALL_FRONT = 16;
/** How much darker the front face is than the top: the top's texture times this (a black layer of 1 - FRONT_LIGHT over it). */
export const FRONT_LIGHT = 0.55;

export interface Box { x: number; y: number; w: number; h: number }

/** The top face of an obstacle (the block itself). */
export const wallTopRect = (block: { x: number; y: number; width: number; height: number }): Box => ({ x: block.x - block.width / 2, y: block.y - block.height / 2, w: block.width, h: block.height });

/** The front face of an obstacle: a strip right under the bottom edge of its top face, as wide as the block and WALL_FRONT tall (shorter where
 * the field ends). It never overlaps the top face; undefined when no room is left under the block. */
export function wallFrontRect(block: { x: number; y: number; width: number; height: number }, fieldBottom: number = FIELD.bottom): Box | undefined {
  const top = wallTopRect(block);
  const y = top.y + top.h;
  const h = Math.min(WALL_FRONT, fieldBottom - y);
  return h > 0 ? { x: top.x, y, w: top.w, h } : undefined;
}

/** How a ground tile is turned in cell (col, row): by quarter turns (0 to 3) and a mirror, from the level's seed. Used for a picture pack with
 * two or more tiles, so that the ground does not show a pattern repeating. */
export function tileOrientation(seed: number, col: number, row: number): { turns: number; flip: boolean } {
  const h = hash32(seed, col * 131 + 7, row * 197 + 3);
  return { turns: h % 4, flip: ((h >>> 8) & 1) === 1 };
}

/** The minimum a 2D context must do for the ground: the real CanvasRenderingContext2D, or a recording fake in a test. */
export type GroundContext = Pick<CanvasRenderingContext2D,
  'drawImage' | 'fillRect' | 'strokeRect' | 'save' | 'restore' | 'translate' | 'scale' | 'rotate' | 'createPattern' | 'createRadialGradient'
  | 'fillStyle' | 'strokeStyle' | 'globalAlpha' | 'lineWidth' | 'imageSmoothingEnabled' | 'imageSmoothingQuality'>;
export type Sheet = CanvasImageSource;

export interface GroundOptions {
  /** The pack is a picture (not drawn by our code): its ground tiles are turned and mirrored by cell, when it has at least two. */
  orient?: boolean;
}

/** Paints the whole ground (960 x 540) of `level` with the scenery pack `biome` whose sheet is `sheet`. `makeTile` cuts a piece of the
 * sheet out into a small canvas (used to make a repeating pattern for the walls); it is a parameter so that tests need no document.
 * A scenery seen from the side is smoothed (not drawn as hard pixels) and its props are NOT painted here: they are sprites that go behind or
 * in front of the hero, by their foot. */
export function paintGround(
  ctx: GroundContext, level: Pick<ShooterLevel, 'seed' | 'obstacles' | 'theme'>, biome: Manifest, sheet: Sheet, props: readonly PlacedProp[],
  makeTile: (sheet: Sheet, x: number, y: number, w: number, h: number) => CanvasImageSource, options: GroundOptions = {},
): void {
  const side = biome.view === 'side';
  ctx.imageSmoothingEnabled = side;
  if (side) ctx.imageSmoothingQuality = 'high';
  const tiles = biome.tiles;
  const origin = tiles?.offset ?? { x: 0, y: 0 };
  const count = tiles?.count ?? 1;
  const size = tileSizeOf(biome);
  const orient = options.orient === true && count >= 2;
  // the ground: every cell gets one of the variants, by the level's seed
  ctx.fillStyle = level.theme.background;
  ctx.fillRect(0, 0, 960, 540);
  for (let row = 0; row * size < 540; row += 1) {
    for (let col = 0; col * size < 960; col += 1) {
      const variant = tileVariant(level.seed, col, row, count);
      const turned = orient ? tileOrientation(level.seed, col, row) : undefined;
      if (turned && (turned.turns !== 0 || turned.flip)) {
        ctx.save();
        ctx.translate(col * size + size / 2, row * size + size / 2);
        ctx.rotate((turned.turns * Math.PI) / 2);
        if (turned.flip) ctx.scale(-1, 1);
        ctx.drawImage(sheet, origin.x + variant * size, origin.y, size, size, -size / 2, -size / 2, size, size);
        ctx.restore();
      } else {
        ctx.drawImage(sheet, origin.x + variant * size, origin.y, size, size, col * size, row * size, size, size);
      }
    }
  }
  // the props lie on the ground, under the walls (a side scenery draws them as sprites instead)
  const kinds = biome.props ?? [];
  if (!side) {
    for (const prop of props) {
      const kind = kinds[prop.index];
      if (!kind) continue;
      ctx.save();
      ctx.translate(prop.x, prop.y);
      if (prop.flip) ctx.scale(-1, 1);
      ctx.drawImage(sheet, kind.x, kind.y, kind.w, kind.h, -kind.w / 2, -kind.h / 2, kind.w, kind.h);
      ctx.restore();
    }
  }
  // the walls, in three passes so that a front face never covers the top of another wall: shadows shifted by SHADOW_OFFSET, then the front
  // faces (the wall texture, darker, with a thin light line on top), then the tops (the tiling wall texture, with a dark edge)
  const wall = biome.wall;
  const pattern = wall ? ctx.createPattern(makeTile(sheet, wall.x, wall.y, wall.w, wall.h), 'repeat') : null;
  for (const block of level.obstacles) {
    const top = wallTopRect(block);
    ctx.globalAlpha = 0.38;
    ctx.fillStyle = '#000000';
    ctx.fillRect(top.x + SHADOW_OFFSET, top.y + SHADOW_OFFSET, top.w, top.h);
    ctx.globalAlpha = 1;
  }
  for (const block of level.obstacles) {
    const front = wallFrontRect(block);
    if (!front) continue;
    ctx.save();
    ctx.translate(front.x, front.y);
    ctx.fillStyle = pattern ?? level.theme.wall;
    ctx.fillRect(0, 0, front.w, front.h);
    ctx.restore();
    ctx.globalAlpha = 1 - FRONT_LIGHT;
    ctx.fillStyle = '#000000';
    ctx.fillRect(front.x, front.y, front.w, front.h);
    ctx.globalAlpha = 0.34;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(front.x, front.y, front.w, 1.5);
    ctx.globalAlpha = 1;
  }
  for (const block of level.obstacles) {
    const top = wallTopRect(block);
    ctx.save();
    ctx.translate(top.x, top.y);
    ctx.fillStyle = pattern ?? level.theme.wall;
    ctx.fillRect(0, 0, top.w, top.h);
    ctx.restore();
    ctx.strokeStyle = '#0b1220';
    ctx.lineWidth = 2;
    ctx.strokeRect(top.x + 1, top.y + 1, top.w - 2, top.h - 2);
  }
  // a light darkening of the corners
  const vignette = ctx.createRadialGradient(480, (FIELD.top + FIELD.bottom) / 2, 260, 480, (FIELD.top + FIELD.bottom) / 2, 640);
  vignette.addColorStop(0, 'rgba(0,0,0,0)');
  vignette.addColorStop(1, 'rgba(0,0,0,0.38)');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, 960, 540);
}
