import { expect, test, type Page } from '@playwright/test';

// Stage 5C: packs drawn from the side (pictures that stand upright and are only flipped), seen through the hidden HUD of the playground.
const ALL_SIDE = 'hero:side;family:side;base:side;weapon:side;biome:side;pickup:side'; // (the medkit is a real 3/4 picture since Stage 5D)

async function open(page: Page, query: string) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  await page.goto(`/?shooter=${query}`);
  const frame = page.frameLocator('iframe');
  await expect(frame.locator('canvas')).toBeVisible();
  const hud = frame.locator('#game-hud');
  await expect(hud).toContainText('Máu');
  return { frame, hud, errors, result: frame.locator('#game-result') };
}

test('art-side-test: the five packs seen from the side come through the page as PNG, with no fallback, and the HUD says so', async ({ page }) => {
  const { hud, errors } = await open(page, 'art-side-test');
  await expect(hud).toHaveAttribute('data-look', 'biome:test-side;hero:trooper-test;family:mutant-test;base:bunker-test;weapon:rifle-test');
  await expect(hud).toHaveAttribute('data-art-fallbacks', '0');
  await expect(hud).toHaveAttribute('data-views', ALL_SIDE);
  await expect(hud).toHaveAttribute('data-art-sources', /hero\/trooper-test:png/);
  await expect(hud).toHaveAttribute('data-art-sources', /family\/mutant-test:png/);
  await expect(hud).toHaveAttribute('data-art-sources', /base\/bunker-test:png/);
  await expect(hud).toHaveAttribute('data-art-sources', /weapon\/rifle-test:png/);
  await expect(hud).toHaveAttribute('data-art-sources', /biome\/test-side:png/);
  await expect(hud).toHaveAttribute('data-base-side', '72');
  expect(errors).toEqual([]);
});

test('the old ways are untouched: a level drawn by code says every pack is seen from above', async ({ page }) => {
  await page.route('**/art/index.json', (route) => route.fulfill({ status: 500, body: 'down' })); // the real pictures are left out
  const { hud } = await open(page, 'art-showcase');
  await expect(hud).toHaveAttribute('data-views', 'hero:topdown;family:topdown;base:topdown;weapon:topdown;biome:topdown;pickup:topdown');
  await expect(hud).not.toHaveAttribute('data-debug', /.*/);
});

test('the two ways mix in one level: the side hero and base with a family drawn from above', async ({ page }) => {
  const { hud, errors } = await open(page, 'art-side-test&family=bug');
  await expect(hud).toHaveAttribute('data-views', 'hero:side;family:topdown;base:side;weapon:side;biome:side;pickup:side');
  await expect(hud).toHaveAttribute('data-look', /family:bug/);
  expect(errors).toEqual([]);
});

test('&debug=hitbox shows data-debug on the hidden HUD (and only then)', async ({ page }) => {
  const plain = await open(page, 'art-side-test');
  expect(await plain.hud.getAttribute('data-debug')).toBeNull();
  const debug = await open(page, 'art-side-test&debug=hitbox');
  await expect(debug.hud).toHaveAttribute('data-debug', 'hitbox');
  expect(debug.errors).toEqual([]);
});

test('a side pack with no body.height is not used: it is drawn by code instead, counted, and the game runs', async ({ page }) => {
  await page.route('**/art/hero/trooper-test/manifest.json', async (route) => {
    const response = await route.fetch();
    const manifest = await response.json() as { body: Record<string, unknown> };
    manifest.body = { radius: 14 };
    await route.fulfill({ response, json: manifest });
  });
  const { hud, errors } = await open(page, 'art-side-test');
  await expect(hud).toHaveAttribute('data-art-fallbacks', '1');
  await expect(hud).toHaveAttribute('data-art-sources', /hero\/scout:procedural/); // (the pack of the id that was asked for is not there: the first drawn by code stands in)
  await expect(hud).toHaveAttribute('data-views', /^hero:topdown;family:side/);
  expect(errors).toEqual([]);
});

test('the walls have a front face (pixels): under every wall the ground is darker than further down, for a side scenery and for one drawn by code', async ({ page }) => {
  test.setTimeout(90_000);
  // luminance of a few pixels just under the bottom edge of the wall at (250, 190) 90 x 56 (bottom edge at y = 218), and of the ground below it
  const lum = (page2: Page, x: number, y: number) => page2.frameLocator('iframe').locator('canvas').evaluate((element, [px, py]) => {
    const data = (element as HTMLCanvasElement).getContext('2d')!.getImageData(Math.round(px! - 3), Math.round(py! - 1), 7, 3).data;
    let sum = 0;
    for (let i = 0; i < data.length; i += 4) sum += 0.3 * data[i]! + 0.59 * data[i + 1]! + 0.11 * data[i + 2]!;
    return sum / (data.length / 4);
  }, [x, y] as const);
  for (const query of ['art-side-test', 'pillars&biome=desert-ruins']) {
    await open(page, query);
    await page.waitForTimeout(3600); // the goal banner (3 s) covers the walls at first
    const block = query === 'pillars&biome=desert-ruins' ? { x: 300, y: 210, w: 70, h: 70 } : { x: 250, y: 190, w: 90, h: 56 };
    const bottom = block.y + block.h / 2;
    const front = await lum(page, block.x + 20, bottom + 8);
    const ground = await lum(page, block.x + 20, bottom + 40);
    expect(front, query).toBeLessThan(ground * 0.8);
  }
});

test('a game lost because the base fell, drawn from the side, still shows the result table and its reason after the base crumbles', async ({ page }) => {
  test.setTimeout(90_000);
  const { frame, hud, result } = await open(page, 'base-fall&hero=trooper-test&family=mutant-test&base=bunker-test&weapon=rifle-test&biome=test-side');
  await expect(hud).toHaveAttribute('data-views', ALL_SIDE);
  await expect(result).toBeVisible({ timeout: 40_000 });
  await expect(frame.locator('#result-title')).toHaveText('Game over');
  await expect(frame.locator('#result-detail')).toContainText('Căn cứ đã bị phá.');
  await expect(hud).toHaveAttribute('data-lost-by', 'base');
});

test('a game lost because the hero fell, drawn from the side, shows the result table and its reason', async ({ page }) => {
  test.setTimeout(90_000);
  const { frame, hud, result } = await open(page, 'art-side-test&herohp=1');
  await expect(result).toBeVisible({ timeout: 60_000 });
  await expect(frame.locator('#result-title')).toHaveText('Game over');
  await expect(frame.locator('#result-detail')).toContainText('Bạn đã bị hạ.');
  await expect(hud).toHaveAttribute('data-hp', '0');
});

test('a boss drawn from the side comes and the HUD says "Hạ boss"', async ({ page }) => {
  test.setTimeout(60_000);
  const { hud, errors } = await open(page, 'art-side-test&boss=crusher&waves=boss');
  await expect(hud).toContainText('Hạ boss');
  await expect(hud).toHaveAttribute('data-boss-max', /^\d+$/, { timeout: 25_000 });
  expect(errors).toEqual([]);
});

test('the hero is really drawn where the game says he is, standing on his hit circle (pixels, not only attributes)', async ({ page }) => {
  const { frame, hud } = await open(page, 'art-side-test');
  const canvas = frame.locator('canvas');
  await page.waitForTimeout(600);
  const [x, y] = ((await hud.getAttribute('data-player-at')) ?? '').split(',').map(Number);
  // the sprite has a dark outline (#0b1220): it must be above the feet (the sprite stands UP from the hit circle), and not far below them
  const outlined = (top: number, bottom: number) => canvas.evaluate((element, [bx, by, t, b]) => {
    const c = element as HTMLCanvasElement;
    const data = c.getContext('2d')!.getImageData(Math.round(bx! - 20), Math.round(by! + t!), 40, b! - t!).data;
    let count = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i]! < 40 && data[i + 1]! < 50 && data[i + 2]! < 70 && data[i + 3]! > 200) count += 1;
    return count;
  }, [x!, y!, top, bottom] as const);
  expect(await outlined(-70, -4)).toBeGreaterThan(40); // the body, above the feet
  expect(await outlined(24, 60)).toBe(0); // nothing of the hero far below the circle
});

test('the real pictures (Stage 5D): hero, family, base, five guns, medkit and the two sceneries come as PNG, seen from the side, with no fallback', async ({ page }) => {
  test.setTimeout(90_000);
  const guns = ['pistol', 'shotgun', 'piercing', 'rapid', 'heavy'];
  for (const [biome, hero, base, weapon] of [['dark-forest', 'scout', 'bunker', 'pistol'], ['desert-ruins', 'armor', 'outpost', 'heavy']] as const) {
    const { hud, errors } = await open(page, `art-showcase&biome=${biome}&hero=${hero}&family=mutant&base=${base}&weapon=${weapon}`);
    await expect(hud).toHaveAttribute('data-art-fallbacks', '0');
    await expect(hud).toHaveAttribute('data-views', ALL_SIDE);
    for (const part of [`biome/${biome}`, `hero/${hero}`, 'family/mutant', `base/${base}`, `weapon/${weapon}`, 'pickup/health']) {
      await expect(hud).toHaveAttribute('data-art-sources', new RegExp(`${part}:png`));
    }
    expect(errors, biome).toEqual([]);
  }
  for (const weapon of guns) {
    const { hud } = await open(page, `art-showcase&weapon=${weapon}`);
    await expect(hud).toHaveAttribute('data-art-sources', new RegExp(`weapon/${weapon}:png`));
    await expect(hud).toHaveAttribute('data-art-fallbacks', '0');
  }
});
