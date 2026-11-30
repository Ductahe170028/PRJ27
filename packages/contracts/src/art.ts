// The format of an art pack (docs/art-packs.md) and of the `art` list the page sends to the game iframe. Pure data and zod:
// the game's rules never read any of it (a level's `look` and its art are only the "clothes" of a game).
import { z } from 'zod';
import { ENEMY_TYPE_NAMES } from './shooter/constants.js';
import { ArtIdSchema } from './shooter/look.js';
import { intBetween as integer } from './shooter/schema-helpers.js';

/** What a pack is for. `pickup` and `fx` are fixed packs (`health`, `basic`); the others are chosen by a level's `look`. */
export const ART_KINDS = ['biome', 'hero', 'family', 'base', 'weapon', 'pickup', 'fx'] as const;
export type ArtKind = (typeof ART_KINDS)[number];

const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/);

/** The names an animation can have, by kind of pack. A name that is missing falls back (see docs/art-packs.md). */
export const ANIMATION_NAMES = {
  hero: ['idle', 'move', 'shoot', 'hit', 'die'],
  family: ['idle', 'move', 'attack', 'hit', 'die'],
  base: ['idle', 'hit', 'low', 'destroyed'],
  weapon: ['idle', 'fire'],
  pickup: ['idle'],
  fx: ['muzzle', 'spark', 'smoke', 'puff', 'burst'],
} as const;

const FrameSizeSchema = z.object({ w: integer(8, 512), h: integer(8, 512) }).strict();
const AnimationSchema = z.object({
  /** Indexes of frames, counted row by row in the pack's grid (or in the kind's block, for a family). */
  frames: z.array(integer(0, 255)).min(1).max(32),
  fps: integer(1, 30),
  loop: z.boolean(),
}).strict();
const AnimationsSchema = z.record(z.string().regex(/^[a-z]{2,12}$/), AnimationSchema);
const PointSchema = z.object({ x: integer(0, 512), y: integer(0, 512) }).strict();
/** Where a block of frames starts in a big sheet (a picture sheet can be much wider than one frame). */
const OffsetSchema = z.object({ x: integer(0, 4096), y: integer(0, 4096) }).strict();
/** How a pack is seen (Stage 5C): `topdown` (the default: the picture is turned to where the thing goes) or `side` (a 3/4 picture that
 * stands upright and is only flipped left or right). */
export const ART_VIEWS = ['topdown', 'side'] as const;
export type ArtView = (typeof ART_VIEWS)[number];
const ViewSchema = z.enum(ART_VIEWS);
/** The way the picture looks in the file (a soldier that looks right, say); the game flips it when it has to look the other way. */
const FacingSchema = z.enum(['right', 'left']);
/** The ready-made movements a sprite can borrow (render/motion.ts MOTION_BY_KIND): the hero's, or one per kind of enemy. */
export const MOTION_NAMES = ['hero', ...ENEMY_TYPE_NAMES] as const;
/** Overrides of a sprite's automatic movement: which ready-made one to start from and how much (all optional). */
export const MotionSchema = z.object({
  name: z.enum(MOTION_NAMES).optional(),
  /** How high it bobs when it walks, in game px (0 to 24). */
  bob: z.number().min(0).max(24).optional(),
  /** How far the body leans from step to step, in degrees (0 to 30). */
  tilt: z.number().min(0).max(30).optional(),
  /** How fast the steps come for the same speed (1 = as the ready-made one; 0.25 to 4). */
  rate: z.number().min(0.25).max(4).optional(),
}).strict();
/** The "puppet legs" of a sprite that has one picture (Stage 5E): the game cuts the picture at the waist into an upper body and two legs and
 * swings the legs when it walks. `false` turns it off for this sprite. All numbers are optional except the waist. */
export const RigSchema = z.union([
  z.literal(false),
  z.object({
    /** The y of the hip line, px of the frame. */
    waist: integer(0, 1024),
    /** The x of the line that divides the two legs, px of the frame (default: the middle). */
    split: integer(0, 1024).optional(),
    /** How far each leg swings, degrees (0 to 30; default 14). */
    swing: z.number().min(0).max(30).optional(),
    /** How high a foot is lifted, game px (0 to 10; default 3). */
    lift: z.number().min(0).max(10).optional(),
    /** How much the upper body bobs, game px (0 to 10; default from the table of movements). */
    bob: z.number().min(0).max(10).optional(),
  }).strict(),
]);
export type Rig = z.infer<typeof RigSchema>;
const BodySchema = z.union([
  // `radius` for a pack seen from above; `height` (px of the frame) too, for a pack seen from the side
  z.object({ radius: z.number().positive().max(256), height: z.number().positive().max(1024).optional() }).strict(),
  z.object({ w: z.number().positive().max(512), h: z.number().positive().max(512) }).strict(),
  z.object({ height: z.number().positive().max(1024) }).strict(),
]);
const AnchorSchema = z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) }).strict();

/** One kind of enemy inside a family: its own block of frames in the sheet. */
export const FamilyKindSchema = z.object({
  frame: FrameSizeSchema, columns: integer(1, 32),
  /** Where the block starts in the sheet (px from the top-left). */
  offset: OffsetSchema.optional(),
  /** `radius` (a pack seen from above) or `height`, the visible height in px of the frame (a pack seen from the side). */
  body: z.object({ radius: z.number().positive().max(256).optional(), height: z.number().positive().max(1024).optional() }).strict(),
  anchor: AnchorSchema.optional(),
  animations: AnimationsSchema,
  /** Where the bullet leaves the sprite, in px of the frame (a shooting kind). */
  muzzle: PointSchema.optional(),
  /** Which way this kind looks in the picture (a pack seen from the side: the game flips it to face where it goes). */
  facing: FacingSchema.optional(),
  motion: MotionSchema.optional(),
  rig: RigSchema.optional(),
}).strict();

export const ManifestSchema = z.object({
  version: z.literal(1),
  kind: z.enum(ART_KINDS),
  id: ArtIdSchema,
  source: z.enum(['png', 'procedural']),
  license: z.string().min(1).max(40),
  author: z.string().max(80),
  origin: z.string().max(200),
  sheet: z.literal('sheet.png').optional(),
  frame: FrameSizeSchema.optional(), columns: integer(1, 32).optional(),
  animations: AnimationsSchema.optional(),
  body: BodySchema.optional(),
  anchor: AnchorSchema.optional(),
  /** A base may stand out above its square by this many game px (a roof, an aerial). It is only to look at. Seen from the side it is in px
   * of the frame, and at most 60% of the frame's height. */
  overhang: integer(0, 512).optional(),
  /** How the pack is seen (default `topdown`); a hero, a family, a base, a weapon, a pickup or a scenery. */
  view: ViewSchema.optional(),
  /** hero: which way the picture looks (default `right`). */
  facing: FacingSchema.optional(),
  motion: MotionSchema.optional(),
  /** hero seen from the side: the hand that holds the gun, in px of the frame. */
  hand: PointSchema.optional(),
  /** hero seen from the side: a rectangle of the sheet (anywhere in it) with a gloved fist, drawn over the gun at its grip. */
  fist: z.object({ x: integer(0, 4096), y: integer(0, 4096), w: integer(4, 128), h: integer(4, 128) }).strict().optional(),
  rig: RigSchema.optional(),
  /** weapon seen from the side: the point of the gun the hand holds, in px of the gun's frame. */
  grip: PointSchema.optional(),
  /** family: the six kinds of enemy of the engine, each with its block of frames. */
  kinds: z.partialRecord(z.enum(ENEMY_TYPE_NAMES), FamilyKindSchema).optional(),
  /** weapon: where the barrel ends (px of the frame, the gun points to +x) and what its bullet looks like. */
  muzzle: PointSchema.optional(),
  bullet: z.object({ style: z.enum(['dot', 'streak']), color: hexColor }).strict().optional(),
  /** weapon: the frame (by index) shown as the weapon's icon on the weapon bar; absent = the first frame of `idle`. */
  icon: integer(0, 255).optional(),
  /** biome: ground tiles of 64x64 (`count` variants in a row, starting at `offset`), a wall texture that tiles, small props, the air. */
  tiles: z.object({ count: integer(1, 16), offset: OffsetSchema.optional(), size: integer(32, 256).optional() }).strict().optional(),
  wall: z.object({ x: integer(0, 4096), y: integer(0, 4096), w: integer(8, 256), h: integer(8, 256) }).strict().optional(),
  // `anchorY` (seen from the side): where the foot of the prop is, 0 = top and 1 = bottom of its rectangle (default 0.5); it is drawn behind
  // or in front of the hero by that foot
  props: z.array(z.object({ x: integer(0, 4096), y: integer(0, 4096), w: integer(4, 128), h: integer(4, 128), anchorY: z.number().min(0).max(1).optional() }).strict()).max(16).optional(),
  ambient: z.enum(['none', 'snow', 'dust', 'fireflies', 'sparks']).optional(),
}).strict().superRefine((manifest, ctx) => {
  const issue = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message });
  if (manifest.source === 'png' && manifest.sheet === undefined) issue('sheet', 'Gói PNG cần "sheet".');
  const animated = manifest.kind === 'hero' || manifest.kind === 'base' || manifest.kind === 'weapon' || manifest.kind === 'pickup' || manifest.kind === 'fx';
  if (animated && (manifest.frame === undefined || manifest.columns === undefined || manifest.animations === undefined)) {
    issue('frame', 'Thiếu "frame", "columns" hoặc "animations".');
  }
  const side = manifest.view === 'side';
  if (manifest.kind === 'hero' && !side && !(manifest.body && 'radius' in manifest.body)) issue('body', 'Nhân vật cần body.radius.');
  if (manifest.kind === 'hero' && side && !(manifest.body && 'height' in manifest.body)) issue('body', 'Nhân vật kiểu side cần body.height.');
  if (manifest.kind === 'base' && !(manifest.body && 'w' in manifest.body)) issue('body', 'Căn cứ cần body.w và body.h.');
  if (manifest.kind === 'family' && (manifest.kinds === undefined || Object.keys(manifest.kinds).length === 0)) issue('kinds', 'Họ quái cần "kinds".');
  for (const [type, entry] of Object.entries(manifest.kinds ?? {})) {
    if (side && entry.body.height === undefined) issue(`kinds.${type}`, 'Quái kiểu side cần body.height.');
    if (!side && entry.body.radius === undefined) issue(`kinds.${type}`, 'Quái cần body.radius.');
  }
  if (manifest.kind === 'weapon' && side && manifest.grip === undefined) issue('grip', 'Súng kiểu side cần "grip".');
  if (manifest.fist !== undefined && manifest.kind !== 'hero') issue('fist', '"fist" chỉ dành cho nhân vật.');
  // the puppet legs: the waist and the split lie inside the frame (the hero's, or each kind's own)
  const rigIssue = (rig: Rig | undefined, frame: { w: number; h: number } | undefined, label: string) => {
    if (!rig || !frame) return;
    if (rig.waist <= 0 || rig.waist >= frame.h) issue(label, 'rig.waist phải nằm trong khung.');
    if (rig.split !== undefined && (rig.split <= 0 || rig.split >= frame.w)) issue(label, 'rig.split phải nằm trong khung.');
  };
  if (manifest.rig !== undefined && manifest.kind !== 'hero') issue('rig', '"rig" của gói chỉ dành cho nhân vật (họ quái khai rig trong từng loại).');
  rigIssue(manifest.rig, manifest.frame, 'rig');
  for (const [type, entry] of Object.entries(manifest.kinds ?? {})) rigIssue(entry.rig, entry.frame, `kinds.${type}`);
  if (manifest.view !== undefined && manifest.kind === 'fx') issue('view', 'Gói hiệu ứng không có "view".');
  // A base seen from above stands out by at most 24 game px; seen from the side its roof may rise to 60% of the frame, and the square it
  // stands on lies inside the frame.
  if (manifest.kind === 'base' && manifest.overhang !== undefined) {
    if (!side && manifest.overhang > 24) issue('overhang', 'overhang tối đa 24.');
    if (side && manifest.frame && manifest.overhang > Math.floor(manifest.frame.h * 0.6)) issue('overhang', 'overhang tối đa 60% chiều cao khung.');
  }
  if (manifest.kind === 'base' && side && manifest.frame && manifest.body && 'w' in manifest.body) {
    const centre = (manifest.anchor?.y ?? 0.5) * manifest.frame.h;
    const top = centre - manifest.body.h / 2;
    if (top < 0 || centre + manifest.body.h / 2 > manifest.frame.h) issue('body', 'Hình vuông của căn cứ phải nằm trong khung.');
    else if (top > manifest.frame.h * 0.6) issue('anchor', 'Phần nhô lên trên hình vuông tối đa 60% chiều cao khung.');
  }
  if (manifest.kind === 'weapon' && (manifest.muzzle === undefined || manifest.bullet === undefined)) issue('muzzle', 'Súng cần "muzzle" và "bullet".');
  if (manifest.kind === 'biome' && (manifest.tiles === undefined || manifest.wall === undefined)) issue('tiles', 'Phong cảnh cần "tiles" và "wall".');
  // Every animation must use frames that exist in its grid, and only the names the kind knows.
  const names: readonly string[] = ANIMATION_NAMES[manifest.kind as keyof typeof ANIMATION_NAMES] ?? [];
  const check = (animations: Record<string, z.infer<typeof AnimationSchema>> | undefined, columns: number | undefined, label: string) => {
    for (const [name, animation] of Object.entries(animations ?? {})) {
      if (names.length > 0 && !names.includes(name)) issue(label, `Tên hoạt ảnh lạ: ${name}.`);
      if (columns !== undefined && animation.frames.some((index) => index < 0)) issue(label, 'Khung âm.');
    }
  };
  check(manifest.animations, manifest.columns, 'animations');
  for (const [type, entry] of Object.entries(manifest.kinds ?? {})) check(entry.animations, entry.columns, `kinds.${type}`);
});

export type Manifest = z.infer<typeof ManifestSchema>;
export type MotionOverride = z.infer<typeof MotionSchema>;
export type FamilyKind = z.infer<typeof FamilyKindSchema>;
export type AnimationSpec = z.infer<typeof AnimationSchema>;

// --- The art list in `runtime:init` -----------------------------------------------------------------------------------------
export const ART_MAX_PACKS = 12;
export const ART_MAX_IMAGE_CHARS = 1_572_864; // 1.5 MB of data URL
export const ART_MAX_TOTAL_CHARS = 6_291_456; // 6 MB of data URLs in one message
export const PNG_DATA_URL_PREFIX = 'data:image/png;base64,';

export const ArtPackSchema = z.object({
  kind: z.enum(ART_KINDS), id: ArtIdSchema, manifest: ManifestSchema,
  /** The sheet as a PNG data URL (a PNG pack only; a pack without it is drawn by the game's own code). */
  image: z.string().max(ART_MAX_IMAGE_CHARS).startsWith(PNG_DATA_URL_PREFIX).regex(/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/).optional(),
}).strict().superRefine((pack, ctx) => {
  if (pack.manifest.kind !== pack.kind || pack.manifest.id !== pack.id) ctx.addIssue({ code: 'custom', path: ['manifest'], message: 'Manifest không khớp với kind/id.' });
});
export const ArtListSchema = z.array(ArtPackSchema).max(ART_MAX_PACKS).superRefine((list, ctx) => {
  const total = list.reduce((sum, pack) => sum + (pack.image?.length ?? 0), 0);
  if (total > ART_MAX_TOTAL_CHARS) ctx.addIssue({ code: 'custom', message: 'Tổng dung lượng ảnh vượt giới hạn.' });
});
export type ArtPack = z.infer<typeof ArtPackSchema>;
