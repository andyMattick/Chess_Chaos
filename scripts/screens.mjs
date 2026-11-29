/**
 * Graphics check: screenshots of every main screen at one viewport.
 *
 *   node scripts/screens.mjs <url> <outDir> <width>x<height> [touch]
 *
 * Visits Home, the Bot Path, a game against a bot (after a move), a Party
 * match with cards and missions, an online room, a training game with tutor
 * alerts, the results card, and the Wardrobe (skins and landscapes). Also
 * measures every visible button and link: anything smaller than 40 px is
 * listed in <outDir>/report.json, with anything drawn over the board.
 * Needs Playwright (PLAYWRIGHT=/path/to/playwright/index.mjs) and, for the
 * online room, the room server (npm run server).
 */
import { mkdirSync, writeFileSync } from 'node:fs';

const URL_ = process.argv[2] ?? 'http://localhost:5174';
const OUT = process.argv[3] ?? 'screens';
const [W, H] = (process.argv[4] ?? '390x844').split('x').map(Number);
const touch = process.argv[5] !== 'mouse';
const pw = await import(process.env.PLAYWRIGHT ?? 'playwright');
const { chromium } = pw.default ?? pw;
mkdirSync(OUT, { recursive: true });

const report = { url: URL_, size: `${W}x${H}`, steps: [], errors: [] };
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ viewport: { width: W, height: H }, hasTouch: touch, isMobile: touch && W < 700 });
const page = await ctx.newPage();
page.on('pageerror', (e) => report.errors.push(String(e).slice(0, 300)));

let n = 0;
async function shot(name, fn) {
  let ok = true, note = '';
  try { await fn(); } catch (e) { ok = false; note = String(e).split('\n')[0].slice(0, 200); }
  await page.waitForTimeout(600);
  const file = `${String(++n).padStart(2, '0')}-${name.replace(/\W+/g, '-').toLowerCase()}.png`;
  await page.screenshot({ path: `${OUT}/${file}` }).catch(() => {});
  // Tap targets under 40 px, and anything (not part of the board) drawn over the board.
  const audit = await page.evaluate(() => {
    const small = [];
    for (const el of document.querySelectorAll('button, a, [role=button], summary, select, input')) {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      if (!r.width || !r.height || cs.visibility === 'hidden' || cs.display === 'none') continue;
      if (r.bottom < 0 || r.top > innerHeight) continue;
      if (Math.min(r.width, r.height) < 40) small.push(`${(el.getAttribute('aria-label') || el.textContent || el.tagName).trim().slice(0, 30)} ${Math.round(r.width)}x${Math.round(r.height)}`);
    }
    const board = document.querySelector('.board-wrap .board, .board-wrap .board3d-stage');
    const over = [];
    if (board) {
      const b = board.getBoundingClientRect();
      for (const el of document.querySelectorAll('button, .banner, .promo, .speech, .toast, .daily-toast')) {
        if (board.contains(el) || el.closest('.board3d')) continue;
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height) continue;
        const ix = Math.min(r.right, b.right) - Math.max(r.left, b.left), iy = Math.min(r.bottom, b.bottom) - Math.max(r.top, b.top);
        if (ix > 4 && iy > 4) over.push(`${(el.getAttribute('aria-label') || el.textContent || el.className).trim().slice(0, 30)}`);
      }
    }
    const smallText = [...document.querySelectorAll('body *')].filter((el) => el.children.length === 0 && el.textContent.trim() && el.getBoundingClientRect().height && parseFloat(getComputedStyle(el).fontSize) < 12).map((el) => el.textContent.trim().slice(0, 20)).slice(0, 10);
    return { small: small.slice(0, 30), over, smallText };
  }).catch(() => ({}));
  report.steps.push({ step: name, ok, note, screenshot: file, ...audit });
}

const place = async (name) => {
  const list = page.locator('details.all-places');
  if (!(await list.evaluate((d) => d.open))) await list.locator('summary').click();
  await list.getByRole('button', { name: new RegExp(`^(\\S+\\s*)?${name}`) }).first().click();
};
const home = async () => {
  const b = page.getByRole('button', { name: /^(Home|Back)$/ }).first();
  await b.scrollIntoViewIfNeeded({ timeout: 5000 });
  await b.click({ timeout: 8000 });
  await page.locator('svg.world-map').waitFor({ timeout: 8000 });
};
/** Board squares and the screen point to tap for each (works for the SVG and the 3D board). */
const squares = () => page.evaluate(() => {
  const gl = document.querySelector('canvas.board3d-canvas');
  if (gl && gl.__board3d) return gl.__board3d.squares();
  return [...document.querySelectorAll('[data-square]')].map((e) => { const r = e.getBoundingClientRect(); return { sq: +e.getAttribute('data-square'), x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
});
const targetsShown = () => page.evaluate(() => {
  const gl = document.querySelector('canvas.board3d-canvas');
  if (gl && gl.__board3d) return gl.__board3d.targets();
  return document.querySelectorAll('.target-dot, .target-ring').length;
});
async function playAMove() {
  await page.waitForFunction(() => /Your move/.test(document.body.innerText), null, { timeout: 30000 });
  for (const s of await squares()) {
    await page.mouse.click(s.x, s.y);
    await page.waitForTimeout(80);
    if (await targetsShown()) {
      const all = await squares();
      const t = await page.evaluate(() => {
        const gl = document.querySelector('canvas.board3d-canvas');
        if (gl && gl.__board3d) return gl.__board3d.targetSquares()[0];
        const el = document.querySelector('.target-dot, .target-ring'); const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
      });
      const p = typeof t === 'number' ? all.find((q) => q.sq === t) : t;
      await page.mouse.click(p.x, p.y);
      return;
    }
  }
  throw new Error('no move found');
}

await shot('first open', async () => { await page.goto(URL_); await page.waitForLoadState('networkidle'); });
await page.getByLabel('Nickname').fill('Pip').catch(() => {});
await page.getByText("Let's go!").click().catch(() => {});
for (const t of ["I'm new to chess"]) { const a = page.getByText(t); if (await a.waitFor({ timeout: 3000 }).then(() => true).catch(() => false)) await a.click(); }
{ const a = page.locator('.number-modal'); if (await a.waitFor({ timeout: 3000 }).then(() => true).catch(() => false)) await a.getByRole('button', { name: 'Not now' }).click(); }

await shot('home', async () => { await page.locator('svg.world-map').waitFor({ timeout: 8000 }); });
await shot('bot select', async () => { await place('Bot Tower'); await page.getByText('The Bot Path').waitFor({ timeout: 8000 }); });
await shot('game against a bot', async () => {
  await page.locator('.path-info').first().click();
  await page.getByText(/White \(move first\)/).click();
  await page.locator('.board-wrap').waitFor({ timeout: 8000 });
  await page.waitForTimeout(1200);
});
await shot('game after a move', async () => { await playAMove(); await page.waitForTimeout(800); });
await shot('bot answering', async () => { await page.waitForTimeout(1500); });
await shot('results', async () => {
  await page.getByRole('button', { name: 'Give up' }).click();
  await page.locator('.result-card').waitFor({ timeout: 8000 });
});
await page.keyboard.press('Escape').catch(() => {});
await shot('back home', async () => { await home(); });
await shot('party setup', async () => { await place('Party Arena'); await page.getByText("Let's party!").waitFor({ timeout: 8000 }); });
await shot('party match', async () => {
  await page.getByText("Let's party!").click();
  await page.locator('.board-wrap').waitFor({ timeout: 10000 });
  await page.waitForTimeout(1500);
});
await shot('party after a move', async () => { await playAMove(); await page.waitForTimeout(2500); });
await shot('home 2', async () => { await home(); });
await shot('training setup', async () => { await place('Training School'); await page.waitForTimeout(800); });
await shot('training game', async () => {
  await page.getByRole('button', { name: "Let's go!" }).click();
  await page.locator('.board-wrap').waitFor({ timeout: 10000 });
  await page.waitForTimeout(1200);
});
await shot('training after a move', async () => { await playAMove(); await page.waitForTimeout(3000); });
await shot('home 3', async () => { await home(); });
await shot('online room', async () => {
  await place('Harbour');
  await page.getByRole('button', { name: "I'll be White" }).click({ timeout: 8000 });
  await page.waitForTimeout(2000);
});
await shot('home 4', async () => { await page.getByRole('button', { name: 'Cancel' }).click({ timeout: 5000 }).catch(() => {}); await home(); });
await shot('wardrobe skins', async () => { await place('Wardrobe Shop'); await page.getByRole('heading', { name: 'Wardrobe' }).waitFor({ timeout: 8000 }); });
await shot('wardrobe landscapes', async () => { await page.getByRole('tab', { name: /Landscape/ }).click(); });

writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
console.log(JSON.stringify({ size: report.size, failed: report.steps.filter((s) => !s.ok).map((s) => `${s.step}: ${s.note}`), errors: report.errors.slice(0, 5) }, null, 2));
await browser.close();
