// The Phaser part of the "side" way of drawing (Stage 5C): puts an upright sprite (hero, enemy, fallen body) on the screen with its movement,
// its soft shadow under the feet and its white hit-flash, ordered in depth by the y of its feet. The numbers come from render/side.ts and
// render/motion.ts; world.ts decides WHAT to draw and calls this. Sprites are reused (pools): nothing is created per frame once running.
import type Phaser from 'phaser';
import type { EnemyType } from '@game-creator/contracts';
import { frameAt, hasOwnFrames } from './anim';
import type { AnimationSpec } from '../art/manifest';
import { newInput, newTransform, motionFor, type MotionInput, type MotionParams, type MotionTransform, dieFinished } from './motion';
import { SHADOW_DEPTH, framePoint, shadowSize, sortDepth, type Placed } from './side';
import { SilhouetteCache } from './silhouette';
import { legPivots, type RigGeometry, type RigPose } from './rig';

export const SHADOW_TEXTURE = 'shadow:soft';
const SHADOW_ALPHA = 0.36;

/** The two legs of a thing with puppet legs (render/rig.ts), and their white flashes: made once the first time it walks, then kept. */
export interface RigImages { legL: Phaser.GameObjects.Image; legR: Phaser.GameObjects.Image; whiteL: Phaser.GameObjects.Image; whiteR: Phaser.GameObjects.Image }
/** The pictures of one standing thing: the sprite (the upper body when it has puppet legs), its white flash, its shadow, and its legs if it has any. */
export interface ActorParts { img: Phaser.GameObjects.Image; white: Phaser.GameObjects.Image; shadow: Phaser.GameObjects.Image; rig?: RigImages | undefined }

interface CutRect { x: number; y: number; w: number; h: number }
/** What a thing with puppet legs is drawn with this frame: the names of the three cut frames of its picture, where the cuts are, the pose of the legs. */
export interface RigDraw {
  names: { upper: string; legL: string; legR: string };
  geometry: RigGeometry;
  /** The frame the cuts were made from, px. */
  frame: { w: number; h: number };
  pose: RigPose;
  /** The cuts as rectangles of the frame (render/rig.ts rigCuts). */
  cuts: { upper: CutRect; legL: CutRect; legR: CutRect };
  /** How much the shadow shrinks (the figure is up in the air): 1 = not at all. */
  shadowK: number;
}

/** How to draw one actor this frame. */
export interface ActorDraw {
  textureKey: string;
  frame: string;
  /** The hit circle's centre: where the feet are. */
  x: number; y: number;
  /** The scale that makes the picture the right size (render/side.ts sideScale). */
  scale: number;
  /** Mirror the picture. */
  flip: boolean;
  anchor: { x: number; y: number };
  /** The hit circle's radius: the shadow's size. */
  radius: number;
  tr: MotionTransform;
  /** Extra opacity (the hero blinks while protected). */
  alpha: number;
  /** Puts the sprite a little above (+) or below (-) its neighbours of the same y. */
  bias: number;
}

/** A body that fell: it keeps its place and plays its fall, then goes. */
interface Corpse {
  active: boolean;
  parts: ActorParts;
  start: number;
  key: string; frame: string; frameOf: (index: number) => string; own: AnimationSpec | undefined; ownFrames: boolean;
  x: number; y: number; scale: number; flip: boolean; dir: number; anchor: { x: number; y: number }; radius: number;
  params: MotionParams; boss: boolean;
}

export const MAX_CORPSES = 24;

export class SideView {
  readonly silhouettes: SilhouetteCache;
  private readonly corpses: Corpse[] = [];
  private readonly corpseTr = newTransform();
  private readonly corpseIn: MotionInput = newInput();
  /** The last sprite placed: where it is and how it is scaled and turned, for putting a gun in its hand. */
  readonly last: Placed = { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 };

  constructor(private readonly scene: Phaser.Scene, private readonly reduced: boolean) {
    this.silhouettes = new SilhouetteCache(scene.textures);
    if (!scene.textures.exists(SHADOW_TEXTURE)) {
      const texture = scene.textures.createCanvas(SHADOW_TEXTURE, 64, 32);
      const ctx = texture?.getContext();
      if (ctx) {
        // a soft dark ellipse: dense in the middle, gone at the rim
        ctx.save();
        ctx.translate(32, 16);
        ctx.scale(1, 0.5);
        const gradient = ctx.createRadialGradient(0, 0, 2, 0, 0, 31);
        gradient.addColorStop(0, 'rgba(0,0,0,1)');
        gradient.addColorStop(0.6, 'rgba(0,0,0,0.75)');
        gradient.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = gradient;
        ctx.beginPath(); ctx.arc(0, 0, 31, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
        texture?.refresh();
      }
    }
  }

  /** A shadow picture (hidden until it is placed). */
  newShadow(): Phaser.GameObjects.Image {
    return this.scene.add.image(0, 0, SHADOW_TEXTURE).setDepth(SHADOW_DEPTH).setVisible(false);
  }

  /** A soft shadow on the ground at (x, y), `width` x `height` px. */
  placeShadow(shadow: Phaser.GameObjects.Image, x: number, y: number, width: number, height: number, alpha: number): void {
    shadow.setPosition(x, y).setScale(width / 64, height / 32).setAlpha(alpha).setDepth(SHADOW_DEPTH + y / 100_000).setVisible(alpha > 0.01);
  }

  /** Draws one standing thing as `a` says. Returns where the sprite was put (reused: read it before the next call). */
  place(parts: ActorParts, a: ActorDraw, rig?: RigDraw): Placed {
    const { img, white, shadow } = parts;
    const t = a.tr;
    const sx = a.scale * t.scaleX * (a.flip ? -1 : 1);
    const sy = a.scale * t.scaleY;
    const x = a.x + t.dx;
    const y = a.y + t.dy - (rig ? rig.pose.bodyBob : 0);
    const depth = sortDepth(a.y, a.bias);
    const alpha = t.alpha * a.alpha;
    const size = shadowSize(a.radius);
    const shrink = rig?.shadowK ?? 1;
    this.placeShadow(shadow, a.x, a.y + 1, size.w * shrink, size.h * shrink, SHADOW_ALPHA * alpha);
    const out = this.last;
    out.x = x; out.y = y; out.scaleX = sx; out.scaleY = sy; out.rotation = t.rotation;
    if (rig) {
      this.placeRig(parts, a, rig, out, depth, alpha);
      return out;
    }
    img.setFrame(a.frame).setOrigin(a.anchor.x, a.anchor.y).setPosition(x, y).setScale(sx, sy).setRotation(t.rotation).setAlpha(alpha).setDepth(depth).setVisible(true);
    this.hideLegs(parts);
    const flashKey = t.flash > 0 ? this.silhouettes.get(a.textureKey, a.frame) : undefined;
    if (flashKey) white.setTexture(flashKey).setOrigin(a.anchor.x, a.anchor.y).setPosition(x, y).setScale(sx, sy).setRotation(t.rotation).setAlpha(t.flash * t.alpha).setDepth(depth + 1e-5).setVisible(true);
    else white.setVisible(false);
    return out;
  }

  /** The three pieces of a thing with puppet legs: the upper body on the figure's own place, each leg about its hip (the middle of the width of the
   * leg, at the waist), turned and lifted by the pose. The legs go behind the upper body, which covers the hips. A white flash covers all three. */
  private placeRig(parts: ActorParts, a: ActorDraw, rig: RigDraw, placed: Placed, depth: number, alpha: number): void {
    const legs = (parts.rig ??= this.makeRigImages(a.textureKey, rig));
    const t = a.tr;
    const { img, white } = parts;
    const upper = rig.cuts.upper;
    const upperOrigin = { x: (a.anchor.x * rig.frame.w - upper.x) / upper.w, y: (a.anchor.y * rig.frame.h - upper.y) / upper.h };
    img.setFrame(rig.names.upper).setOrigin(upperOrigin.x, upperOrigin.y).setPosition(placed.x, placed.y).setScale(placed.scaleX, placed.scaleY).setRotation(t.rotation).setAlpha(alpha).setDepth(depth).setVisible(true);
    const upperWhite = t.flash > 0 ? this.silhouettes.get(a.textureKey, rig.names.upper) : undefined;
    if (upperWhite) white.setTexture(upperWhite).setOrigin(upperOrigin.x, upperOrigin.y).setPosition(placed.x, placed.y).setScale(placed.scaleX, placed.scaleY).setRotation(t.rotation).setAlpha(t.flash * t.alpha).setDepth(depth + 1e-5).setVisible(true);
    else white.setVisible(false);
    const pivots = legPivots(rig.geometry, rig.frame);
    const pivot = this.pivotPoint;
    const leg = (image: Phaser.GameObjects.Image, whiteImage: Phaser.GameObjects.Image, name: string, rect: CutRect, hip: { x: number; y: number }, turn: number, lift: number) => {
      framePoint(placed, rig.frame, a.anchor, hip, pivot);
      const origin = { x: (hip.x - rect.x) / rect.w, y: (hip.y - rect.y) / rect.h };
      const rotation = t.rotation + turn;
      image.setFrame(name).setOrigin(origin.x, origin.y).setPosition(pivot.x, pivot.y - lift).setScale(placed.scaleX, placed.scaleY).setRotation(rotation).setAlpha(alpha).setDepth(depth - 3e-5).setVisible(true);
      const key = t.flash > 0 ? this.silhouettes.get(a.textureKey, name) : undefined;
      if (key) whiteImage.setTexture(key).setOrigin(origin.x, origin.y).setPosition(pivot.x, pivot.y - lift).setScale(placed.scaleX, placed.scaleY).setRotation(rotation).setAlpha(t.flash * t.alpha).setDepth(depth - 2e-5).setVisible(true);
      else whiteImage.setVisible(false);
    };
    leg(legs.legL, legs.whiteL, rig.names.legL, rig.cuts.legL, pivots.L, rig.pose.legL, rig.pose.liftL);
    leg(legs.legR, legs.whiteR, rig.names.legR, rig.cuts.legR, pivots.R, rig.pose.legR, rig.pose.liftR);
  }
  private readonly pivotPoint = { x: 0, y: 0 };

  private makeRigImages(textureKey: string, rig: RigDraw): RigImages {
    const make = () => this.scene.add.image(0, 0, textureKey, rig.names.legL).setVisible(false);
    return { legL: make(), legR: make(), whiteL: make(), whiteR: make() };
  }

  private hideLegs(parts: ActorParts): void {
    const legs = parts.rig;
    if (legs) { legs.legL.setVisible(false); legs.legR.setVisible(false); legs.whiteL.setVisible(false); legs.whiteR.setVisible(false); }
  }

  hide(parts: ActorParts): void {
    parts.img.setVisible(false); parts.white.setVisible(false); parts.shadow.setVisible(false);
    this.hideLegs(parts);
  }

  /** Destroys the pictures of an actor. */
  destroy(parts: ActorParts): void {
    parts.img.destroy(); parts.white.destroy(); parts.shadow.destroy();
    const legs = parts.rig;
    if (legs) { legs.legL.destroy(); legs.legR.destroy(); legs.whiteL.destroy(); legs.whiteR.destroy(); }
  }

  // --- fallen bodies ------------------------------------------------------------------------------------------------------------------
  /** An enemy died here: its picture falls over where it stood (or plays its own `die` frames, when the pack has them). */
  addCorpse(now: number, input: {
    key: string; frame: string; frameOf: (index: number) => string; die: AnimationSpec | undefined; others: ReadonlyArray<AnimationSpec | undefined>; x: number; y: number; scale: number; flip: boolean; dir: number;
    anchor: { x: number; y: number }; radius: number; params: MotionParams; boss: boolean; type: EnemyType;
  }): void {
    let corpse = this.corpses.find((c) => !c.active);
    if (!corpse) {
      if (this.corpses.length >= MAX_CORPSES) corpse = this.corpses.reduce((oldest, c) => (c.start < oldest.start ? c : oldest));
      else {
        const parts: ActorParts = {
          img: this.scene.add.image(0, 0, input.key, input.frame), white: this.scene.add.image(0, 0, input.key, input.frame), shadow: this.newShadow(),
        };
        parts.img.setVisible(false); parts.white.setVisible(false);
        corpse = { active: false, parts, start: 0, key: '', frame: '', frameOf: input.frameOf, own: undefined, ownFrames: false, x: 0, y: 0, scale: 1, flip: false, dir: 1, anchor: { x: 0.5, y: 0.92 }, radius: 10, params: input.params, boss: false };
        this.corpses.push(corpse);
      }
    }
    corpse.parts.img.setTexture(input.key, input.frame);
    corpse.active = true; corpse.start = now; corpse.key = input.key; corpse.frame = input.frame; corpse.frameOf = input.frameOf; corpse.own = input.die; corpse.ownFrames = hasOwnFrames(input.die, input.others);
    corpse.x = input.x; corpse.y = input.y; corpse.scale = input.scale; corpse.flip = input.flip; corpse.dir = input.dir; corpse.anchor = input.anchor; corpse.radius = input.radius;
    corpse.params = input.params; corpse.boss = input.boss;
  }

  /** Moves every fallen body along its fall; gone ones are hidden. */
  updateCorpses(now: number): void {
    for (const corpse of this.corpses) {
      if (!corpse.active) continue;
      const age = now - corpse.start;
      if (dieFinished(corpse.params, age, this.reduced)) { corpse.active = false; this.hide(corpse.parts); continue; }
      const input = this.corpseIn;
      input.now = now; input.dying = true; input.sinceDeath = age; input.dir = corpse.dir; input.reduced = this.reduced;
      motionFor(corpse.params, input, this.corpseTr);
      let frame = corpse.frame;
      if (corpse.ownFrames && corpse.own) {
        // the pack's own death pictures: they play in place, and the body then fades
        frame = corpse.frameOf(frameAt(corpse.own, age));
        const tr = this.corpseTr;
        tr.rotation = 0; tr.dy = 0; tr.scaleY = 1;
      }
      this.place(corpse.parts, {
        textureKey: corpse.key, frame, x: corpse.x, y: corpse.y, scale: corpse.scale, flip: corpse.flip, anchor: corpse.anchor, radius: corpse.radius, tr: this.corpseTr, alpha: 1, bias: -1,
      });
    }
  }

  dispose(): void {
    for (const corpse of this.corpses) this.destroy(corpse.parts);
    this.corpses.length = 0;
    this.silhouettes.clear();
  }
}
