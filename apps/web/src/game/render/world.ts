// Draws the WORLD of a shooter (ground, base, enemies, player, bullets, pickups, effects) with sprites from art packs. It has no rule
// and no collision: it reads a ShooterState each frame and puts sprites where the simulation says, between the last two ticks
// (smooth on any screen). What the animations do is worked out from CHANGES between frames (render/events.ts), so the simulation
// stays as it was. Sprites are reused (pools): nothing is created per frame once the game is running.
import Phaser from 'phaser';
import {
  BULLET_RADIUS, ENEMY_TYPES, EQUIP_MS, PLAYER_RADIUS, TICK_RATE, baseSizeOf, isBoss, rangedOf, startingSlot,
  type EnemyType, type Look, type ShooterEnemy, type ShooterLevel, type ShooterState,
} from '@game-creator/contracts';
import { packKey, type LoadedArt, type LoadedPack } from '../art/loader';
import { bodyHeightOf, bodyScale, type AnimationSpec, type FamilyKind, type Manifest } from '../art/manifest';
import { baseBar } from '../../lib/shooter-text';
import { PALETTE } from '../palette';
import { paintGround } from './background';
import { durationOf, fallbackFor, flashAlpha, frameAt, frameByPhase, hasOwnFrames, isMoving, moveRate } from './anim';
import { UNKNOWN_SHOT_LIFT, aimTarget, bodyLift, visibleBox } from './aim';
import { cutFramesOf, frameName } from './frames';
import { newPose, rigAmount, rigFrameName, rigPose, rigShown } from './rig';
import { walkInfo, type WalkInfo } from './walk';
import { diffSnapshots, isAttacking, snapshotOf, type FrameEvents, type Snapshot } from './events';
import { PositionHistory } from './interpolate';
import { STOMP_SHAKE, flashOf, kickOf, motionFor, newInput, newTransform, paramsFor, prefersReducedMotion, stepDone, stepPhase, type MotionParams } from './motion';
import { AMBIENT_COUNT, ambientSpeck, placeProps, type Ambient, type PlacedProp } from './props';
import { turnFor } from './rotation';
import {
  DEFAULT_FOOT, VISUAL_HEIGHT, framePoint, gripOrigin, gunBehind, gunFlipsY, handOf, makeFacing, needsFlip, sideScale, sortDepth, turnFacing, type Dir, type Facing,
} from './side';
import { SideView, type ActorParts, type RigDraw } from './side-view';

/** Depths: the ground is 0; everything of the world stays under the HUD (8 and up). */
const DEPTH = { ground: 0, pickup: 2, base: 3, enemy: 4, player: 5, weaponGun: 5.1, bullet: 5.5, fx: 6, ambient: 6.5, bars: 7 } as const;
const MAX_FX = 60;
const HAND = 10; // px in front of the hero's center where the gun's grip is held
const HURT_MS = 130;
const SHOOT_MS = 230;
const HIT_BASE_MS = 260;

/** A lighter shade of #rrggbb, for the enemies' bullets (so they are never mistaken for the player's). */
function lightHex(hex: string): string {
  const v = Number.parseInt(hex.slice(1), 16);
  const c = (shift: number) => Math.min(255, Math.round(((v >> shift) & 255) * 1.35));
  return `rgb(${c(16)},${c(8)},${c(0)})`;
}

const clampUnit = (value: number) => (value < -1 ? -1 : value > 1 ? 1 : value);
const key = (kind: LoadedPack['kind'], id: string) => `pack:${packKey(kind, id)}`;

/** Registers a loaded pack as a Phaser texture and cuts its frames, once per game (the textures outlive a restart). */
export function registerPack(textures: Phaser.Textures.TextureManager, pack: LoadedPack): void {
  const textureKey = key(pack.kind, pack.id);
  if (textures.exists(textureKey)) return;
  const texture = pack.source instanceof HTMLCanvasElement ? textures.addCanvas(textureKey, pack.source) : textures.addImage(textureKey, pack.source);
  if (!texture) return;
  // a pack seen from the side is detailed art: it is smoothed when it is shrunk (the game's default is hard pixels, which stay for the others)
  if (pack.manifest.view === 'side') texture.setFilter(Phaser.Textures.FilterMode.LINEAR);
  for (const { name, rect } of cutFramesOf(pack.manifest)) if (!texture.has(name)) texture.add(name, 0, rect.x, rect.y, rect.w, rect.h);
}

interface Sheet { manifest: Manifest; textureKey: string }

/** What a standing (side) enemy remembers between frames: its shadow, which way it looks, how far its walk is, since when it attacks and shoots. */
interface SideEnemy {
  shadow: Phaser.GameObjects.Image;
  parts: ActorParts;
  /** How much of the puppet legs shows (0 = one whole picture), and when the last cloud of dust rose from its feet. */
  rigAmount: number;
  lastDustAt: number;
  facing: Facing;
  phase: number;
  attacking: boolean; attackStart: number;
  shotAt: number; shotX: number; shotY: number;
  seed: number;
  /** A boss's after-images while it rushes: where it was a moment ago. */
  ghosts: Phaser.GameObjects.Image[] | undefined; trailX: number[]; trailY: number[]; trailAt: number; trailLive: boolean;
}
interface EnemyView { img: Phaser.GameObjects.Image; flash: Phaser.GameObjects.Image; angle: number; hurtAt: number; born: number; side: SideEnemy | undefined }
interface Fx { img: Phaser.GameObjects.Image; name: string; start: number; spec: AnimationSpec | undefined; textureKey: string; type?: EnemyType | undefined; fade: boolean; rotation: number; baseScale: number }

export interface WorldOptions {
  look: Look; reducedMotion?: boolean;
  /** &debug=hitbox of the playground: draw the hit shapes over the sprites */
  debug?: 'hitbox' | undefined;
  /** &assist=off of the playground: the pointer is the aim, exactly as before Stage 5E (no lift, no lock on an enemy). */
  assist?: 'off' | undefined;
}

/** Dust rises from the feet this often at most (ms) for a heavy thing. */
const DUST_MS = 140;
const DUST_KINDS: readonly string[] = ['hero', 'brute', 'crusher', 'gunner'];
/** How many small shadows under the player's bullets there can be. */
const MAX_BULLET_SHADOWS = 24;

/** Which of a level's packs are seen from the side (the others from above): the two ways can be mixed in one level. */
export function sideViews(art: LoadedArt, look: Look, arsenalIds: readonly string[] = []): { hero: boolean; family: boolean; base: boolean; weapon: boolean; biome: boolean; pickup: boolean; any: boolean } {
  const isSide = (kind: LoadedPack['kind'], id: string) => art.packs.get(packKey(kind, id))?.manifest.view === 'side';
  const views = {
    hero: isSide('hero', look.hero), family: isSide('family', look.family), base: isSide('base', look.base), weapon: [look.weapon, ...arsenalIds].some((id) => isSide('weapon', id)),
    biome: isSide('biome', look.biome), pickup: isSide('pickup', 'health'),
  };
  return { ...views, any: Object.values(views).some(Boolean) };
}

export class WorldRenderer {
  private readonly hero: Sheet;
  private readonly family: Sheet;
  private readonly base: Sheet;
  /** The weapon packs: one per slot of the arsenal (the starting slot uses the level's look), or just the one weapon. */
  private readonly weapons: Sheet[];
  private readonly startSlot: number;
  private slotNow = 0;
  private equipAt = -1e9;
  private lastSlot: number | undefined;
  private readonly pickupSheet: Sheet;
  private readonly fxSheet: Sheet;
  private readonly reduced: boolean;
  private readonly playerHistory = new PositionHistory();
  private readonly enemyHistory = new PositionHistory();
  private readonly bulletHistory = new PositionHistory();
  private readonly enemyBulletHistory = new PositionHistory();
  private readonly enemies = new Map<number, EnemyView>();
  private readonly bullets: Phaser.GameObjects.Image[] = [];
  private readonly enemyBullets: Phaser.GameObjects.Image[] = [];
  private readonly pickups: Phaser.GameObjects.Image[] = [];
  private readonly fx: Fx[] = [];
  private readonly specks: Phaser.GameObjects.Rectangle[] = [];
  private readonly bars: Phaser.GameObjects.Graphics;
  private readonly rings: Phaser.GameObjects.Graphics;
  private playerImg!: Phaser.GameObjects.Image;
  private playerFlash!: Phaser.GameObjects.Image;
  private gunImg!: Phaser.GameObjects.Image;
  private baseImg: Phaser.GameObjects.Image | undefined;
  private background!: Phaser.GameObjects.Image;
  private readonly ambient: Ambient;
  private bulletKinds: Array<{ dotKey: string; streakKey: string; style: 'dot' | 'streak' }> = [];
  private previous: Snapshot | undefined;
  private now = 0;
  private playerAngle = 0;
  private playerHurtAt = -1e9;
  private shotAt = -1e9;
  private baseHitAt = -1e9;
  private lastMuzzle = { x: 0, y: 0 };
  // --- the side way of drawing (render/side.ts, side-view.ts); every part is seen from above unless its pack says `side`
  private readonly side: SideView | undefined;
  private readonly sideHero: boolean;
  private readonly sideFamily: boolean;
  private readonly sideBase: boolean;
  private readonly sidePickup: boolean;
  private readonly heroFacing: Facing = makeFacing(1, 0);
  private heroPhase = 0;
  private playerShadow: Phaser.GameObjects.Image | undefined;
  private baseShadow: Phaser.GameObjects.Image | undefined;
  private baseWhite: Phaser.GameObjects.Image | undefined;
  private baseDown = false;
  private nextSmokeAt = 0;
  private readonly pickupShadows: Phaser.GameObjects.Image[] = [];
  private readonly propViews: Phaser.GameObjects.Image[] = [];
  private readonly freeViews: EnemyView[] = [];
  private readonly motionIn = newInput();
  private readonly motionTr = newTransform();
  private readonly point = { x: 0, y: 0 };
  private lastStompAt = -1e9;
  /** The enemy bullets seen so far (id -> the frame they were last seen in), to notice a shot the moment it is fired. */
  private readonly seenEnemyBullets = new Map<number, number>();
  private frameCount = 0;
  private debugGfx: Phaser.GameObjects.Graphics | undefined;
  private readonly debugMode: 'hitbox' | undefined;
  private readonly assistOff: boolean;
  /** The hero's and each kind's way of walking (own pictures, or puppet legs), worked out once. */
  private readonly walks = new Map<string, WalkInfo>();
  private readonly rigDraws = new Map<string, RigDraw>();
  private heroRig = 0;
  private heroFrameName = '';
  private heroDustAt = -1e9;
  private fistImg: Phaser.GameObjects.Image | undefined;
  private heroParts: ActorParts | undefined;
  private readonly bulletShadows: Phaser.GameObjects.Image[] = [];
  /** The height an enemy bullet is drawn at, by id (its shooter's body), and the enemy the pointer is locked onto. */
  private readonly enemyBulletLift = new Map<number, number>();
  private aimId: number | undefined;

  constructor(private readonly scene: Phaser.Scene, private readonly level: ShooterLevel, art: LoadedArt, options: WorldOptions) {
    const sheetOf = (kind: LoadedPack['kind'], id: string): Sheet => {
      const pack = art.packs.get(packKey(kind, id));
      if (!pack) throw new Error(`pack ${kind}/${id} missing`);
      registerPack(scene.textures, pack);
      return { manifest: pack.manifest, textureKey: key(kind, id) };
    };
    const { look } = options;
    this.hero = sheetOf('hero', look.hero);
    this.family = sheetOf('family', look.family);
    this.base = sheetOf('base', look.base);
    const arsenal = level.arsenal;
    this.startSlot = arsenal ? startingSlot(level) : 0;
    this.weapons = arsenal ? arsenal.map((entry, i) => sheetOf('weapon', i === this.startSlot ? look.weapon : entry.id)) : [sheetOf('weapon', look.weapon)];
    this.pickupSheet = sheetOf('pickup', 'health');
    this.fxSheet = sheetOf('fx', 'basic');
    this.reduced = options.reducedMotion ?? prefersReducedMotion();
    const views = sideViews(art, look, arsenal?.map((entry) => entry.id));
    this.sideHero = views.hero; this.sideFamily = views.family; this.sideBase = views.base; this.sidePickup = views.pickup;
    this.side = views.any ? new SideView(scene, this.reduced) : undefined;
    this.debugMode = options.debug;
    this.assistOff = options.assist === 'off';
    const heroManifest = this.hero.manifest;
    if (this.sideHero && heroManifest.frame && heroManifest.animations) this.walks.set('hero', walkInfo('hero', { animations: heroManifest.animations, rig: heroManifest.rig, body: heroManifest.body, frame: heroManifest.frame, anchor: heroManifest.anchor, motion: heroManifest.motion }));
    if (this.sideFamily) for (const [type, entry] of Object.entries(this.family.manifest.kinds ?? {})) this.walks.set(type, walkInfo(type as EnemyType, { animations: entry.animations, rig: entry.rig, body: entry.body, frame: entry.frame, anchor: entry.anchor, motion: entry.motion }));
    const biome = art.packs.get(packKey('biome', look.biome));
    this.ambient = biome?.manifest.ambient ?? 'none';
    this.bars = scene.add.graphics().setDepth(DEPTH.bars);
    this.rings = scene.add.graphics().setDepth(DEPTH.enemy + 0.5);
    if (biome) this.bakeGround(biome);
    this.makeBulletTextures();
    this.makePlayer();
    if (level.base) this.makeBase();
    for (let i = 0; i < AMBIENT_COUNT[this.ambient]; i += 1) this.specks.push(scene.add.rectangle(0, 0, 2, 2, 0xffffff, 0).setDepth(DEPTH.ambient));
    if (this.debugMode === 'hitbox') this.debugGfx = scene.add.graphics().setDepth(30);
  }

  // --- setup ---------------------------------------------------------------------------------------------------------------
  private bakeGround(biome: LoadedPack) {
    const { scene, level } = this;
    const groundKey = `ground:${key('biome', biome.id)}:${level.seed}:${level.obstacles.map((o) => `${o.x},${o.y},${o.width},${o.height}`).join('|')}`;
    const props = placeProps(level, biome.manifest.props ?? []);
    if (!scene.textures.exists(groundKey)) {
      const canvas = document.createElement('canvas');
      canvas.width = 960; canvas.height = 540;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        const makeTile = (sheet: CanvasImageSource, x: number, y: number, w: number, h: number) => {
          const tile = document.createElement('canvas');
          tile.width = w; tile.height = h;
          tile.getContext('2d')?.drawImage(sheet, x, y, w, h, 0, 0, w, h);
          return tile;
        };
        // a picture pack with two or more ground tiles has them turned and mirrored by cell (code-drawn packs look as they always did)
        paintGround(ctx, level, biome.manifest, biome.source, props, makeTile, { orient: biome.origin === 'png' });
      }
      scene.textures.addCanvas(groundKey, canvas);
    }
    this.background = scene.add.image(0, 0, groundKey).setOrigin(0, 0).setDepth(DEPTH.ground);
    if (biome.manifest.view === 'side') { registerPack(scene.textures, biome); this.makeSideProps(biome, props); }
  }

  /** The props of a scenery seen from the side are sprites, put behind or in front of the hero by their foot (they are made once). */
  private makeSideProps(biome: LoadedPack, placed: readonly PlacedProp[]) {
    const { scene, side } = this;
    if (!side) return;
    const kinds = biome.manifest.props ?? [];
    for (const prop of placed) {
      const kind = kinds[prop.index];
      if (!kind) continue;
      const img = scene.add.image(prop.x, prop.y, key('biome', biome.id), `prop:${prop.index}`).setOrigin(0.5, kind.anchorY ?? 0.5).setDepth(sortDepth(prop.y));
      if (prop.flip) img.setScale(-1, 1);
      this.propViews.push(img);
      const shadow = side.newShadow();
      side.placeShadow(shadow, prop.x, prop.y + 1, kind.w * 0.75, kind.w * 0.3, 0.3);
      this.propViews.push(shadow);
    }
  }

  /** The weapon in hand (the pack of the slot the state says is in hand). */
  private get weapon(): Sheet { return this.weapons[this.slotNow] ?? this.weapons[0]!; }

  /** The bullet textures, painted in their colors once (a Canvas renderer is slow at tinting, so nothing is tinted at run time): for each
   * weapon its round bullet and its long streak (the piercing one), and the enemies' bullet (lighter, with a white rim). */
  private makeBulletTextures() {
    const { textures } = this.scene;
    const theirs = this.level.theme.enemy;
    this.enemyKey = `bullet:enemy:${theirs}`;
    const paint = (name: string, w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void) => {
      if (textures.exists(name)) return;
      const canvasTexture = textures.createCanvas(name, w, h);
      const ctx = canvasTexture?.getContext();
      if (ctx) { draw(ctx); canvasTexture?.refresh(); }
    };
    this.bulletKinds = this.weapons.map((sheet) => {
      const mine = sheet.manifest.bullet?.color ?? this.level.theme.bullet;
      const dotKey = `bullet:dot:${mine}`;
      const streakKey = `bullet:streak:${mine}`;
      paint(dotKey, 12, 12, (ctx) => { ctx.fillStyle = mine; ctx.beginPath(); ctx.arc(6, 6, 5, 0, Math.PI * 2); ctx.fill(); ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(6, 6, 2.2, 0, Math.PI * 2); ctx.fill(); });
      paint(streakKey, 28, 8, (ctx) => {
        const g = ctx.createLinearGradient(0, 0, 28, 0);
        g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, mine);
        ctx.fillStyle = g; ctx.fillRect(0, 2, 28, 4); ctx.fillStyle = '#ffffff'; ctx.fillRect(23, 3, 5, 2);
      });
      return { dotKey, streakKey, style: sheet.manifest.bullet?.style ?? 'dot' };
    });
    paint(this.enemyKey, 16, 16, (ctx) => {
      ctx.fillStyle = lightHex(theirs); ctx.beginPath(); ctx.arc(8, 8, 7, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.arc(8, 8, 6.6, 0, Math.PI * 2); ctx.stroke();
    });
  }
  private enemyKey = '';

  /** Which weapon fired a bullet: in a level with an arsenal the bullet carries its weapon's damage and range, and the weapons differ in
   * that pair; any other bullet is the one weapon's. */
  private kindOf(bullet: { damage?: number | undefined; range?: number | undefined }): number {
    const arsenal = this.level.arsenal;
    if (!arsenal || bullet.damage === undefined) return 0;
    const index = arsenal.findIndex((entry) => entry.weapon.damage === bullet.damage && entry.weapon.range === bullet.range);
    return index < 0 ? this.slotNow : index;
  }

  private makePlayer() {
    const { scene } = this;
    const anchor = this.hero.manifest.anchor ?? (this.sideHero ? DEFAULT_FOOT : { x: 0.5, y: 0.5 });
    this.playerImg = scene.add.image(0, 0, this.hero.textureKey, '0').setOrigin(anchor.x, anchor.y).setDepth(DEPTH.player);
    // seen from above the flash is a brighter copy added on top; seen from the side it is a white copy of the picture's shape
    this.playerFlash = scene.add.image(0, 0, this.hero.textureKey, '0').setOrigin(anchor.x, anchor.y).setDepth(DEPTH.player + 0.05).setVisible(false);
    if (!this.sideHero) this.playerFlash.setBlendMode(Phaser.BlendModes.ADD);
    else this.playerShadow = this.side?.newShadow();
    const grip = gripOrigin(this.weapon.manifest);
    this.slotNow = this.startSlot;
    this.gunImg = scene.add.image(0, 0, this.weapon.textureKey, '0').setOrigin(grip.x, grip.y).setDepth(DEPTH.weaponGun);
    // a hero with a gloved fist of his own holds the gun with it: the fist is drawn over the gun at its grip
    if (this.sideHero && this.hero.manifest.fist) this.fistImg = scene.add.image(0, 0, this.hero.textureKey, 'fist').setOrigin(0.5, 0.5).setDepth(DEPTH.weaponGun + 0.01).setVisible(false);
  }

  // --- aiming, seen from the side (render/aim.ts) ------------------------------------------------------------------------------------
  /** Whether the hero and the enemies are both seen from the side: then the bullets fly at the height of the gun. (If either is seen from above the
   * world has no height to speak of and everything stays on the ground, as before.) */
  private get elevated(): boolean { return this.sideHero && this.sideFamily; }

  /** For the developer's view (&debug=hitbox): how much of the puppet legs of the hero shows (0 to 1), and the frame of his picture. */
  get debugHero(): { rig: number; frame: string } { return { rig: this.heroRig, frame: this.heroFrameName }; }

  /** How high the hero's gun is above the ground, game px: the foot of the picture minus his hand, at his scale (0 when nothing is raised). */
  get gunLift(): number {
    if (!this.elevated) return 0;
    const m = this.hero.manifest;
    const frame = m.frame ?? { w: 96, h: 128 };
    const anchor = m.anchor ?? DEFAULT_FOOT;
    return Math.max(0, (anchor.y * frame.h - handOf(m).y) * this.heroScale());
  }

  /** Where to aim on the ground when the pointer is at (x, y): the pointer pushed down by the height of the gun, or the hit circle of the enemy whose
   * body the pointer is over. Undefined: use the pointer as it is (a level seen from above, or &assist=off). */
  aimAt(x: number, y: number, state: ShooterState): { x: number; y: number } | undefined {
    this.aimId = undefined;
    if (this.assistOff || !this.sideFamily) return undefined;
    const result = aimTarget({ pointer: { x, y }, player: state.player, enemies: state.enemies, gunLift: this.gunLift });
    this.aimId = result.target?.id;
    return result;
  }

  private makeBase() {
    const anchor = this.base.manifest.anchor ?? { x: 0.5, y: 0.5 };
    this.baseImg = this.scene.add.image(0, 0, this.base.textureKey, '0').setOrigin(anchor.x, anchor.y).setDepth(DEPTH.base);
    if (this.sideBase && this.side) {
      this.baseShadow = this.side.newShadow();
      this.baseWhite = this.scene.add.image(0, 0, this.base.textureKey, '0').setOrigin(anchor.x, anchor.y).setVisible(false);
    }
  }

  // --- the loop ------------------------------------------------------------------------------------------------------------
  /** Call after every simulated tick: remembers where everything is, for the smoothing. */
  tick(state: ShooterState): void {
    this.playerHistory.push([{ id: 0, x: state.player.x, y: state.player.y }]);
    this.enemyHistory.push(state.enemies);
    this.bulletHistory.push(state.bullets);
    this.enemyBulletHistory.push(state.enemyBullets);
  }

  /** Draws one frame. `alpha` is how far through the current tick the frame is (0..1); `deltaMs` is the real time since the last frame. */
  render(state: ShooterState, alpha: number, deltaMs: number): void {
    this.now += deltaMs;
    this.frameCount += 1;
    this.trackSlot(state);
    const after = snapshotOf(state);
    const events = this.previous ? diffSnapshots(this.previous, after, this.level.weapon.range) : undefined;
    this.previous = after;
    if (events) this.react(events, state);
    this.drawPlayer(state, alpha, deltaMs);
    this.drawEnemies(state, alpha, deltaMs);
    this.drawBullets(state, alpha);
    this.drawPickups(state);
    this.drawBase(state);
    this.side?.updateCorpses(this.now);
    this.updateFx();
    this.drawAmbient();
    if (this.debugGfx) this.drawDebug(state, alpha);
  }

  /** &debug=hitbox: the hit circles of the hero and the enemies, the base's square and the obstacles' boxes, drawn over the sprites (at the
   * place each sprite is drawn, so the feet can be lined up with the circle). */
  private drawDebug(state: ShooterState, alpha: number): void {
    const g = this.debugGfx;
    if (!g) return;
    g.clear();
    g.lineStyle(1.5, 0xffff00, 0.9);
    for (const block of state.level.obstacles) g.strokeRect(block.x - block.width / 2, block.y - block.height / 2, block.width, block.height);
    if (state.baseRect) { g.lineStyle(2, 0x00e5ff, 1); g.strokeRect(state.baseRect.x - state.baseRect.width / 2, state.baseRect.y - state.baseRect.height / 2, state.baseRect.width, state.baseRect.height); }
    const player = this.playerHistory.at(0, alpha) ?? state.player;
    g.lineStyle(2, 0x39ff14, 1).strokeCircle(player.x, player.y, PLAYER_RADIUS);
    g.lineBetween(player.x - 5, player.y, player.x + 5, player.y).lineBetween(player.x, player.y - 5, player.x, player.y + 5);
    for (const enemy of state.enemies) {
      const p = this.enemyHistory.at(enemy.id, alpha) ?? enemy;
      g.lineStyle(2, 0xff3355, 1).strokeCircle(p.x, p.y, ENEMY_TYPES[enemy.type].radius);
      g.lineBetween(p.x - 3, p.y, p.x + 3, p.y).lineBetween(p.x, p.y - 3, p.x, p.y + 3);
      if (this.sideFamily) {
        const box = visibleBox({ id: enemy.id, type: enemy.type, x: p.x, y: p.y });
        g.lineStyle(1.5, 0xff66cc, 0.9).strokeRect(box.left, box.top, box.right - box.left, box.bottom - box.top);
      }
    }
    const lift = this.gunLift;
    g.lineStyle(1.5, 0xffe14d, 1);
    for (const bullet of state.bullets) {
      const p = this.bulletHistory.at(bullet.id, alpha) ?? bullet;
      g.lineBetween(p.x, p.y, p.x, p.y - lift).strokeCircle(p.x, p.y - lift, 3);
    }
  }

  /** How long the scene should keep drawing after the game ends before it shows the result (ms): the base falls, the hero drops. */
  endingMs(state: ShooterState): number {
    if (state.status !== 'lost') return 0;
    return state.lostBy === 'base' && this.base.manifest.animations?.destroyed ? 800 : this.reduced ? 0 : 500;
  }

  dispose(): void {
    for (const view of this.enemies.values()) this.destroyView(view);
    for (const view of this.freeViews) this.destroyView(view);
    this.enemies.clear();
    this.freeViews.length = 0;
    for (const group of [this.bullets, this.enemyBullets, this.pickups]) { for (const img of group) img.destroy(); group.length = 0; }
    for (const effect of this.fx) effect.img.destroy();
    this.fx.length = 0;
    for (const speck of this.specks) speck.destroy();
    this.specks.length = 0;
    this.playerImg?.destroy(); this.playerFlash?.destroy(); this.gunImg?.destroy(); this.baseImg?.destroy(); this.background?.destroy();
    this.playerShadow?.destroy(); this.baseShadow?.destroy(); this.baseWhite?.destroy();
    for (const img of [...this.propViews, ...this.pickupShadows]) img.destroy();
    this.propViews.length = 0; this.pickupShadows.length = 0;
    this.debugGfx?.destroy();
    this.side?.dispose(); // the fallen bodies and the white flash copies go with the level
    this.bars.destroy(); this.rings.destroy();
  }

  private destroyView(view: EnemyView): void {
    view.img.destroy(); view.flash.destroy();
    if (view.side) this.side?.destroy(view.side.parts);
    for (const ghost of view.side?.ghosts ?? []) ghost.destroy();
  }

  /** Notices that the player put another weapon in hand (the state says which slot is in hand), to play the switch. */
  private trackSlot(state: ShooterState): void {
    const slot = state.weaponSlot;
    if (slot === undefined) return;
    if (this.lastSlot !== undefined && slot !== this.lastSlot) this.equipAt = this.now;
    this.lastSlot = slot;
    this.slotNow = slot;
  }

  // --- reacting to what changed -----------------------------------------------------------------------------------------------
  private react(events: FrameEvents, state: ShooterState): void {
    const shake = (duration: number, intensity: number) => { if (!this.reduced) this.scene.cameras.main.shake(duration, intensity); };
    if (events.playerHit) { this.playerHurtAt = this.now; shake(120, 0.004); }
    if (events.baseHit) { this.baseHitAt = this.now; shake(90, 0.0025); if (state.base) { const side = state.baseRect?.width ?? 56; this.spawnFx('spark', state.base.x, state.base.y - side / 7, { scale: (1.4 * side) / 56 }); } }
    if (events.shot) {
      this.shotAt = this.now;
      this.spawnFx('muzzle', this.lastMuzzle.x, this.lastMuzzle.y, { rotation: this.playerAngle, scale: this.heroScale() });
    }
    for (const id of events.hurt) {
      const view = this.enemies.get(id);
      if (view) view.hurtAt = this.now;
    }
    for (const impact of events.impacts) this.spawnFx('spark', impact.x, impact.y - this.impactLift(impact, state), {});
    for (const death of events.deaths) {
      const view = this.enemies.get(death.id);
      const angle = view?.angle ?? 0;
      if (this.sideFamily) this.spawnCorpse(death.type, death.x, death.y, view, death.boss);
      else this.spawnDeath(death.type, death.x, death.y, angle, death.boss);
      if (death.boss) shake(450, 0.01);
    }
  }

  /** How high above the ground a spark is drawn: a hit on an enemy seen from the side sparks at its body; one on a wall at the height of the gun. */
  private impactLift(impact: { x: number; y: number }, state: ShooterState): number {
    if (this.sideFamily) {
      let best: EnemyType | undefined;
      let bestDistance = Infinity;
      for (const enemy of state.enemies) {
        const distance = Math.sqrt((enemy.x - impact.x) ** 2 + (enemy.y - impact.y) ** 2) - ENEMY_TYPES[enemy.type].radius;
        if (distance < bestDistance && distance < 24) { best = enemy.type; bestDistance = distance; }
      }
      if (best) return bodyLift(best);
    }
    return this.gunLift;
  }

  // --- the pieces -------------------------------------------------------------------------------------------------------------
  private anim(sheet: Sheet, name: string, type?: EnemyType): AnimationSpec | undefined {
    const animations = type ? sheet.manifest.kinds?.[type]?.animations : sheet.manifest.animations;
    return animations?.[name];
  }

  private heroScale(): number {
    if (this.sideHero) return sideScale(bodyHeightOf(this.hero.manifest.body), 'hero');
    return bodyScale(this.hero.manifest.body, PLAYER_RADIUS);
  }

  private drawPlayer(state: ShooterState, alpha: number, deltaMs: number): void {
    if (this.sideHero && this.side) { this.drawPlayerSide(this.side, state, alpha, deltaMs); return; }
    const { player } = state;
    const point = this.playerHistory.at(0, alpha) ?? player;
    const before = this.playerHistory.previous(0);
    const now = this.playerHistory.at(0, 1);
    const speed = before && now ? Math.sqrt((now.x - before.x) ** 2 + (now.y - before.y) ** 2) * TICK_RATE : 0;
    this.playerAngle = turnFor(this.playerAngle, player.aim, deltaMs, 16);
    const aim = this.playerAngle;
    const ux = Math.cos(aim);
    const uy = Math.sin(aim);
    const sinceShot = this.now - this.shotAt;
    const recoil = this.reduced ? 0 : Math.max(0, 1 - sinceShot / 90) * 2;
    const x = point.x - ux * recoil;
    const y = point.y - uy * recoil;
    const scale = this.heroScale();
    const lost = state.status === 'lost';
    const protectedNow = !lost && state.tick < player.invulnerableUntilTick && Math.floor(state.tick / 5) % 2 === 0;
    const sheet = this.hero;
    let name = isMoving(speed) ? 'move' : 'idle';
    let since = this.now;
    if (lost) { name = 'die'; since = this.now - this.endStart(); }
    else if (sinceShot < SHOOT_MS && this.anim(sheet, 'shoot')) { name = 'shoot'; since = sinceShot; }
    else if (this.now - this.playerHurtAt < HURT_MS && this.anim(sheet, 'hit')) { name = 'hit'; since = this.now - this.playerHurtAt; }
    const spec = this.anim(sheet, name) ?? this.anim(sheet, fallbackFor(name).use ?? 'move');
    const rate = name === 'move' ? moveRate(speed, state.level.player.speed) : 1;
    const index = spec ? (name === 'idle' && !this.anim(sheet, 'idle') ? spec.frames[0]! : frameAt(spec, since * rate)) : 0;
    this.playerImg.setFrame(frameName(index)).setPosition(x, y).setRotation(aim).setScale(scale).setAlpha(protectedNow ? 0.35 : 1);
    const flashing = !this.reduced && !this.anim(sheet, 'hit') && this.now - this.playerHurtAt < 80;
    this.playerFlash.setVisible(flashing);
    if (flashing) this.playerFlash.setFrame(frameName(index)).setPosition(x, y).setRotation(aim).setScale(scale).setAlpha(flashAlpha(this.now - this.playerHurtAt));
    // the gun in hand, held in front, kicking when it fires; its barrel end is where the muzzle flash appears. When the weapon has just
    // been switched it comes up from below over EQUIP_MS (no movement for a player who asked for less of it)
    const gm = this.weapon.manifest;
    const sinceSwitch = this.now - this.equipAt;
    const raise = !this.reduced && sinceSwitch < EQUIP_MS ? 1 - sinceSwitch / EQUIP_MS : 0;
    const gunAngle = aim - raise * 1.1;
    const gunFrames = this.anim(this.weapon, sinceShot < 200 ? 'fire' : 'idle');
    const gunIndex = gunFrames ? frameAt(gunFrames, sinceShot < 200 ? sinceShot : this.now) : 0;
    const gx = x + ux * HAND * scale;
    const gy = y + uy * HAND * scale;
    const grip = gripOrigin(gm);
    this.gunImg.setTexture(this.weapon.textureKey, frameName(gunIndex)).setOrigin(grip.x, grip.y).setPosition(gx, gy).setRotation(gunAngle).setScale(scale)
      .setAlpha((protectedNow ? 0.35 : 1) * (sinceSwitch < EQUIP_MS ? 0.55 + 0.45 * (sinceSwitch / EQUIP_MS) : 1)).setVisible(!lost);
    const frameSize = gm.frame ?? { w: 40, h: 24 };
    const muzzle = gm.muzzle ?? { x: frameSize.w, y: frameSize.h / 2 };
    const mx = (muzzle.x - grip.x * frameSize.w) * scale;
    const my = (muzzle.y - grip.y * frameSize.h) * scale;
    this.lastMuzzle = { x: gx + mx * ux - my * uy, y: gy + mx * uy + my * ux };
  }

  /** The hero seen from the side: he stands upright and looks the way he aims, walks (with his pack's walking pictures, or with puppet legs), kicks
   * back when he shoots and falls over when he dies; the gun is put in his hand (the pack's `hand` meets the gun pack's `grip`) and is flipped upside
   * down when he aims to the left; a gloved fist, when his pack has one, holds it. */
  private drawPlayerSide(side: SideView, state: ShooterState, alpha: number, deltaMs: number): void {
    const { player } = state;
    const shadow = this.playerShadow;
    const walk = this.walks.get('hero');
    if (!shadow || !walk) return;
    const sheet = this.hero;
    const manifest = sheet.manifest;
    const point = this.playerHistory.at(0, alpha) ?? player;
    const before = this.playerHistory.previous(0);
    const current = this.playerHistory.at(0, 1);
    const vx = before && current ? (current.x - before.x) * TICK_RATE : 0;
    const vy = before && current ? (current.y - before.y) * TICK_RATE : 0;
    const speed = Math.sqrt(vx * vx + vy * vy);
    this.playerAngle = turnFor(this.playerAngle, player.aim, deltaMs, 16);
    const aim = this.playerAngle;
    const ux = Math.cos(aim);
    const uy = Math.sin(aim);
    turnFacing(this.heroFacing, ux, this.now, 0.05, 0);
    const dir = this.heroFacing.dir;
    const lost = state.status === 'lost';
    const moving = !lost && isMoving(speed);
    const params = walk.params;
    const phaseBefore = this.heroPhase;
    this.heroPhase = stepPhase(this.heroPhase, lost ? 0 : speed, deltaMs, params.stride);
    this.footstep(stepDone(phaseBefore, this.heroPhase) && moving, 'hero', point.x, point.y, this.heroDustAt, (at) => { this.heroDustAt = at; });
    const sinceShot = this.now - this.shotAt;
    const sinceHit = this.now - this.playerHurtAt;
    const idle = this.anim(sheet, 'idle');
    const move = this.anim(sheet, 'move');
    const shootOwn = hasOwnFrames(this.anim(sheet, 'shoot'), [idle, move]);
    const hitOwn = hasOwnFrames(this.anim(sheet, 'hit'), [idle, move]);
    const dieOwn = hasOwnFrames(this.anim(sheet, 'die'), [idle, move]);
    // the puppet legs fade in when he walks and out when he stops (one whole picture then); they are for a picture that has no walking pictures
    const rigOk = walk.geometry !== undefined && !lost;
    this.heroRig = rigAmount(this.heroRig, rigOk && moving, deltaMs, this.reduced);
    const rigOn = rigOk && rigShown(this.heroRig);
    const input = this.motionIn;
    input.now = this.now; input.phase = this.heroPhase; input.moving = moving; input.attacking = false; input.attackMs = 0; input.aimX = ux; input.aimY = uy;
    input.sinceShot = sinceShot; input.shotX = ux; input.shotY = uy; input.sinceHit = hitOwn ? 1e9 : sinceHit; input.back = -dir;
    input.dying = lost; input.sinceDeath = lost ? this.now - this.endStart() : 0; input.dir = dir; input.telegraph = false; input.charging = false; input.chargeX = 0; input.chargeY = 0;
    input.reduced = this.reduced; input.seed = 0; input.walkMix = rigOn ? 1 - this.heroRig : 1; input.heading = clampUnit(vx / Math.max(1, state.level.player.speed));
    const tr = motionFor(params, input, this.motionTr);
    let name = moving ? 'move' : 'idle';
    let since = this.now;
    if (lost && dieOwn) { name = 'die'; since = this.now - this.endStart(); tr.rotation = 0; tr.dy = 0; tr.scaleY = 1; tr.alpha = 1; }
    else if (!lost && shootOwn && sinceShot < SHOOT_MS) { name = 'shoot'; since = sinceShot; }
    else if (!lost && hitOwn && sinceHit < HURT_MS) { name = 'hit'; since = sinceHit; }
    const spec = this.anim(sheet, name) ?? idle ?? move;
    const rate = name === 'move' ? moveRate(speed, state.level.player.speed) : 1;
    // walking pictures of the pack follow the DISTANCE walked (the feet keep up with the ground); the others play by the clock
    const index = spec ? (name === 'move' && walk.own ? frameByPhase(spec, this.heroPhase) : name === 'idle' && !idle ? spec.frames[0]! : frameAt(spec, since * rate)) : 0;
    const protectedNow = !lost && state.tick < player.invulnerableUntilTick && Math.floor(state.tick / 5) % 2 === 0;
    const scale = this.heroScale();
    const anchor = manifest.anchor ?? DEFAULT_FOOT;
    const rig = rigOn ? this.rigDrawFor('hero', undefined, walk, this.heroPhase, this.heroRig) : undefined;
    this.heroFrameName = rig ? rig.names.upper : frameName(index);
    const parts = (this.heroParts ??= { img: this.playerImg, white: this.playerFlash, shadow });
    const placed = side.place(parts, {
      textureKey: sheet.textureKey, frame: frameName(index), x: point.x, y: point.y, scale, flip: needsFlip(manifest.facing, dir), anchor, radius: PLAYER_RADIUS, tr, alpha: protectedNow ? 0.35 : 1, bias: 0,
    }, rig);
    // the gun: its grip on the hero's hand, turned to the aim, kicking back harder than he does; it comes up from below when it has just been switched
    const gm = this.weapon.manifest;
    const sinceSwitch = this.now - this.equipAt;
    const raise = !this.reduced && sinceSwitch < EQUIP_MS ? 1 - sinceSwitch / EQUIP_MS : 0;
    const flipY = gunFlipsY(aim);
    const gunAngle = aim - raise * 1.1 * (flipY ? -1 : 1);
    const gunFrames = this.anim(this.weapon, sinceShot < 200 ? 'fire' : 'idle');
    const gunIndex = gunFrames ? frameAt(gunFrames, sinceShot < 200 ? sinceShot : this.now) : 0;
    const hand = framePoint(placed, manifest.frame ?? { w: 96, h: 128 }, anchor, handOf(manifest), this.point);
    const kick = this.reduced ? 0 : kickOf(sinceShot) * 4;
    const gx = hand.x - ux * kick;
    const gy = hand.y - uy * kick;
    const grip = gripOrigin(gm);
    const gunAlpha = (protectedNow ? 0.35 : 1) * (sinceSwitch < EQUIP_MS ? 0.55 + 0.45 * (sinceSwitch / EQUIP_MS) : 1);
    const gunDepth = sortDepth(point.y, gunBehind(aim) ? -2 : 2);
    this.gunImg.setTexture(this.weapon.textureKey, frameName(gunIndex)).setOrigin(grip.x, grip.y).setPosition(gx, gy).setRotation(gunAngle).setScale(scale, flipY ? -scale : scale)
      .setAlpha(gunAlpha).setDepth(gunDepth).setVisible(!lost);
    // the fist: over the gun at its grip, turned and flipped with it, kicking with it, behind the hero when the gun is
    this.fistImg?.setPosition(gx, gy).setRotation(gunAngle).setScale(scale, flipY ? -scale : scale).setAlpha(gunAlpha).setDepth(gunDepth + 5e-5).setVisible(!lost);
    const frameSize = gm.frame ?? { w: 40, h: 24 };
    const muzzle = gm.muzzle ?? { x: frameSize.w, y: frameSize.h / 2 };
    const mx = (muzzle.x - grip.x * frameSize.w) * scale;
    const my = (muzzle.y - grip.y * frameSize.h) * scale * (flipY ? -1 : 1);
    this.lastMuzzle.x = gx + mx * Math.cos(gunAngle) - my * Math.sin(gunAngle);
    this.lastMuzzle.y = gy + mx * Math.sin(gunAngle) + my * Math.cos(gunAngle);
  }

  /** The drawing description of a thing with puppet legs at this moment (the object is reused: it is read at once, by SideView.place). */
  private rigDrawFor(key: string, type: string | undefined, walk: WalkInfo, phase: number, amount: number): RigDraw | undefined {
    if (!walk.geometry || !walk.spec || !walk.cuts) return undefined;
    let draw = this.rigDraws.get(key);
    if (!draw) {
      draw = {
        names: { upper: rigFrameName('upper', walk.moveIndex, type), legL: rigFrameName('legL', walk.moveIndex, type), legR: rigFrameName('legR', walk.moveIndex, type) },
        geometry: walk.geometry, frame: walk.frame, pose: newPose(), cuts: walk.cuts, shadowK: 1,
      };
      this.rigDraws.set(key, draw);
    }
    rigPose(walk.spec, phase, amount, draw.pose);
    draw.shadowK = 1 - 0.12 * (draw.pose.bodyBob / Math.max(0.01, walk.spec.bob));
    return draw;
  }

  /** A foot has come down: a little cloud of dust at the feet, for a heavy thing, at most every 140 ms, never for a player who asked for less motion. */
  private footstep(stepped: boolean, key: string, x: number, y: number, lastAt: number, remember: (at: number) => void): void {
    if (!stepped || this.reduced || !DUST_KINDS.includes(key) || this.now - lastAt < DUST_MS) return;
    remember(this.now);
    this.spawnFx('puff', x, y, { scale: 0.35 });
  }

  private endedAt = -1;
  private endStart(): number {
    if (this.endedAt < 0) this.endedAt = this.now;
    return this.endedAt;
  }

  private drawEnemies(state: ShooterState, alpha: number, deltaMs: number): void {
    this.rings.clear();
    this.bars.clear();
    const seen = new Set<number>();
    for (const enemy of state.enemies) {
      seen.add(enemy.id);
      let view = this.enemies.get(enemy.id);
      const spec = this.family.manifest.kinds?.[enemy.type];
      if (!spec) continue;
      if (!view) {
        view = this.acquireView(enemy, spec, state, alpha);
        this.enemies.set(enemy.id, view);
      }
      this.updateEnemy(view, enemy, spec, state, alpha, deltaMs);
    }
    for (const [id, view] of this.enemies) {
      if (seen.has(id)) continue;
      this.releaseView(view);
      this.enemies.delete(id);
    }
  }

  /** A picture set for a new enemy: one from the pool of those that went before, or a new one (pictures are reused, not made per enemy). */
  private acquireView(enemy: ShooterEnemy, spec: FamilyKind, state: ShooterState, alpha: number): EnemyView {
    const anchor = spec.anchor ?? (this.sideFamily ? DEFAULT_FOOT : { x: 0.5, y: 0.5 });
    const frame = frameName(0, enemy.type);
    const first = this.enemyHistory.at(enemy.id, alpha) ?? enemy;
    let view = this.freeViews.pop();
    if (view) {
      view.img.setTexture(this.family.textureKey, frame).setOrigin(anchor.x, anchor.y).setPosition(first.x, first.y).setVisible(true);
      view.flash.setTexture(this.family.textureKey, frame).setOrigin(anchor.x, anchor.y).setPosition(first.x, first.y).setVisible(false);
    } else {
      view = {
        img: this.scene.add.image(first.x, first.y, this.family.textureKey, frame).setOrigin(anchor.x, anchor.y),
        flash: this.scene.add.image(first.x, first.y, this.family.textureKey, frame).setOrigin(anchor.x, anchor.y).setVisible(false),
        angle: 0, hurtAt: -1e9, born: this.now, side: undefined,
      };
      // seen from above the flash is a brighter copy added on top; seen from the side a white copy of the shape (render/silhouette.ts)
      if (!this.sideFamily) view.flash.setBlendMode(Phaser.BlendModes.ADD);
      else if (this.side) {
        const shadow = this.side.newShadow();
        view.side = { shadow, parts: { img: view.img, white: view.flash, shadow }, rigAmount: 0, lastDustAt: -1e9, facing: makeFacing(1, this.now), phase: 0, attacking: false, attackStart: 0, shotAt: -1e9, shotX: 1, shotY: 0, seed: 0, ghosts: undefined, trailX: [0, 0, 0], trailY: [0, 0, 0], trailAt: 0, trailLive: false };
      }
    }
    view.angle = first.x < state.player.x ? 0 : Math.PI;
    view.hurtAt = -1e9;
    view.born = this.now;
    const sd = view.side;
    if (sd) {
      sd.facing.dir = first.x < state.player.x ? 1 : -1; sd.facing.since = this.now; sd.phase = 0; sd.attacking = false; sd.attackStart = 0; sd.shotAt = -1e9; sd.seed = (enemy.id * 0.7) % 6.28; sd.trailLive = false; sd.rigAmount = 0; sd.lastDustAt = -1e9;
    }
    return view;
  }

  /** An enemy is gone: its pictures are hidden and kept for the next one (past 80 kept ones, the surplus is destroyed). */
  private releaseView(view: EnemyView): void {
    if (this.freeViews.length >= 80) { this.destroyView(view); return; }
    view.img.setVisible(false); view.flash.setVisible(false);
    if (view.side) this.side?.hide(view.side.parts);
    for (const ghost of view.side?.ghosts ?? []) ghost.setVisible(false);
    this.freeViews.push(view);
  }

  /** The hit points bar over an enemy that has lost some, and the ring of a boss that is about to rush; `topY` is where the bar goes. */
  private drawEnemyExtras(enemy: ShooterEnemy, point: { x: number; y: number }, state: ShooterState, topY: number): void {
    const info = ENEMY_TYPES[enemy.type];
    // the enemy the pointer is locked onto (render/aim.ts): a small faint red ring round its feet
    if (this.aimId === enemy.id && !this.reduced) this.rings.lineStyle(2, 0xff3355, 0.45).strokeCircle(point.x, point.y, info.radius * 1.2);
    // a boss shows what it is about to do: a pulsing ring while it warns of its rush, a ring in red once it is enraged
    if (enemy.bossPhase === 'telegraph' && Math.floor(state.tick / 6) % 2 === 0) this.rings.lineStyle(4, PALETTE.white, 0.9).strokeCircle(point.x, point.y, info.radius + 12);
    // hit points: a small bar above an enemy that has lost some
    const max = enemy.maxHp ?? info.hp;
    if (enemy.hp < max && enemy.hp > 0) {
      const w = Math.max(18, info.radius * 2);
      this.bars.fillStyle(PALETTE.ink, 0.8).fillRect(point.x - w / 2 - 1, topY - 1, w + 2, 5);
      this.bars.fillStyle(enemy.hp / max < 0.34 ? PALETTE.danger : PALETTE.heal, 1).fillRect(point.x - w / 2, topY, w * (enemy.hp / max), 3);
    }
  }

  /** An enemy seen from the side: upright, looking where it goes (or at what it attacks), with the movement of its kind and its way of walking (its
   * pack's own pictures, or puppet legs); it casts a shadow, flashes white when hit and, for a boss that rushes, leaves faint after-images. */
  private updateEnemySide(side: SideView, view: EnemyView, sd: SideEnemy, enemy: ShooterEnemy, spec: FamilyKind, state: ShooterState, alpha: number, deltaMs: number): void {
    const info = ENEMY_TYPES[enemy.type];
    const walk = this.walks.get(enemy.type);
    if (!walk) return;
    const point = this.enemyHistory.at(enemy.id, alpha) ?? enemy;
    const before = this.enemyHistory.previous(enemy.id);
    const current = this.enemyHistory.at(enemy.id, 1) ?? enemy;
    const dx = before ? current.x - before.x : 0;
    const dy = before ? current.y - before.y : 0;
    const speed = Math.sqrt(dx * dx + dy * dy) * TICK_RATE;
    const attacking = isAttacking(enemy, state);
    const shooter = rangedOf(enemy.type) !== undefined || enemy.type === 'gunner';
    const base = state.base;
    const atBase = attacking && base !== undefined && enemy.aimAtBase === true;
    const tx = (atBase && base ? base.x : state.player.x) - point.x;
    const ty = (atBase && base ? base.y : state.player.y) - point.y;
    const tl = Math.sqrt(tx * tx + ty * ty) || 1;
    // it looks at what it attacks or shoots at, else the way it walks (with a little hysteresis: no flicker)
    if (attacking || shooter) turnFacing(sd.facing, tx, this.now, 8, 160);
    else turnFacing(sd.facing, dx * TICK_RATE, this.now, 8, 160);
    const dir = sd.facing.dir;
    const params: MotionParams = walk.params;
    const moving = isMoving(speed);
    const phaseBefore = sd.phase;
    sd.phase = stepPhase(sd.phase, speed, deltaMs, params.stride);
    if (params.stomp && !this.reduced && stepDone(phaseBefore, sd.phase) && this.now - this.lastStompAt >= STOMP_SHAKE.every) {
      this.lastStompAt = this.now;
      this.scene.cameras.main.shake(STOMP_SHAKE.ms, STOMP_SHAKE.intensity); // a heavy step: the screen trembles very slightly
    }
    this.footstep(stepDone(phaseBefore, sd.phase) && moving, enemy.type, point.x, point.y, sd.lastDustAt, (at) => { sd.lastDustAt = at; });
    if (attacking && !sd.attacking) sd.attackStart = this.now;
    sd.attacking = attacking;
    const { animations } = spec;
    const hitOwn = hasOwnFrames(animations.hit, [animations.move, animations.idle]);
    const hurtFor = this.now - view.hurtAt;
    // puppet legs, for a picture with no walking pictures: they fade in when it walks and out when it stops
    sd.rigAmount = rigAmount(sd.rigAmount, walk.geometry !== undefined && moving, deltaMs, this.reduced);
    const rigOn = walk.geometry !== undefined && rigShown(sd.rigAmount);
    const input = this.motionIn;
    input.now = this.now; input.phase = sd.phase; input.moving = moving; input.attacking = attacking; input.attackMs = this.now - sd.attackStart; input.aimX = tx / tl; input.aimY = ty / tl;
    input.sinceShot = this.now - sd.shotAt; input.shotX = sd.shotX; input.shotY = sd.shotY; input.sinceHit = hitOwn ? 1e9 : hurtFor; input.back = -dir;
    input.dying = false; input.sinceDeath = 0; input.dir = dir; input.telegraph = enemy.bossPhase === 'telegraph'; input.charging = enemy.bossPhase === 'charge';
    input.chargeX = enemy.chargeDx ?? 0; input.chargeY = enemy.chargeDy ?? 0; input.reduced = this.reduced; input.seed = sd.seed;
    input.walkMix = rigOn ? 1 - sd.rigAmount : 1; input.heading = clampUnit((dx * TICK_RATE) / Math.max(1, info.speed));
    const tr = motionFor(params, input, this.motionTr);
    let name = attacking && hasOwnFrames(animations.attack, [animations.move, animations.idle]) ? 'attack' : moving ? 'move' : 'idle';
    let since = this.now - view.born;
    if (hurtFor < HURT_MS && hitOwn) { name = 'hit'; since = hurtFor; }
    const animation = animations[name] ?? animations.idle ?? animations.move;
    const rate = name === 'move' ? moveRate(speed, info.speed) : 1;
    // walking pictures of the pack follow the DISTANCE walked; the others play by the clock
    const index = animation ? (name === 'move' && walk.own ? frameByPhase(animation, sd.phase) : name === 'idle' && !animations.idle ? animation.frames[0]! : frameAt(animation, since * rate)) : 0;
    const frame = frameName(index, enemy.type);
    const scale = sideScale(bodyHeightOf(spec.body), enemy.type);
    const anchor = spec.anchor ?? DEFAULT_FOOT;
    const flip = needsFlip(spec.facing, dir);
    const rig = rigOn ? this.rigDrawFor(enemy.type, enemy.type, walk, sd.phase, sd.rigAmount) : undefined;
    const placed = side.place(sd.parts, {
      textureKey: this.family.textureKey, frame, x: point.x, y: point.y, scale, flip, anchor, radius: info.radius, tr, alpha: 1, bias: 0,
    }, rig);
    // a boss in its rush leaves three faint copies of itself where it was a moment ago
    if (isBoss(enemy.type) && enemy.bossPhase === 'charge' && !this.reduced) {
      if (!sd.trailLive) { sd.trailX.fill(point.x); sd.trailY.fill(point.y); sd.trailAt = this.now; sd.trailLive = true; }
      else if (this.now - sd.trailAt >= 45) {
        sd.trailX[2] = sd.trailX[1]!; sd.trailY[2] = sd.trailY[1]!; sd.trailX[1] = sd.trailX[0]!; sd.trailY[1] = sd.trailY[0]!;
        sd.trailX[0] = point.x; sd.trailY[0] = point.y; sd.trailAt = this.now;
      }
      sd.ghosts ??= [0, 1, 2].map(() => this.scene.add.image(0, 0, this.family.textureKey, frame));
      sd.ghosts.forEach((ghost, i) => ghost.setTexture(this.family.textureKey, frame).setOrigin(anchor.x, anchor.y).setPosition(sd.trailX[i]!, sd.trailY[i]! + (placed.y - point.y)).setScale(placed.scaleX, placed.scaleY)
        .setRotation(placed.rotation).setAlpha(0.3 - i * 0.09).setDepth(sortDepth(point.y, -3 - i)).setVisible(true));
    } else if (sd.trailLive) {
      sd.trailLive = false;
      for (const ghost of sd.ghosts ?? []) ghost.setVisible(false);
    }
    this.drawEnemyExtras(enemy, point, state, point.y - VISUAL_HEIGHT[enemy.type] - (isBoss(enemy.type) ? 12 : 8));
  }

  /** An enemy seen from the side died where it stood: its picture falls over there (render/side-view.ts). */
  private spawnCorpse(type: EnemyType, x: number, y: number, view: EnemyView | undefined, boss: boolean): void {
    const spec = this.family.manifest.kinds?.[type];
    const side = this.side;
    if (!spec || !side) return;
    const info = ENEMY_TYPES[type];
    const dir: Dir = view?.side?.facing.dir ?? 1;
    const first = spec.animations.move?.frames[0] ?? spec.animations.idle?.frames[0] ?? 0;
    side.addCorpse(this.now, {
      key: this.family.textureKey, frame: frameName(first, type), frameOf: (index) => frameName(index, type), die: spec.animations.die, others: [spec.animations.move, spec.animations.idle],
      x, y, scale: sideScale(bodyHeightOf(spec.body), type), flip: needsFlip(spec.facing, dir), dir, anchor: spec.anchor ?? DEFAULT_FOOT, radius: info.radius, params: paramsFor(type, spec.motion), boss, type,
    });
    const middle = y - VISUAL_HEIGHT[type] * 0.35;
    this.spawnFx(boss ? 'burst' : 'puff', x, middle, { scale: boss ? 2.4 : Math.max(0.8, info.radius / 14) });
    if (boss) for (const [ox, oy] of [[-26, -14], [24, 10], [-8, 26]] as const) this.spawnFx('puff', x + ox, middle + oy, { scale: 1.6 });
  }

  private updateEnemy(view: EnemyView, enemy: ShooterEnemy, spec: FamilyKind, state: ShooterState, alpha: number, deltaMs: number): void {
    if (view.side && this.side) { this.updateEnemySide(this.side, view, view.side, enemy, spec, state, alpha, deltaMs); return; }
    const info = ENEMY_TYPES[enemy.type];
    const point = this.enemyHistory.at(enemy.id, alpha) ?? enemy;
    const before = this.enemyHistory.previous(enemy.id);
    const now = this.enemyHistory.at(enemy.id, 1) ?? enemy;
    const dx = before ? now.x - before.x : 0;
    const dy = before ? now.y - before.y : 0;
    const speed = Math.sqrt(dx * dx + dy * dy) * TICK_RATE;
    const attacking = isAttacking(enemy, state);
    const shooter = rangedOf(enemy.type) !== undefined || enemy.type === 'gunner';
    let target = view.angle;
    if (attacking || shooter) {
      const tx = (attacking && state.base && enemy.aimAtBase ? state.base.x : state.player.x) - point.x;
      const ty = (attacking && state.base && enemy.aimAtBase ? state.base.y : state.player.y) - point.y;
      if (tx !== 0 || ty !== 0) target = Math.atan2(ty, tx);
    } else if (speed > 1) target = Math.atan2(dy, dx);
    view.angle = turnFor(view.angle, target, deltaMs, isBoss(enemy.type) ? 4 : 9);
    const scale = bodyScale(spec.body, info.radius);
    let name = attacking ? 'attack' : isMoving(speed) ? 'move' : 'idle';
    let since = this.now - view.born;
    const hurtFor = this.now - view.hurtAt;
    const hasHit = spec.animations.hit !== undefined;
    if (hurtFor < HURT_MS && hasHit) { name = 'hit'; since = hurtFor; }
    const animation = spec.animations[name] ?? spec.animations[fallbackFor(name).use ?? 'move'];
    const rate = name === 'move' ? moveRate(speed, info.speed) : 1;
    const index = animation ? (name === 'idle' && !spec.animations.idle ? animation.frames[0]! : frameAt(animation, since * rate)) : 0;
    const frame = frameName(index, enemy.type);
    view.img.setFrame(frame).setPosition(point.x, point.y).setRotation(view.angle).setScale(scale).setDepth(DEPTH.enemy + point.y / 10_000);
    const flash = !this.reduced && !hasHit && hurtFor < 80;
    view.flash.setVisible(flash);
    if (flash) view.flash.setFrame(frame).setPosition(point.x, point.y).setRotation(view.angle).setScale(scale).setDepth(DEPTH.enemy + point.y / 10_000 + 0.00001).setAlpha(flashAlpha(hurtFor));
    this.drawEnemyExtras(enemy, point, state, point.y - info.radius - (isBoss(enemy.type) ? 14 : 9));
  }

  private pooled(group: Phaser.GameObjects.Image[], index: number, textureKey: string, depth: number): Phaser.GameObjects.Image {
    let img = group[index];
    if (!img) { img = this.scene.add.image(0, 0, textureKey).setDepth(depth); group[index] = img; }
    return img;
  }

  private drawBullets(state: ShooterState, alpha: number): void {
    const lift = this.gunLift;
    state.bullets.forEach((bullet, index) => {
      const p = this.bulletHistory.at(bullet.id, alpha) ?? bullet;
      const kind = this.bulletKinds[this.kindOf(bullet)] ?? this.bulletKinds[0]!;
      const streak = kind.style === 'streak' || bullet.pierceLeft !== undefined;
      const img = this.pooled(this.bullets, index, kind.dotKey, DEPTH.bullet);
      img.setTexture(streak ? kind.streakKey : kind.dotKey).setVisible(true).setPosition(p.x, p.y - lift);
      if (lift > 0 && this.side && index < MAX_BULLET_SHADOWS) this.side.placeShadow((this.bulletShadows[index] ??= this.side.newShadow()), p.x, p.y, 6, 3, 0.25);
      if (streak) img.setOrigin(1, 0.5).setRotation(Math.atan2(bullet.vy, bullet.vx)).setScale(1);
      else img.setOrigin(0.5, 0.5).setRotation(0).setScale((BULLET_RADIUS * 2) / 12);
    });
    for (let i = state.bullets.length; i < this.bullets.length; i += 1) { this.bullets[i]?.setVisible(false); this.bulletShadows[i]?.setVisible(false); }
    state.enemyBullets.forEach((bullet, index) => {
      const p = this.enemyBulletHistory.at(bullet.id, alpha) ?? bullet;
      const img = this.pooled(this.enemyBullets, index, this.enemyKey, DEPTH.bullet);
      // an enemy's bullet flies at the height of its shooter's body (seen from the side)
      img.setVisible(true).setPosition(p.x, p.y - (this.sideFamily ? (this.enemyBulletLift.get(bullet.id) ?? UNKNOWN_SHOT_LIFT) : 0)).setScale((bullet.radius * 2) / 14);
      if (this.sideFamily && !this.seenEnemyBullets.has(bullet.id)) this.noteEnemyShot(bullet, state);
      if (this.sideFamily) this.seenEnemyBullets.set(bullet.id, this.frameCount);
    });
    for (let i = state.enemyBullets.length; i < this.enemyBullets.length; i += 1) this.enemyBullets[i]?.setVisible(false);
    if (this.sideFamily) for (const [id, seen] of this.seenEnemyBullets) if (seen !== this.frameCount) { this.seenEnemyBullets.delete(id); this.enemyBulletLift.delete(id); }
  }

  /** An enemy bullet has just appeared: the shooter nearest to it fired it. It kicks back and a muzzle flash shows where the bullet came out. */
  private noteEnemyShot(bullet: { id: number; x: number; y: number; vx: number; vy: number }, state: ShooterState): void {
    let best: EnemyView | undefined;
    let bestType: EnemyType | undefined;
    let bestDistance = 90;
    for (const enemy of state.enemies) {
      if (rangedOf(enemy.type) === undefined && enemy.type !== 'gunner') continue;
      const distance = Math.sqrt((enemy.x - bullet.x) ** 2 + (enemy.y - bullet.y) ** 2);
      const view = this.enemies.get(enemy.id);
      if (distance < bestDistance && view?.side) { best = view; bestType = enemy.type; bestDistance = distance; }
    }
    this.enemyBulletLift.set(bullet.id, bestType ? bodyLift(bestType) : UNKNOWN_SHOT_LIFT);
    const length = Math.sqrt(bullet.vx * bullet.vx + bullet.vy * bullet.vy) || 1;
    const sd = best?.side;
    if (sd) { sd.shotAt = this.now; sd.shotX = bullet.vx / length; sd.shotY = bullet.vy / length; }
    this.spawnFx('muzzle', bullet.x, bullet.y, { rotation: Math.atan2(bullet.vy, bullet.vx), scale: 0.8 });
  }

  private drawPickups(state: ShooterState): void {
    const sheet = this.pickupSheet;
    const spec = this.anim(sheet, 'idle');
    const scale = bodyScale(sheet.manifest.body, 10);
    const side = this.sidePickup ? this.side : undefined;
    state.pickups.forEach((pickup, index) => {
      const img = this.pooled(this.pickups, index, sheet.textureKey, DEPTH.pickup);
      const blinking = pickup.expiresTick - state.tick < 180 && Math.floor(state.tick / 8) % 2 === 0;
      if (side) {
        // seen from the side a pickup rests on the ground (its foot on the spot), floats a little, casts a shadow and is ordered by its foot
        const anchor = sheet.manifest.anchor ?? DEFAULT_FOOT;
        const float = this.reduced ? 0 : Math.sin(this.now / 280 + pickup.id) * 2;
        const shadow = (this.pickupShadows[index] ??= side.newShadow());
        img.setFrame(frameName(spec ? frameAt(spec, this.now) : 0)).setOrigin(anchor.x, anchor.y).setVisible(true).setPosition(pickup.x, pickup.y - 3 + float).setScale(scale).setAlpha(blinking ? 0.3 : 1).setDepth(sortDepth(pickup.y, -1));
        side.placeShadow(shadow, pickup.x, pickup.y + 1, 22, 9, blinking ? 0.12 : 0.34);
        return;
      }
      const anchor = sheet.manifest.anchor ?? { x: 0.5, y: 0.5 };
      img.setFrame(frameName(spec ? frameAt(spec, this.now) : 0)).setOrigin(anchor.x, anchor.y).setVisible(true).setPosition(pickup.x, pickup.y).setScale(scale).setAlpha(blinking ? 0.3 : 1);
    });
    for (let i = state.pickups.length; i < this.pickups.length; i += 1) { this.pickups[i]?.setVisible(false); this.pickupShadows[i]?.setVisible(false); }
  }

  private drawBase(state: ShooterState): void {
    const { base } = state;
    const img = this.baseImg;
    if (!base || !img) return;
    const sheet = this.base;
    const scale = bodyScale(sheet.manifest.body, baseSizeOf(this.level.base!));
    if (this.sideBase && this.side) { this.drawBaseSide(this.side, state, img, scale); return; }
    const bar = baseBar(base.hp, base.maxHp);
    let name = 'idle';
    let since = this.now;
    if (base.hp <= 0) { name = 'destroyed'; since = this.now - this.endStart(); }
    else if (this.now - this.baseHitAt < HIT_BASE_MS && this.anim(sheet, 'hit')) { name = 'hit'; since = this.now - this.baseHitAt; }
    else if (bar.low && this.anim(sheet, 'low')) name = 'low';
    const spec = this.anim(sheet, name) ?? this.anim(sheet, 'idle');
    const index = spec ? frameAt(spec, since) : 0;
    img.setFrame(frameName(index)).setPosition(base.x, base.y).setScale(scale);
  }

  /** The base seen from the side: the building stands on its square (the pack's `body` is the ground it occupies, `anchor` its centre) and
   * rises above it; it is ordered by the bottom edge of its square. It flashes white when hit, smokes under 30% and, when it falls, shows its
   * `destroyed` picture in a burst of dust and sparks. (The pack's own `hit` and `low` pictures are not used: the game makes those.) */
  private drawBaseSide(side: SideView, state: ShooterState, img: Phaser.GameObjects.Image, scale: number): void {
    const { base } = state;
    const shadow = this.baseShadow;
    const white = this.baseWhite;
    if (!base || !shadow || !white) return;
    const m = this.base.manifest;
    const size = baseSizeOf(this.level.base!);
    const anchor = m.anchor ?? { x: 0.5, y: 0.5 };
    const frameH = m.frame?.h ?? size;
    const down = base.hp <= 0;
    const name = down ? 'destroyed' : 'idle';
    const spec = this.anim(this.base, name) ?? this.anim(this.base, 'idle');
    const index = spec ? frameAt(spec, down ? this.now - this.endStart() : this.now) : 0;
    const frame = frameName(index);
    const depth = sortDepth(base.y + size / 2);
    const flash = this.reduced || down ? 0 : flashOf(this.now - this.baseHitAt);
    img.setFrame(frame).setPosition(base.x, base.y).setScale(scale).setDepth(depth);
    const whiteKey = flash > 0 ? side.silhouettes.get(this.base.textureKey, frame) : undefined;
    if (whiteKey) white.setTexture(whiteKey).setOrigin(anchor.x, anchor.y).setPosition(base.x, base.y).setScale(scale).setAlpha(flash).setDepth(depth + 1e-5).setVisible(true);
    else white.setVisible(false);
    side.placeShadow(shadow, base.x, base.y + size * 0.3, size * 1.3, size * 0.55, 0.34);
    const roofY = base.y - anchor.y * frameH * scale + frameH * scale * 0.14;
    if (down && !this.baseDown) {
      this.baseDown = true;
      for (const [ox, oy] of [[-0.3, -0.1], [0.28, 0.05], [0, 0.22], [-0.1, -0.3]] as const) this.spawnFx('puff', base.x + ox * size, base.y + oy * size, { scale: (1.6 * size) / 56 });
      for (const [ox, oy] of [[-0.35, 0], [0.35, -0.1], [0.05, 0.3], [-0.2, 0.25], [0.25, 0.2]] as const) this.spawnFx('spark', base.x + ox * size, base.y + oy * size, { scale: (1.4 * size) / 56 });
    } else if (!down && baseBar(base.hp, base.maxHp).low && this.now >= this.nextSmokeAt) {
      // smoke rises from the roof, now and then
      this.nextSmokeAt = this.now + 320;
      const sway = ((Math.floor(this.now / 320) * 37) % 11) - 5;
      this.spawnFx('smoke', base.x + sway * (size / 56) * 2, roofY, { scale: (1.1 * size) / 56 });
    }
  }

  // --- effects --------------------------------------------------------------------------------------------------------------------
  /** An effect from the effects pack (muzzle flash, spark, smoke, puff, burst) at a place. Skipped when 60 are already on screen. */
  private spawnFx(name: string, x: number, y: number, opts: { rotation?: number; scale?: number }): void {
    const spec = this.anim(this.fxSheet, name);
    if (!spec) return;
    this.addFx({ name, x, y, spec, textureKey: this.fxSheet.textureKey, rotation: opts.rotation ?? 0, scale: opts.scale ?? 1, fade: false });
  }

  /** An enemy dies: its `die` animation plays where it stood (or, with no such animation, it shrinks and fades), with a puff. */
  private spawnDeath(type: EnemyType, x: number, y: number, angle: number, boss: boolean): void {
    const spec = this.family.manifest.kinds?.[type];
    if (!spec) return;
    const info = ENEMY_TYPES[type];
    const die = spec.animations.die;
    this.addFx({
      name: 'die', x, y, spec: die, textureKey: this.family.textureKey, type, rotation: angle, scale: bodyScale(spec.body, info.radius), fade: die === undefined,
      anchor: spec.anchor,
    });
    this.spawnFx(boss ? 'burst' : 'puff', x, y, { scale: boss ? 2.4 : Math.max(0.8, info.radius / 14) });
    if (boss) for (const [ox, oy] of [[-26, -14], [24, 10], [-8, 26]] as const) this.spawnFx('puff', x + ox, y + oy, { scale: 1.6 });
  }

  private addFx(input: { name: string; x: number; y: number; spec: AnimationSpec | undefined; textureKey: string; type?: EnemyType | undefined; rotation: number; scale: number; fade: boolean; anchor?: { x: number; y: number } | undefined }): void {
    let slot = this.fx.find((fx) => !fx.img.visible);
    if (!slot) {
      if (this.fx.length >= MAX_FX) return;
      const img = this.scene.add.image(0, 0, input.textureKey, '0').setDepth(DEPTH.fx);
      slot = { img, name: '', start: 0, spec: undefined, textureKey: '', fade: false, rotation: 0, baseScale: 1 };
      this.fx.push(slot);
    }
    const anchor = input.anchor ?? { x: 0.5, y: 0.5 };
    const first = input.spec ? frameName(input.spec.frames[0]!, input.type) : '__BASE';
    slot.img.setTexture(input.textureKey, first).setOrigin(anchor.x, anchor.y).setPosition(input.x, input.y).setRotation(input.rotation).setScale(input.scale).setAlpha(1).setVisible(true);
    slot.name = input.name; slot.start = this.now; slot.spec = input.spec; slot.textureKey = input.textureKey; slot.type = input.type; slot.fade = input.fade; slot.rotation = input.rotation; slot.baseScale = input.scale;
  }

  private updateFx(): void {
    for (const fx of this.fx) {
      if (!fx.img.visible) continue;
      const age = this.now - fx.start;
      if (fx.spec) {
        if (age >= durationOf(fx.spec) + 120) { fx.img.setVisible(false); continue; }
        fx.img.setFrame(frameName(frameAt(fx.spec, age), fx.type));
        if (fx.name === 'die') fx.img.setAlpha(age > durationOf(fx.spec) ? Math.max(0, 1 - (age - durationOf(fx.spec)) / 120) : 1);
      } else {
        // no `die` animation: shrink and fade over 0.4 s
        const t = Math.min(1, age / 400);
        fx.img.setScale(fx.baseScale * (1 - 0.6 * t)).setAlpha(1 - t);
        if (t >= 1) fx.img.setVisible(false);
      }
    }
  }

  private drawAmbient(): void {
    if (this.ambient === 'none') return;
    this.specks.forEach((speck, index) => {
      const s = ambientSpeck(this.ambient, index, this.reduced ? 0 : this.now, this.level.seed);
      const light = this.ambient === 'snow' ? 0xffffff : this.ambient === 'fireflies' ? 0xf0ff80 : this.ambient === 'sparks' ? 0x9be8ff : 0xe6d2a0;
      speck.setPosition(s.x, s.y).setSize(s.size, s.size).setFillStyle(light, s.alpha);
    });
  }
}
