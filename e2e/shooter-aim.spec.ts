import { expect, test, type FrameLocator, type Locator, type Page } from '@playwright/test';

// Stage 5E: aiming at enemies seen from the side (the pointer is over a body, the simulation lives on the ground), the puppet legs of a sprite with
// one picture, and walking pictures of a pack's own. Seen through the hidden HUD of the playground (&debug=hitbox publishes where the enemies are).
const HEIGHT: Record<string, number> = { runner: 56, swarmer: 38, spitter: 62, brute: 92, gunner: 130, crusher: 150 };
const KINDS = ['runner', 'brute', 'swarmer', 'spitter', 'gunner', 'crusher'];
const DISTANCES = [80, 200, 320];

interface Scene { page: Page; frame: FrameLocator; hud: Locator; canvas: Locator; errors: string[] }

async function open(page: Page, query: string): Promise<Scene> {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  await page.goto(`/?shooter=${query}`);
  const frame = page.frameLocator('iframe');
  const canvas = frame.locator('canvas');
  await expect(canvas).toBeVisible();
  const hud = frame.locator('#game-hud');
  await expect(hud).toContainText('Máu');
  await canvas.evaluate((element) => (element as HTMLCanvasElement).focus());
  return { page, frame, hud, canvas, errors };
}

const readEnemies = async (hud: Locator) => hud.evaluate((el) => {
  const at = el.getAttribute('data-enemy-at') ?? '';
  const hp = (el.getAttribute('data-enemy-hp') ?? '').split(';');
  return {
    player: (el.getAttribute('data-player-at') ?? '0,0').split(',').map(Number) as [number, number],
    life: Number(el.getAttribute('data-hp')),
    enemies: at.split(';').filter(Boolean).map((entry, i) => {
      const [type, xy] = entry.split(':') as [string, string];
      const [x, y] = xy.split(',').map(Number) as [number, number];
      return { type, x, y, hp: Number(hp[i]) };
    }),
  };
});

/** One try: the hero keeps `distance` px from the enemy, the pointer is kept in the middle of its body (as it is SEEN), and he fires for 2 s. True
 * when the enemy lost hit points or died. With `help` false the page ignores the aim help (&assist=off: the pointer is the aim, as before). */
async function trial(page: Page, kind: string, distance: number, help: boolean): Promise<boolean> {
  const s = await open(page, `art-aim-test&aimtest=${kind}&herohp=10&debug=hitbox${help ? '' : '&assist=off'}`);
  const box = (await s.canvas.boundingBox())!;
  const toPage = (x: number, y: number) => ({ x: box.x + (x / 960) * box.width, y: box.y + (y / 540) * box.height });
  const held = new Set<string>();
  const hold = async (key: string, on: boolean) => { if (on && !held.has(key)) { held.add(key); await page.keyboard.down(key); } else if (!on && held.has(key)) { held.delete(key); await page.keyboard.up(key); } };
  const start = Date.now();
  let steady = 0;
  let begun: { at: number; hp: number; count: number } | undefined;
  let result = false;
  while (Date.now() - start < 25_000) {
    const read = await readEnemies(s.hud);
    if (read.life <= 0) break;
    const target = read.enemies[0];
    if (!target) { if (begun) { result = true; break; } await page.waitForTimeout(30); continue; }
    const gap = target.x - read.player[0];
    await hold('d', gap > distance + 6);
    await hold('a', gap < distance - 6);
    const p = toPage(target.x, target.y - HEIGHT[kind]! / 2);
    await page.mouse.move(p.x, p.y);
    if (!begun) {
      steady = Math.abs(gap - distance) <= 12 ? steady + 1 : 0;
      if (steady >= 3) { begun = { at: Date.now(), hp: target.hp, count: read.enemies.length }; await page.mouse.down(); }
    } else {
      if (target.hp < begun.hp || read.enemies.length < begun.count) { result = true; break; }
      if (Date.now() - begun.at > 2000) break;
    }
    await page.waitForTimeout(25);
  }
  await page.mouse.up();
  await hold('d', false); await hold('a', false);
  expect(s.errors).toEqual([]);
  return result;
}

async function rate(page: Page, help: boolean): Promise<{ done: number; total: number; failed: string[] }> {
  let done = 0;
  const failed: string[] = [];
  for (const kind of KINDS) for (const distance of DISTANCES) {
    if (await trial(page, kind, distance, help)) done += 1; else failed.push(`${kind}@${distance}`);
  }
  return { done, total: KINDS.length * DISTANCES.length, failed };
}

test('aim help ON: the pointer in the middle of the body of every kind of enemy, at 80, 200 and 320 px, makes the shot land (at least 95%)', async ({ page }) => {
  test.setTimeout(600_000);
  const { done, total, failed } = await rate(page, true);
  console.log(`AIM help on: ${done}/${total} (${((100 * done) / total).toFixed(1)}%) failed: ${failed.join(', ') || 'none'}`);
  test.info().annotations.push({ type: 'rate', description: `${done}/${total}` });
  expect(done / total).toBeGreaterThanOrEqual(0.95);
});

test('aim help OFF (&assist=off, the pointer is the aim, as before Stage 5E): most shots pass over the enemies', async ({ page }) => {
  test.setTimeout(600_000);
  const { done, total, failed } = await rate(page, false);
  console.log(`AIM help off: ${done}/${total} (${((100 * done) / total).toFixed(1)}%) landed; missed: ${failed.join(', ') || 'none'}`);
  test.info().annotations.push({ type: 'rate', description: `${done}/${total}` });
  expect(done / total).toBeLessThan(0.5);
});

test('the positions of the enemies and the height of the gun are published only with &debug=hitbox', async ({ page }) => {
  const plain = await open(page, 'art-aim-test');
  await page.waitForTimeout(1200);
  for (const name of ['data-enemy-at', 'data-enemy-hp', 'data-gun-lift']) expect(await plain.hud.getAttribute(name), name).toBeNull();
  const debug = await open(page, 'art-aim-test&debug=hitbox');
  await expect(debug.hud).toHaveAttribute('data-enemy-at', /runner:\d+,\d+/, { timeout: 8000 });
  const lift = Number(await debug.hud.getAttribute('data-gun-lift'));
  expect(lift).toBeGreaterThan(20); // the test soldier holds his gun at the chest, above the ground
  expect(lift).toBeLessThan(50);
  // a hero or enemies seen from above keep the gun on the ground
  const above = await open(page, 'art-aim-test&hero=scout&family=bug&weapon=pistol&debug=hitbox');
  await expect(above.hud).toHaveAttribute('data-gun-lift', '0.0');
});

// What the game says about the hero's way of walking (&debug=hitbox): how much of the puppet legs shows (0 = one whole picture) and the frame shown.
const walkState = (hud: Locator) => hud.evaluate((el) => ({ rig: Number(el.getAttribute('data-hero-rig')), frame: el.getAttribute('data-hero-frame') ?? '' }));
async function pointRight(s: Scene) {
  const box = (await s.canvas.boundingBox())!;
  await s.page.mouse.move(box.x + box.width * 0.9, box.y + box.height * 0.5);
}

test('a sprite with one picture walks with puppet legs: they come in when he walks (the picture is cut in three) and go when he stops (one whole picture)', async ({ page }) => {
  test.setTimeout(90_000);
  const s = await open(page, 'art-aim-test&herohp=10&debug=hitbox'); // no enemy reaches him for several seconds: he walks alone
  await pointRight(s);
  await page.waitForTimeout(600);
  expect(await walkState(s.hud)).toEqual({ rig: 0, frame: '0' }); // standing: the whole picture, frame 0
  await page.keyboard.down('d');
  await expect.poll(async () => (await walkState(s.hud)).rig, { timeout: 4000 }).toBe(1);
  expect((await walkState(s.hud)).frame).toBe('rig:upper:0'); // the upper body of the cut picture (the legs are two more frames)
  await page.keyboard.up('d');
  await expect.poll(async () => (await walkState(s.hud)).rig, { timeout: 4000 }).toBe(0);
  expect((await walkState(s.hud)).frame).toBe('0');
  expect(s.errors).toEqual([]);
});

test('puppet legs ease in and out (never jump): the amount rises through the values between 0 and 1', async ({ page }) => {
  test.setTimeout(60_000);
  const s = await open(page, 'art-aim-test&herohp=10&debug=hitbox');
  await pointRight(s);
  await page.waitForTimeout(500);
  await page.keyboard.down('d');
  const seen = new Set<number>();
  for (let i = 0; i < 40; i += 1) { seen.add((await walkState(s.hud)).rig); await page.waitForTimeout(12); }
  await page.keyboard.up('d');
  expect([...seen].some((value) => value > 0.05 && value < 0.95)).toBe(true);
});

test('a pack with walking pictures of its own: no puppet legs, and its frames follow the distance walked (1, 2, 3, 4 in order), idle when he stops', async ({ page }) => {
  test.setTimeout(90_000);
  const s = await open(page, 'art-aim-test&hero=walker-test&herohp=10&debug=hitbox');
  await expect(s.hud).toHaveAttribute('data-art-fallbacks', '0');
  await expect(s.hud).toHaveAttribute('data-art-sources', /hero\/walker-test:png/);
  await pointRight(s);
  await page.waitForTimeout(600);
  expect(await walkState(s.hud)).toEqual({ rig: 0, frame: '0' });
  await page.keyboard.down('d');
  const frames: string[] = [];
  for (let i = 0; i < 60; i += 1) {
    const state = await walkState(s.hud);
    expect(state.rig).toBe(0); // the pack walks by itself
    if (frames.at(-1) !== state.frame) frames.push(state.frame);
    await page.waitForTimeout(20);
  }
  await page.keyboard.up('d');
  console.log(`walker frames seen: ${frames.join(' ')}`);
  expect(new Set(frames).size).toBeGreaterThanOrEqual(4);
  // every change goes to the next frame of the cycle 1 2 3 4 (the first reading may be 0, the idle frame, or any frame of the cycle)
  const walk = frames.filter((frame) => frame !== '0').map(Number);
  for (let i = 1; i < walk.length; i += 1) expect(walk[i]).toBe((walk[i - 1]! % 4) + 1);
  await expect.poll(async () => (await walkState(s.hud)).frame, { timeout: 4000 }).toBe('0');
  expect(s.errors).toEqual([]);
});

test('a hero with a fist draws it: the pack has a fist frame, and the level plays with no fallback', async ({ page }) => {
  const s = await open(page, 'art-aim-test&herohp=10');
  await expect(s.hud).toHaveAttribute('data-art-fallbacks', '0');
  await expect(s.hud).toHaveAttribute('data-art-sources', /hero\/trooper-test:png/);
  await page.waitForTimeout(1000);
  expect(s.errors).toEqual([]);
});
