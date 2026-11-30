// Makes six procedural PNG art packs for the "side" view (Stage 5C, 3/4 upright sprites like Enter the Gungeon). Plain Node, no library
// (zlib only). Run from apps/web:
//
//   node scripts/make-test-art-side.mjs
//
// Writes public/art/<kind>/<id>/{sheet.png,manifest.json} for hero/trooper-test, hero/walker-test, family/mutant-test, base/bunker-test, weapon/rifle-test and
// biome/test-side, and makes sure public/art/index.json lists them. Everything is deterministic (an integer hash, no Math.random), so a second
// run writes byte-identical files. Shapes are signed-distance functions turned into anti-aliased alpha.
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'art');
const ORIGIN = 'apps/web/scripts/make-test-art-side.mjs';

// --- PNG (8-bit RGBA, no interlace): signature, IHDR, one IDAT of filtered scanlines, IEND ---
const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (bytes) => { let c = 0xffffffff; for (const b of bytes) c = crcTable[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'ascii');
  Buffer.from(data).copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}
function encodePng(width, height, pixels) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 6;
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1) Buffer.from(pixels.subarray(y * width * 4, (y + 1) * width * 4)).copy(raw, y * (width * 4 + 1) + 1); // filter byte 0 = none
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

// --- deterministic random: an integer hash -> [0, 1) ---
const hash = (n) => { let h = Math.imul(n ^ (n >>> 16), 0x45d9f3b); h = Math.imul(h ^ (h >>> 16), 0x45d9f3b); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
const rnd = (a, b = 0, c = 0) => hash((Math.imul(a + 1, 73856093) ^ Math.imul(b + 7, 19349663) ^ Math.imul(c + 13, 83492791)) | 0);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// --- signed distance shapes: (x, y) -> distance in px (negative inside) ---
const circle = (cx, cy, r) => (x, y) => Math.hypot(x - cx, y - cy) - r;
const ellipse = (cx, cy, rx, ry) => (x, y) => {
  const px = x - cx, py = y - cy, k0 = Math.hypot(px / rx, py / ry), k1 = Math.hypot(px / (rx * rx), py / (ry * ry));
  return k1 < 1e-9 ? -Math.min(rx, ry) : (k0 * (k0 - 1)) / k1;
};
const rbox = (cx, cy, hw, hh, r = 0) => (x, y) => {
  const qx = Math.abs(x - cx) - hw + r, qy = Math.abs(y - cy) - hh + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
};
const limb = (x1, y1, x2, y2, r1, r2 = r1) => (x, y) => { // a segment with a round end at each side (the radius may taper)
  const dx = x2 - x1, dy = y2 - y1, t = clamp(((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy || 1), 0, 1);
  return Math.hypot(x - x1 - t * dx, y - y1 - t * dy) - (r1 + (r2 - r1) * t);
};
const poly = (p) => (x, y) => {
  let d = (x - p[0][0]) ** 2 + (y - p[0][1]) ** 2, s = 1;
  for (let i = 0, j = p.length - 1; i < p.length; j = i, i += 1) {
    const ex = p[j][0] - p[i][0], ey = p[j][1] - p[i][1], wx = x - p[i][0], wy = y - p[i][1];
    const t = clamp((wx * ex + wy * ey) / (ex * ex + ey * ey), 0, 1), bx = wx - ex * t, by = wy - ey * t;
    d = Math.min(d, bx * bx + by * by);
    const c1 = y >= p[i][1], c2 = y < p[j][1], c3 = ex * wy > ey * wx;
    if ((c1 && c2 && c3) || (!c1 && !c2 && !c3)) s = -s;
  }
  return s * Math.sqrt(d);
};
const union = (...fs) => (x, y) => { let d = Infinity; for (const f of fs) d = Math.min(d, f(x, y)); return d; };
const grow = (f, r) => (x, y) => f(x, y) - r;
const shift = (f, dx, dy) => (x, y) => f(x - dx, y - dy);
const not = (f) => (x, y) => -f(x, y);
const above = (yy) => (x, y) => y - yy; // the half plane above the line y = yy (inside where y < yy)
const rot = (f, cx, cy, a) => { const c = Math.cos(a), s = Math.sin(a); return (x, y) => f(cx + (x - cx) * c + (y - cy) * s, cy - (x - cx) * s + (y - cy) * c); }; // turn clockwise by a
const inter = (a, b) => (x, y) => Math.max(a(x, y), b(x, y));

// --- canvas and views ---
const OUT = [11, 18, 32];
const OW = 2; // outline width of the big sprites
const darken = (c) => c.map((v) => Math.round(v * 0.66));
const lighten = (c) => c.map((v) => Math.min(255, Math.round(v * 1.22 + 14)));
class Canvas {
  constructor(w, h) { this.w = w; this.h = h; this.px = new Uint8Array(w * h * 4); }
  view(ox, oy, w, h) { return new View(this, ox, oy, w, h); }
}
class View {
  constructor(cv, ox, oy, w, h) { this.cv = cv; this.ox = ox; this.oy = oy; this.w = w; this.h = h; this.ob = Math.round(0.92 * h); this.ty = 0; } // ob: the outer edge of the soles; ty: a vertical shift of everything drawn (the body bob)
  blend(x, y, [r, g, b], sa) { // "over" blend at a local pixel
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const px = this.cv.px, i = ((this.oy + y) * this.cv.w + this.ox + x) * 4, da = px[i + 3] / 255, oa = sa + da * (1 - sa);
    if (oa <= 0) return;
    px[i] = Math.round((r * sa + px[i] * da * (1 - sa)) / oa); px[i + 1] = Math.round((g * sa + px[i + 1] * da * (1 - sa)) / oa);
    px[i + 2] = Math.round((b * sa + px[i + 2] * da * (1 - sa)) / oa); px[i + 3] = Math.round(oa * 255);
  }
  set(x, y, [r, g, b]) { const i = ((this.oy + y) * this.cv.w + this.ox + x) * 4; this.cv.px.set([r, g, b, 255], i); }
  fill(sdf, c, alpha = 1, clip = null) { // anti-aliased: coverage = 0.5 - distance at the pixel centre
    for (let y = 0; y < this.h; y += 1) {
      for (let x = 0; x < this.w; x += 1) {
        let d = sdf(x + 0.5, y + 0.5 - this.ty);
        if (d > 0.5) continue;
        if (clip) d = Math.max(d, clip(x + 0.5, y + 0.5 - this.ty));
        const a = clamp(0.5 - d, 0, 1) * alpha;
        if (a > 0) this.blend(x, y, c, a);
      }
    }
  }
  // a shape with a dark outline and a light crescent (top left) and a dark crescent (bottom right) for 3 tones
  part(sdf, c, { ow = OW, sh = 3, out = OUT } = {}) {
    if (ow > 0) this.fill(grow(sdf, ow), out);
    this.fill(sdf, c);
    if (sh > 0) { this.fill(sdf, lighten(c), 1, not(shift(sdf, sh * 0.9, sh * 0.9))); this.fill(sdf, darken(c), 1, not(shift(sdf, -sh * 0.6, -sh))); }
  }
  flipH() { // mirror the whole view left-right
    const px = this.cv.px;
    for (let y = 0; y < this.h; y += 1) for (let x = 0; x < this.w >> 1; x += 1) {
      const a = ((this.oy + y) * this.cv.w + this.ox + x) * 4, b = ((this.oy + y) * this.cv.w + this.ox + this.w - 1 - x) * 4;
      for (let k = 0; k < 4; k += 1) { const t = px[a + k]; px[a + k] = px[b + k]; px[b + k] = t; }
    }
  }
}
// Walk pose of a leg: [dx, lift] = how far the foot moves forward (+x) and up. The body bob (g.ty) moves the hip, never the foot.
const walkPose = (frame, u) => [ // 0 idle, 1 contact (near leg forward), 2 passing, 3 contact (far leg forward), 4 passing; u = stride in px
  { bob: 0, far: [0, 0], near: [0, 0] }, { bob: 1, far: [-u, 0.15 * u], near: [u, 0] }, { bob: -1, far: [0.3 * u, 0.9 * u], near: [0, 0] },
  { bob: 1, far: [u, 0], near: [-u, 0.15 * u] }, { bob: -1, far: [0, 0], near: [0.3 * u, 0.9 * u] },
][frame];
// a leg that ends inside the foot drawn right after it
const leg = (g, x1, y1, x2, r, c, [dx, lift] = [0, 0]) => { const t = g.ty; g.ty = 0; g.part(limb(x1, y1 + t, x2 + dx, g.ob - OW - r - lift, r), c); g.ty = t; };
const foot = (g, cx, rx, ry, c, [dx, lift] = [0, 0]) => { const t = g.ty; g.ty = 0; g.part(ellipse(cx + dx, g.ob - OW - ry - lift, rx, ry), c, { sh: 2 }); g.ty = t; }; // its sole touches row ob - 1
const spike = (g, pts, c) => g.part(poly(pts), c, { ow: 1.5, sh: 1.5 });
const fistSpikes = (g, cx, cy, r, angles, len) => { for (const a of angles) { const t = (a * Math.PI) / 180, ux = Math.cos(t), uy = Math.sin(t), bx = cx + ux * (r - 2), by = cy + uy * (r - 2), w = len * 0.35; spike(g, [[bx - uy * w, by + ux * w], [cx + ux * (r + len), cy + uy * (r + len)], [bx + uy * w, by - ux * w]], BONE); } };
const eye = (g, x, y, r) => { g.fill(circle(x, y, r * 2.1), [255, 190, 60], 0.34); g.part(circle(x, y, r), [255, 232, 90], { ow: 1.2, sh: 0 }); g.fill(rbox(x + r * 0.25, y, r * 0.28, r * 0.75, 0.3), OUT); };
const claws = (g, x, y, n, s) => { for (let i = 0; i < n; i += 1) { const bx = x + (i - (n - 1) / 2) * s * 0.9; g.part(poly([[bx - s * 0.4, y], [bx + s * 0.4, y], [bx + s * 0.55, y + s * 1.9]]), BONE, { ow: 1, sh: 0 }); } };
const teeth = (g, x, y, n, s, dir = 1) => { for (let i = 0; i < n; i += 1) g.fill(poly([[x + i * s * 1.3, y], [x + i * s * 1.3 + s, y], [x + i * s * 1.3 + s / 2, y + dir * s * 1.3]]), [245, 240, 220]); };

// --- colours ---
const BONE = [236, 226, 192], ORANGE = [236, 140, 44], PURPLE = [118, 78, 150], GREEN = [92, 150, 74], METAL = [92, 102, 118], DARKMETAL = [56, 62, 74];

// ========== 1. hero/trooper-test and hero/walker-test: a soldier with a helmet, arms hanging, facing right, 96 x 128 (+ a fist area under the frames) ==========
const GLOVE = [88, 62, 46], BOOT = [60, 54, 50], SKIN = [236, 188, 140];
const TROOPER = { UNI: [78, 116, 98], PANT: [60, 82, 74], VEST: [160, 140, 98], HEL: [92, 124, 82], PACK: [120, 100, 72] };
const WALKER = { UNI: [62, 98, 160], PANT: [58, 66, 86], VEST: [182, 160, 108], HEL: [86, 112, 138], PACK: [104, 88, 70] };
function soldier(g, pal, p = walkPose(0, 8)) { // p: the walk pose (bob, and [dx, lift] of the far and the near leg); the arms swing against the legs
  const { UNI, PANT, VEST, HEL, PACK } = pal, swingFar = -0.5 * p.far[0], swingNear = -0.5 * p.near[0];
  const hero = (hx, [dx, lift], pc, bc) => { // one leg from the hip down: the legs are split at x = 48, a gap stays between the boots
    const t = g.ty, bx = hx + dx, by = g.ob - OW - 6 - lift;
    g.ty = 0; g.part(limb(hx, 90 + t, bx, by, 6), pc); g.part(rbox(bx + 2, by, 7, 6, 4), bc); g.ty = t;
  };
  g.ty = p.bob;
  g.part(limb(32, 64, 32 + swingFar, 85, 5.5), darken(UNI)); g.part(circle(32 + swingFar, 88, 4.6), darken(GLOVE), { sh: 1.5 }); // far arm, hanging, behind
  g.part(rbox(30, 76, 8, 15, 4), PACK); // backpack
  hero(36, p.far, darken(PANT), darken(BOOT)); hero(60, p.near, PANT, BOOT);
  g.part(rbox(48, 76, 19, 21, 11), UNI); // torso
  g.part(rbox(50, 72, 15, 12, 7), VEST, { ow: 1.2, sh: 2 }); g.part(rbox(48, 92, 19, 3.5, 1.5), [70, 52, 40], { ow: 1, sh: 0 }); g.fill(rbox(50, 92, 3, 2.5, 0.5), [230, 200, 80]); // vest, belt, buckle
  g.part(limb(63, 64, 63 + swingNear, 85, 6.2), UNI); g.part(circle(63 + swingNear, 89, 5), GLOVE, { sh: 2 }); // near arm, hanging; its shoulder is the chest-level hand point (66, 62)
  g.part(circle(53, 38, 19), SKIN, { sh: 3 }); g.part(circle(36, 46, 4), darken(SKIN), { ow: 1.2, sh: 0 }); // face and ear
  for (const ex of [60, 69]) { g.fill(ellipse(ex, 47, 3.2, 3.6), [255, 255, 255]); g.fill(circle(ex + 1, 47.5, 1.9), OUT); }
  g.fill(rbox(66, 55, 4, 0.9, 0.5), [140, 70, 60]); g.part(circle(73, 50, 2.4), darken(SKIN), { ow: 1, sh: 0 });
  g.part(inter(ellipse(50, 31, 25, 23), above(39)), HEL); // helmet dome
  g.part(rbox(51, 39, 26, 2.8, 1.5), darken(HEL), { ow: 1.2, sh: 0 }); g.fill(rbox(58, 22, 7, 2.2, 1), lighten(HEL)); g.fill(rbox(40, 32, 2.6, 5, 1.2), [214, 190, 90]); // brim, shine, badge
  g.ty = 0;
}
function gloveFist(cv, pal) { // a gloved fist from the side, facing right, 24 x 24 at (0, 130): the fingers curl round a handle at its centre (12, 12)
  const f = cv.view(0, 130, 24, 24), P = { ow: 1.3, sh: 1.5 };
  f.part(rbox(5.5, 12, 4.5, 6.5, 2), pal.UNI, P); // sleeve cuff
  f.part(rbox(13, 12, 8, 7.5, 3.5), GLOVE, P); // back of the hand
  for (let i = 0; i < 4; i += 1) f.part(rbox(18.5, 7.2 + i * 3.3, 3.2, 2, 1.5), lighten(GLOVE), { ow: 0.8, sh: 0 }); // curled fingers
  f.part(ellipse(12.5, 5.6, 6, 2.6), GLOVE, { ow: 1, sh: 1 }); // thumb over the top
}
function makeHero(id, pal, frames) {
  const cv = new Canvas(96 * frames, 160);
  for (let i = 0; i < frames; i += 1) soldier(cv.view(96 * i, 0, 96, 128), pal, frames === 1 ? undefined : walkPose(i, 8));
  gloveFist(cv, pal);
  const animations = frames === 1 ? { idle: { frames: [0], fps: 1, loop: true }, move: { frames: [0], fps: 1, loop: true } }
    : { idle: { frames: [0], fps: 1, loop: true }, move: { frames: [1, 2, 3, 4], fps: 8, loop: true } };
  return { cv, manifest: { ...head('hero', id), view: 'side', frame: { w: 96, h: 128 }, columns: frames, body: { height: 112 }, anchor: { x: 0.5, y: 0.92 }, facing: 'right',
    hand: { x: 66, y: 62 }, fist: { x: 0, y: 130, w: 24, h: 24 }, animations } };
}

// ========== 2. family/mutant-test: six mutants (spitter and swarmer look left) ==========
const SKIN_G = GREEN, SKIN_DK = [54, 100, 56];
function runner(g, p = walkPose(0, 0)) { // lean, tall, leans forward, spiky back, long claws; p: walk pose
  g.ty = p.bob;
  g.part(limb(17, 66, 3, 86, 4.5, 1.5), SKIN_DK); // tail
  spike(g, [[19, 36], [4, 26], [23, 50]], ORANGE); spike(g, [[17, 54], [1, 50], [20, 68]], ORANGE); spike(g, [[26, 22], [14, 10], [30, 36]], ORANGE);
  g.part(limb(36, 46, 46, 76, 4.5), SKIN_DK); claws(g, 46, 78, 3, 2.6); // far arm
  leg(g, 40, 82, 44, 6, SKIN_DK, p.far); foot(g, 46, 9, 4, SKIN_DK, p.far); // far leg
  leg(g, 30, 80, 26, 7, SKIN_G, p.near); foot(g, 27, 10, 4, SKIN_G, p.near); // near leg
  const torso = rot(ellipse(34, 58, 15, 28), 34, 58, 0.3);
  g.part(torso, SKIN_G); g.fill(rot(ellipse(40, 62, 8, 18), 34, 58, 0.3), PURPLE, 1, torso);
  g.part(ellipse(47, 27, 15, 12), SKIN_G); g.part(ellipse(59, 31, 9, 6), SKIN_G, { sh: 2 }); g.fill(rbox(58, 36, 8, 2, 1), [90, 20, 40]); teeth(g, 53, 35, 4, 2.2, 1);
  spike(g, [[36, 19], [38, 3], [44, 16]], ORANGE); spike(g, [[45, 14], [51, 4], [53, 14]], ORANGE);
  eye(g, 52, 23, 3.2);
  g.part(limb(41, 46, 54, 70, 5.5), SKIN_G); claws(g, 56, 73, 3, 3); // near arm
}
function swarmer(g) { // small, round, purple (drawn looking right and mirrored later)
  spike(g, [[14, 18], [9, 3], [22, 12]], ORANGE); spike(g, [[23, 12], [28, 3], [34, 11]], ORANGE); spike(g, [[33, 16], [43, 5], [42, 22]], ORANGE);
  foot(g, 18, 8, 5, SKIN_DK); foot(g, 37, 8, 5, SKIN_DK);
  g.part(ellipse(28, 38, 22, 24), PURPLE); g.fill(ellipse(34, 46, 13, 14), [176, 134, 196], 1, ellipse(28, 38, 22, 24));
  g.part(circle(16, 30, 3), ORANGE, { ow: 1, sh: 0 }); g.part(circle(20, 47, 2.5), ORANGE, { ow: 1, sh: 0 });
  g.part(limb(44, 46, 51, 55, 3.5), PURPLE, { sh: 1.5 }); claws(g, 52, 56, 3, 2);
  eye(g, 37, 30, 6.5); eye(g, 47, 36, 4.8);
  g.fill(ellipse(41, 48, 9, 4), [90, 20, 40]); teeth(g, 35, 46, 4, 2.4, 1);
}
function spitter(g, p = walkPose(0, 0)) { // bulging throat sac and an open mouth (drawn looking right and mirrored later); returns the muzzle
  g.ty = p.bob;
  g.part(limb(16, 86, 2, 98, 5, 1.5), SKIN_DK);
  leg(g, 30, 92, 28, 7, SKIN_DK, p.far); leg(g, 46, 92, 50, 7.5, PURPLE, p.near);
  g.part(ellipse(36, 80, 24, 28), PURPLE); g.fill(ellipse(40, 90, 14, 16), [172, 132, 190], 1, ellipse(36, 80, 24, 28));
  foot(g, 28, 10, 5, SKIN_DK, p.far); foot(g, 50, 10, 5, PURPLE, p.near); // the feet are in front of the belly
  g.part(limb(40, 62, 54, 36, 12, 9), PURPLE);
  g.part(circle(55, 52, 15), [244, 176, 64]); // the sac
  for (const k of [-8, -3, 2, 7]) g.fill(limb(55 + k - 5, 40, 55 + k + 3, 64, 0.8), [200, 100, 40], 0.8, circle(55, 52, 15));
  g.fill(ellipse(50, 46, 4, 6), [255, 245, 210], 0.7);
  g.part(ellipse(62, 26, 20, 13), PURPLE); g.part(ellipse(72, 33, 10, 6), [92, 22, 44], { ow: 1.5, sh: 0 });
  teeth(g, 66, 29, 5, 2.4, 1); teeth(g, 66, 38, 5, 2.4, -1);
  spike(g, [[48, 17], [44, 3], [56, 12]], ORANGE); spike(g, [[58, 13], [60, 3], [68, 12]], ORANGE);
  eye(g, 58, 22, 3.6);
  return { x: 80, y: 33 };
}
function brute(g, p = walkPose(0, 0)) { // wide and heavy, big fists
  const SK = [104, 140, 92];
  g.ty = p.bob;
  g.part(limb(84, 70, 95, 118, 14), darken(SK)); g.part(circle(96, 128, 17), darken(SK)); // far arm
  leg(g, 80, 118, 82, 15, darken(SK), p.far); foot(g, 84, 18, 9, darken(SK), p.far);
  leg(g, 46, 118, 44, 17, SK, p.near); foot(g, 44, 22, 9, SK, p.near);
  spike(g, [[26, 42], [13, 20], [40, 32]], BONE); spike(g, [[38, 29], [32, 6], [52, 24]], BONE); spike(g, [[50, 25], [52, 3.5], [64, 28]], BONE);
  g.part(ellipse(42, 52, 28, 28), darken(SK));
  const torso = ellipse(62, 86, 46, 48);
  g.part(torso, SK); g.fill(ellipse(76, 102, 26, 30), [226, 156, 76], 1, torso); g.fill(limb(60, 92, 92, 96, 1), [160, 100, 40], 0.7, torso);
  g.part(limb(78, 86, 100, 122, 15, 19), SK); g.part(circle(103, 130, 23), SK); fistSpikes(g, 103, 130, 23, [-165, -130, -95, -60], 11); // near arm
  g.part(ellipse(88, 48, 24, 20), SK); g.part(ellipse(96, 64, 17, 8), darken(SK), { sh: 2 }); g.fill(rbox(98, 62, 10, 1.6, 0.8), [90, 20, 40]);
  g.fill(poly([[88, 62], [90, 47], [95, 62]]), BONE); g.fill(poly([[100, 62], [104, 49], [108, 62]]), BONE);
  g.part(limb(84, 36, 108, 41, 3), darken(SK), { ow: 1, sh: 0 }); eye(g, 97, 43, 4);
}
function gunner(g) { // boss: big mutant with a gun mounted on its right arm; returns the muzzle
  const SK = [108, 76, 138];
  g.part(limb(60, 84, 48, 138, 14), darken(SK)); g.part(circle(46, 148, 15), darken(SK)); claws(g, 46, 158, 4, 4); // far (claw) arm
  leg(g, 86, 150, 88, 17, darken(SK)); foot(g, 90, 24, 10, darken(SK));
  leg(g, 56, 150, 52, 20, SK); foot(g, 50, 28, 10, SK);
  spike(g, [[34, 64], [12, 38], [50, 52]], ORANGE); spike(g, [[26, 104], [5, 88], [40, 90]], ORANGE); spike(g, [[40, 50], [30, 26], [58, 40]], ORANGE);
  g.part(ellipse(48, 74, 30, 30), darken(SK));
  const torso = ellipse(68, 108, 48, 56);
  g.part(torso, SK); g.fill(ellipse(82, 128, 28, 30), [172, 130, 192], 1, torso);
  g.part(rbox(76, 100, 30, 32, 12), METAL, { sh: 4 }); for (const [rx, ry] of [[56, 78], [96, 78], [56, 122], [96, 122]]) g.fill(circle(rx, ry, 2.4), ORANGE);
  g.fill(rbox(76, 100, 3, 24, 1), [236, 120, 40]);
  g.part(ellipse(92, 48, 26, 22), SK); g.part(ellipse(104, 62, 18, 8), darken(SK), { sh: 2 }); g.fill(rbox(104, 61, 12, 1.8, 0.9), [90, 20, 40]); teeth(g, 94, 60, 6, 2.6, -1);
  spike(g, [[76, 34], [70, 8], [88, 26]], BONE); spike(g, [[92, 27], [98, 2.5], [106, 28]], BONE); eye(g, 102, 44, 5);
  g.part(circle(104, 88, 22), METAL, { sh: 4 }); g.part(limb(104, 90, 116, 108, 15), SK); // shoulder plate and upper arm
  g.part(limb(126, 128, 98, 122, 3), [236, 200, 80], { ow: 1, sh: 0 }); g.part(circle(126, 128, 11), DARKMETAL, { sh: 3 }); // ammo drum and belt
  g.part(rbox(150, 99, 8, 3.6, 1), DARKMETAL, { ow: 1.5, sh: 1.5 }); g.part(rbox(150, 112, 8, 3.6, 1), DARKMETAL, { ow: 1.5, sh: 1.5 }); // two barrels
  g.part(rbox(132, 106, 22, 16, 5), METAL, { sh: 4 }); g.fill(rbox(132, 106, 20, 2.4, 1), ORANGE); g.fill(circle(150, 105, 3), [255, 220, 120], 0.9);
  g.part(circle(116, 108, 9), SK, { sh: 3 });
  return { x: 157, y: 99 };
}
function crusher(g) { // boss: huge, crest of spikes, glowing cracks, big spiked fists
  const SK = [132, 88, 80], LAVA = [255, 150, 40];
  g.part(limb(104, 100, 122, 162, 20), darken(SK)); g.part(circle(126, 176, 28), darken(SK)); // far arm
  leg(g, 112, 170, 114, 22, darken(SK)); foot(g, 116, 30, 12, darken(SK));
  leg(g, 68, 170, 64, 26, SK); foot(g, 62, 36, 13, SK);
  spike(g, [[38, 80], [10, 48], [62, 62]], BONE); spike(g, [[54, 58], [30, 16], [80, 48]], BONE); spike(g, [[76, 46], [74, 2], [100, 40]], BONE);
  g.part(ellipse(62, 90, 40, 40), darken(SK));
  const torso = ellipse(92, 126, 64, 70);
  g.part(torso, SK); g.fill(ellipse(110, 150, 34, 38), [150, 104, 100], 1, torso);
  for (const [a, b, c, d] of [[70, 84, 84, 116], [84, 116, 70, 146], [110, 100, 122, 132], [122, 132, 108, 170], [86, 150, 100, 176]]) g.fill(limb(a, b, c, d, 1.8), LAVA, 0.95, torso);
  g.part(circle(108, 110, 24), SK); spike(g, [[94, 98], [88, 78], [108, 90]], BONE); spike(g, [[110, 90], [116, 70], [126, 94]], BONE); // shoulder with spikes
  g.part(limb(108, 114, 150, 172, 24, 28), SK); g.part(circle(152, 184, 36), SK); fistSpikes(g, 152, 184, 36, [-165, -130, -95, -60], 16); // near arm
  g.part(ellipse(126, 64, 30, 24), SK); g.part(ellipse(138, 80, 20, 9), darken(SK), { sh: 2 }); g.fill(rbox(138, 79, 14, 2, 1), [90, 20, 40]);
  g.fill(poly([[126, 78], [129, 58], [136, 78]]), BONE); g.fill(poly([[142, 78], [146, 60], [151, 78]]), BONE);
  spike(g, [[110, 48], [112, 14], [128, 42]], BONE); spike(g, [[128, 42], [138, 10], [146, 46]], BONE);
  g.part(limb(120, 48, 146, 54, 3.5), darken(SK), { ow: 1, sh: 0 }); eye(g, 139, 59, 5.5);
  g.fill(limb(136, 190, 150, 200, 1.5), LAVA, 0.9, circle(152, 184, 36));
}
// [name, frame w, frame h, body height, facing in the picture, draw, stride]: a kind with a stride has a 4-frame walk (5 frames: idle + 4)
const KINDS = [
  ['runner', 72, 112, 100, 'right', runner, 8], ['swarmer', 56, 72, 64, 'left', swarmer], ['spitter', 88, 120, 108, 'left', spitter, 9],
  ['brute', 128, 168, 154, 'right', brute, 9], ['gunner', 160, 208, 192, 'right', gunner], ['crusher', 192, 240, 220, 'right', crusher],
];
function makeFamily() { // one column of blocks, stacked; a block is one row of frames
  const widest = Math.max(...KINDS.map(([, w, , , , , stride]) => w * (stride ? 5 : 1))), cv = new Canvas(widest, KINDS.reduce((sum, k) => sum + k[2], 0)), kinds = {};
  let y0 = 0;
  for (const [name, w, h, bodyH, facing, draw, stride] of KINDS) {
    const count = stride ? 5 : 1;
    let m;
    for (let i = 0; i < count; i += 1) {
      const g = cv.view(i * w, y0, w, h);
      m = draw(g, stride ? walkPose(i, stride) : undefined);
      if (facing === 'left') g.flipH(); // the whole cycle is mirrored
    }
    const anim = (frames, fps, loop) => ({ frames, fps, loop });
    const animations = stride ? { idle: anim([0], 1, true), move: anim([1, 2, 3, 4], 8, true), attack: anim([0], 1, false) } : { idle: anim([0], 1, true), move: anim([0], 1, true), attack: anim([0], 1, false) };
    kinds[name] = { frame: { w, h }, columns: count, offset: { x: 0, y: y0 }, body: { height: bodyH }, anchor: { x: 0.5, y: 0.92 }, facing, animations };
    if (m) kinds[name].muzzle = { x: Math.round(facing === 'left' ? w - m.x : m.x), y: m.y };
    y0 += h;
  }
  return { cv, manifest: { ...head('family', 'mutant-test'), view: 'side', kinds } };
}

// ========== 3. base/bunker-test: 2 frames of 240 x 240 (idle, destroyed) ==========
function bunker(g) {
  const CONC = [120, 128, 138], ROOF = [156, 162, 170];
  g.part(rbox(120, 158, 80, 76, 8), [118, 108, 90], { sh: 2 }); // the pad on the ground (the footprint)
  g.part(poly([[68, 94], [172, 94], [158, 46], [82, 46]]), [132, 140, 150]); // upper sloped block, rises above the footprint
  g.fill(poly([[68, 94], [82, 46], [90, 46], [78, 94]]), darken(CONC)); g.part(rbox(120, 72, 24, 5, 2), [24, 32, 44], { ow: 1.5, sh: 0 }); g.fill(rbox(120, 71, 22, 1, 0.5), [60, 120, 160]); // slit
  g.part(poly([[52, 152], [188, 152], [176, 92], [64, 92]]), ROOF, { sh: 3 }); // roof slab
  g.part(rbox(96, 120, 12, 8, 2), DARKMETAL, { ow: 1.5, sh: 2 }); g.part(rbox(150, 126, 9, 6, 2), DARKMETAL, { ow: 1.5, sh: 2 }); // hatches on the roof
  g.part(rbox(120, 192, 72, 42, 4), CONC, { sh: 3 }); // front wall
  for (const ly of [168, 184, 200, 216]) g.fill(rbox(120, ly, 71, 0.6, 0.3), darken(CONC), 0.8);
  for (const wx of [76, 164]) { g.part(rbox(wx, 178, 17, 10, 2), DARKMETAL, { ow: 1.5, sh: 0 }); g.fill(rbox(wx, 178, 14, 7, 1), [58, 110, 150]); g.fill(poly([[wx - 12, 184], [wx - 2, 171], [wx + 3, 171], [wx - 7, 184]]), [150, 200, 230], 0.7); }
  g.part(rbox(120, 208, 17, 26, 3), [74, 86, 70], { ow: 1.5, sh: 2 }); g.fill(circle(130, 210, 2), [230, 200, 80]); g.fill(rbox(120, 190, 12, 1, 0.5), darken([74, 86, 70])); // door
  g.part(rbox(120, 160, 70, 4, 1), darken(CONC), { ow: 1, sh: 0 }); // lintel
  for (const [sx, dir] of [[52, 1], [188, -1]]) for (let i = 0; i < 3; i += 1) g.part(ellipse(sx + dir * i * 10, 226 - (i % 2) * 6, 9, 5), [196, 170, 112], { ow: 1.5, sh: 1.5 }); // sandbags
  g.part(limb(182, 100, 186, 28, 1.8), METAL, { ow: 1, sh: 0 }); g.part(circle(186, 26, 3), [230, 60, 50], { ow: 1, sh: 0 }); g.fill(rbox(186, 46, 7, 1, 0.5), METAL); // antenna
  g.part(limb(130, 36, 172, 40, 4.5), DARKMETAL, { ow: 1.5, sh: 1.5 }); // turret barrel, then base and dome
  g.part(ellipse(120, 44, 22, 9), DARKMETAL, { sh: 2 }); g.part(inter(ellipse(120, 40, 15, 20), above(42)), METAL, { sh: 3 });
}
function ruins(g) { // same footprint: rubble, smoke and fire
  g.fill(ellipse(120, 158, 78, 74), [40, 36, 34], 0.92);
  g.part(ellipse(120, 192, 64, 34), [96, 92, 90], { sh: 3 });
  g.part(poly([[48, 226], [50, 196], [84, 206], [96, 230]]), [120, 126, 134], { ow: 1.5, sh: 2 }); g.part(poly([[160, 232], [168, 204], [196, 214], [196, 232]]), [104, 110, 118], { ow: 1.5, sh: 2 });
  for (let i = 0; i < 30; i += 1) { // chunks of concrete, more of them near the middle
    const a = rnd(i, 1) * Math.PI * 2, r = Math.sqrt(rnd(i, 2)), cx = 120 + Math.cos(a) * r * 68, cy = 186 + Math.sin(a) * r * 38, s = 6 + rnd(i, 3) * 10, g0 = 92 + Math.floor(rnd(i, 4) * 60);
    const pts = Array.from({ length: 5 }, (_, k) => { const t = (k / 5) * Math.PI * 2 + rnd(i, 5 + k); return [cx + Math.cos(t) * s * (0.7 + rnd(i, 10 + k) * 0.5), cy + Math.sin(t) * s * 0.7 * (0.7 + rnd(i, 20 + k) * 0.5)]; });
    g.part(poly(pts), [g0, g0 + 4, g0 + 10], { ow: 1.4, sh: 1.5 });
  }
  for (const [a, b, c, d] of [[70, 190, 92, 160], [150, 200, 176, 170], [118, 176, 124, 140]]) g.part(limb(a, b, c, d, 1.4), [140, 90, 60], { ow: 1, sh: 0 }); // rebar
  for (let i = 0; i < 7; i += 1) g.fill(circle(112 + i * 4 + rnd(i, 40) * 14, 150 - i * 15, 12 + i * 2.4), [66, 66, 74], 0.22 + (i % 3) * 0.08); // smoke trail upward
  for (const [fx, fy, s] of [[92, 184, 1], [146, 176, 0.9], [118, 168, 1.25], [70, 214, 0.7]]) { // flames
    g.fill(circle(fx, fy - 8 * s, 22 * s), [255, 120, 30], 0.2);
    g.part(poly([[fx - 13 * s, fy], [fx - 8 * s, fy - 20 * s], [fx - 2 * s, fy - 10 * s], [fx + 3 * s, fy - 32 * s], [fx + 9 * s, fy - 12 * s], [fx + 14 * s, fy - 20 * s], [fx + 14 * s, fy]]), [236, 100, 30], { ow: 0, sh: 0 });
    g.fill(poly([[fx - 7 * s, fy], [fx - 3 * s, fy - 14 * s], [fx + 2 * s, fy - 20 * s], [fx + 6 * s, fy - 8 * s], [fx + 8 * s, fy]]), [255, 214, 80]);
  }
}
function makeBase() {
  const cv = new Canvas(480, 240);
  bunker(cv.view(0, 0, 240, 240)); ruins(cv.view(240, 0, 240, 240));
  return { cv, manifest: { ...head('base', 'bunker-test'), view: 'side', frame: { w: 240, h: 240 }, columns: 2, body: { w: 160, h: 160 }, anchor: { x: 0.5, y: 0.65 }, overhang: 56,
    animations: { idle: { frames: [0], fps: 1, loop: true }, destroyed: { frames: [1], fps: 1, loop: false } } } };
}

// ========== 4. weapon/rifle-test: assault rifle pointing right, 96 x 48 ==========
function makeWeapon() {
  const cv = new Canvas(96, 48), g = cv.view(0, 0, 96, 48), WOOD = [104, 112, 76], P = { ow: 1.5, sh: 1.5 };
  g.part(poly([[2, 19], [22, 17], [25, 30], [8, 37], [2, 34]]), WOOD, P); // stock
  g.part(limb(30, 29, 38, 33, 1.2), DARKMETAL, { ow: 1, sh: 0 }); // trigger guard
  g.part(poly([[41, 27], [49, 27], [52, 44], [43, 45]]), DARKMETAL, P); // magazine
  g.part(poly([[19, 26], [30, 26], [29, 40], [21, 42]]), DARKMETAL, P); // pistol grip, around (24, 30)
  g.part(rbox(40, 22, 20, 6, 2), METAL, P); g.fill(rbox(40, 20, 17, 1, 0.5), lighten(METAL)); // receiver
  g.part(rbox(69, 22, 11, 4.6, 2), WOOD, P); // handguard
  g.part(rbox(85.5, 22, 8, 1.9, 0.4), DARKMETAL, { ow: 1.2, sh: 0 }); g.part(rbox(91, 22, 2.8, 3.2, 0.5), METAL, { ow: 1.2, sh: 0 }); // barrel and muzzle brake
  g.part(rbox(46, 14, 8, 2, 1), DARKMETAL, { ow: 1.2, sh: 0 }); g.fill(circle(51, 14, 1.1), [230, 70, 60]); g.part(poly([[84, 20], [86, 15], [88, 20]]), DARKMETAL, { ow: 1, sh: 0 }); // sights
  return { cv, manifest: { ...head('weapon', 'rifle-test'), view: 'side', frame: { w: 96, h: 48 }, columns: 1, animations: { idle: { frames: [0], fps: 1, loop: true }, fire: { frames: [0], fps: 1, loop: false } },
    grip: { x: 24, y: 30 }, muzzle: { x: 94, y: 22 }, bullet: { style: 'dot', color: '#ffd24a' }, icon: 0 } };
}

// ========== 5. biome/test-side: 2 seamless ground tiles, a seamless wall, a tree, a rock, a crate (256 x 224) ==========
const T = 64, TWO_PI = Math.PI * 2;
const FREQS = [[1, 0], [0, 1], [1, 1], [1, -1], [2, 1], [1, 2], [2, -1], [1, -2], [3, 0], [0, 3], [2, 2], [2, -2]]; // whole cycles over 64 px: periodic, and closed under a 90 degree turn
const field = (seed) => { // a smooth periodic field, about -1..1
  const ph = FREQS.map((_, i) => rnd(seed, i) * TWO_PI);
  return (x, y) => FREQS.reduce((s, [a, b], i) => s + Math.sin((TWO_PI * (a * x + b * y)) / T + ph[i]) / Math.hypot(a, b), 0) / 4;
};
const wd = (v, c) => ((((v - c + T / 2) % T) + T) % T) - T / 2; // distance on a wrapping axis
const wrapped = (f, cx, cy) => (x, y) => f(cx + wd(x, cx), cy + wd(y, cy)); // a shape that wraps around the tile edges
function groundTile(cv, tx, seed) {
  // The big colour field is mostly shared by both tiles (so any tile next to any other matches at the edges); a small part and all the details differ.
  const g = cv.view(tx, 0, T, T), v0 = field(5), v1 = field(seed), w0 = field(105), w1 = field(seed + 100), GRASS = [112, 138, 68], DIRT = [160, 134, 88];
  for (let y = 0; y < T; y += 1) for (let x = 0; x < T; x += 1) {
    const t = clamp(0.5 + 1.2 * (0.55 * w0(x, y) + 0.45 * w1(x, y)), 0, 1), n = (rnd(seed, x, y) - 0.5) * 12, k = 1 + 0.1 * (0.55 * v0(x, y) + 0.45 * v1(x, y));
    g.set(x, y, [0, 1, 2].map((c) => clamp(Math.round((GRASS[c] * (1 - t) + DIRT[c] * t) * k + n), 0, 255)));
  }
  // pebbles with flat shading (no light direction). Two sit ON the edges (the same in both tiles) and are drawn wrapped; the others stay inside.
  const pebbles = [[0, 20, 2.4], [40, 0, 2.2], ...Array.from({ length: 5 }, (_, i) => [10 + rnd(seed, i, 1) * 44, 10 + rnd(seed, i, 2) * 44, 2 + rnd(seed, i, 3) * 2.2])];
  for (const [cx, cy, rx] of pebbles) {
    const f = wrapped(ellipse(cx, cy, rx, rx * 0.75), cx, cy);
    g.fill(grow(f, 1), [72, 60, 46], 0.6); g.fill(f, [168, 158, 142]); g.fill(wrapped(ellipse(cx, cy, rx * 0.55, rx * 0.4), cx, cy), [200, 192, 176], 0.8);
  }
  for (let i = 0; i < 14; i += 1) { // little tufts of grass
    const cx = 8 + rnd(seed, i, 5) * 48, cy = 8 + rnd(seed, i, 6) * 48;
    for (const dx of [-2.2, 0, 2.2]) g.fill(wrapped(limb(cx + dx * 0.4, cy, cx + dx, cy - 3.6, 0.8, 0.3), cx, cy), [72, 104, 46]);
  }
}
function wallTile(cv, ox, oy) { // bricks 32 x 16, every second row shifted by half a brick: periodic over 64
  const g = cv.view(ox, oy, T, T), BRICK = [146, 92, 70];
  for (let y = 0; y < T; y += 1) for (let x = 0; x < T; x += 1) {
    const X = (x + 8) % T, Y = (y + 8) % T, row = Y >> 4, bx = (X + (row % 2) * 16) % 32, by = Y % 16, id = row * 2 + (((X + (row % 2) * 16) % T) >> 5); // phase 8: no brick edge on the tile border
    const tint = (rnd(id, 77) - 0.5) * 36, n = (rnd(9, x, y) - 0.5) * 14, k = by < 2 || bx < 2 ? 0 : by < 4 ? 14 : by > 13 ? -16 : bx > 29 ? -10 : 0;
    const c = by < 2 || bx < 2 ? [64 + n * 0.4, 60 + n * 0.4, 62 + n * 0.4] : [BRICK[0] + tint + n + k, BRICK[1] + tint * 0.6 + n + k, BRICK[2] + tint * 0.5 + n + k];
    g.set(x, y, c.map((v) => clamp(Math.round(v), 0, 255)));
  }
}
function makeBiome() {
  const cv = new Canvas(256, 224);
  groundTile(cv, 0, 11); groundTile(cv, 64, 23);
  const mean = (x0) => { const m = [0, 0, 0]; for (let y = 0; y < T; y += 1) for (let x = 0; x < T; x += 1) for (let c = 0; c < 3; c += 1) m[c] += cv.px[(y * cv.w + x0 + x) * 4 + c]; return m.map((v) => v / (T * T)); };
  const m0 = mean(0), m1 = mean(64); // both tiles get the same average colour (shifted by a whole number per channel)
  for (const [x0, m] of [[0, m0], [64, m1]]) for (let c = 0; c < 3; c += 1) { const d = Math.round((m0[c] + m1[c]) / 2 - m[c]); for (let y = 0; y < T; y += 1) for (let x = 0; x < T; x += 1) { const i = (y * cv.w + x0 + x) * 4 + c; cv.px[i] = clamp(cv.px[i] + d, 0, 255); } }
  wallTile(cv, 0, 64);
  // tree 48 x 80 at (0, 128); the foot is at 0.95 * 80 = 76
  const tree = cv.view(0, 128, 48, 80), CAN = [74, 138, 66], P = { ow: 1.5, sh: 2 };
  tree.fill(ellipse(24, 76, 18, 3.6), [0, 0, 0], 0.3);
  tree.part(poly([[15, 75], [20, 60], [21, 38], [28, 38], [29, 60], [34, 75]]), [118, 82, 52], P);
  const canopy = union(circle(24, 24, 18), circle(13, 34, 12.5), circle(35, 34, 12.5), circle(24, 40, 12));
  tree.part(canopy, CAN, { ow: 1.5, sh: 4 });
  for (const [x, y, r] of [[18, 17, 6], [30, 24, 5], [12, 33, 4.5], [26, 38, 5]]) tree.fill(circle(x, y, r), lighten(CAN), 0.55, canopy);
  for (const [x, y, r] of [[34, 38, 4], [20, 30, 3.5], [27, 14, 3]]) tree.fill(circle(x, y, r), darken(CAN), 0.5, canopy);
  // rock 36 x 26 at (64, 128); foot 0.85 * 26 = 22
  const rock = cv.view(64, 128, 36, 26), RK = [130, 130, 136];
  rock.fill(ellipse(18, 22, 16, 2.6), [0, 0, 0], 0.3);
  rock.part(poly([[3, 22], [2, 13], [9, 5], [20, 2], [30, 8], [34, 17], [32, 22]]), RK, P);
  rock.fill(limb(12, 8, 17, 15, 0.6), darken(RK), 0.9); rock.fill(limb(17, 15, 15, 20, 0.6), darken(RK), 0.9); rock.fill(ellipse(14, 9, 5, 2.2), lighten(RK), 0.8);
  // crate 34 x 34 at (112, 128); foot 0.9 * 34 = 30.6
  const crate = cv.view(112, 128, 34, 34), WOOD = [176, 128, 72];
  crate.fill(ellipse(18, 30.5, 15, 2.8), [0, 0, 0], 0.3);
  crate.part(poly([[27, 10], [32, 5], [32, 25], [27, 30]]), darken(WOOD), { ow: 1.4, sh: 0 });
  crate.part(poly([[3, 10], [8, 4], [32, 4], [27, 10]]), lighten(WOOD), { ow: 1.4, sh: 0 });
  crate.part(rbox(15, 20, 12, 10, 0.5), WOOD, { ow: 1.4, sh: 0 });
  crate.fill(limb(5, 12.5, 25, 27.5, 1), darken(WOOD)); crate.fill(limb(25, 12.5, 5, 27.5, 1), darken(WOOD));
  for (const [x, y] of [[5, 12.5], [25, 12.5], [5, 27.5], [25, 27.5]]) crate.fill(circle(x, y, 1.2), [230, 200, 120]);
  crate.fill(limb(9, 7, 28, 7, 0.4), darken(WOOD), 0.8);
  return { cv, manifest: { ...head('biome', 'test-side'), view: 'side', tiles: { count: 2, size: 64, offset: { x: 0, y: 0 } }, wall: { x: 0, y: 64, w: 64, h: 64 },
    props: [{ x: 0, y: 128, w: 48, h: 80, anchorY: 0.95 }, { x: 64, y: 128, w: 36, h: 26, anchorY: 0.85 }, { x: 112, y: 128, w: 34, h: 34, anchorY: 0.9 }], ambient: 'dust' } };
}

// ========== writing ==========
function head(kind, id) { return { version: 1, kind, id, source: 'png', license: 'procedural', author: '', origin: ORIGIN, sheet: 'sheet.png' }; }
const indexPath = join(root, 'index.json');
const index = existsSync(indexPath) ? JSON.parse(readFileSync(indexPath, 'utf8')) : [];
for (const pack of [makeHero('trooper-test', TROOPER, 1), makeHero('walker-test', WALKER, 5), makeFamily(), makeBase(), makeWeapon(), makeBiome()]) {
  const { kind, id } = pack.manifest, folder = join(root, kind, id), png = encodePng(pack.cv.w, pack.cv.h, pack.cv.px);
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'sheet.png'), png);
  writeFileSync(join(folder, 'manifest.json'), `${JSON.stringify(pack.manifest, null, 2)}\n`);
  if (!index.some((entry) => entry.kind === kind && entry.id === id)) index.push({ kind, id });
  console.log(`wrote ${kind}/${id}: sheet.png ${pack.cv.w}x${pack.cv.h} (${png.length} bytes) + manifest.json`);
}
writeFileSync(indexPath, `${JSON.stringify(index, null, 2)}\n`);
console.log(`updated ${indexPath} (${index.length} packs)`);
