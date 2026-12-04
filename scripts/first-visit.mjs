/**
 * First-time visitor walkthrough, for the weekly check.
 *
 * A brand-new player on a phone (no save): opens the app, makes a player,
 * looks at Home (the World of C.H.A.O.S. map), walks with the joystick, walks to the Bot Tower and
 * plays a few moves against the first bot, opens the Quest Board, Party Arena,
 * Puzzle Cave and Chaos Carnival, and comes back Home. Saves a screenshot of every
 * step and a report of anything that went wrong (page errors, blank screens,
 * steps that could not be found, slow screens).
 *
 *   node scripts/first-visit.mjs [url=http://localhost:5174] [outDir=first-visit]
 *
 * Needs Playwright (set PLAYWRIGHT=/path/to/playwright/index.mjs if it is not
 * installed in the repo). Writes <outDir>/report.json and <outDir>/NN-step.png.
 */
import { mkdirSync, writeFileSync } from 'node:fs';

const URL_ = process.argv[2] ?? 'http://localhost:5174';
const OUT = process.argv[3] ?? 'first-visit';
const pw = await import(process.env.PLAYWRIGHT ?? 'playwright');
const { chromium } = pw.default ?? pw;
mkdirSync(OUT, { recursive: true });

const report = { url: URL_, date: new Date().toISOString(), steps: [], errors: [], console: [] };
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
const page = await ctx.newPage();
page.on('pageerror', (e) => report.errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') report.console.push(m.text().slice(0, 200)); });

let n = 0;
async function step(name, fn) {
  const t0 = Date.now();
  let ok = true, note = '';
  try { await fn(); } catch (e) { ok = false; note = String(e).split('\n')[0].slice(0, 200); }
  await page.waitForTimeout(250);
  const text = (await page.locator('body').innerText().catch(() => '')).trim();
  const file = `${String(++n).padStart(2, '0')}-${name.replace(/\W+/g, '-').toLowerCase()}.png`;
  await page.screenshot({ path: `${OUT}/${file}` }).catch(() => {});
  report.steps.push({ step: name, ok, ms: Date.now() - t0, blank: text.length < 20, words: text.split(/\s+/).length, screenshot: file, note, firstText: text.slice(0, 160).replace(/\s+/g, ' ') });
}

/** Go into a place from the map's "All places" list (the map itself is tested by walking, below). */
const place = async (name) => {
  const list = page.locator('details.all-places');
  if (!(await list.evaluate((d) => d.open))) await list.locator('summary').click();
  await list.getByRole('button', { name: new RegExp(`^(\\S+\\s*)?${name}`) }).first().click();
};
/** Tap a tile on the map (it must be on screen). The 3D town says where a tile is on the page; the flat map is a grid. */
const tapTile = async (x, y) => {
  const at = await page.evaluate(([x, y]) => document.querySelector('canvas.town3d-canvas')?.__town3d?.project(x + 0.5, 0.3, y + 0.5) ?? null, [x, y]);
  if (at) return page.mouse.click(at.x, at.y);
  const bb = await page.locator('svg.world-map').boundingBox();
  await page.mouse.click(bb.x + (x + 0.5) * (bb.width / 16), bb.y + (y + 0.5) * (bb.height / 24));
};
const home = async () => {
  const b = page.getByRole('button', { name: /^(Home|Back)$/ }).first();
  await b.scrollIntoViewIfNeeded({ timeout: 5000 });
  await b.click({ timeout: 8000 });
  // Owner, 2026-12-04: the player-number question comes after the first finished game. Say "Not now" if it shows.
  const ask = page.locator('.number-modal');
  if (await ask.waitFor({ timeout: 1500 }).then(() => true).catch(() => false)) await ask.getByRole('button', { name: 'Not now' }).click();
};

await step('open the app', async () => { await page.goto(URL_); await page.waitForLoadState('networkidle'); });
await step('make a player', async () => { await page.getByLabel('Nickname').fill('Newbie'); await page.getByText("Let's go!").click(); });
await step('placement question (say new to chess)', async () => {
  // Owner, 2026-11-20: a brand-new player is asked once whether they know chess (a placement test). A first visitor is new.
  const ask = page.getByText("I'm new to chess");
  if (await ask.waitFor({ timeout: 3000 }).then(() => true).catch(() => false)) await ask.click();
});
await step('player number question (say not now)', async () => {
  // Owner, 2026-11-18: new players are asked once for a player number. Since 2026-12-04 it waits for the first
  // finished game, so a first visitor should not see it here; if it does show, say no.
  const ask = page.locator('.number-modal');
  if (await ask.waitFor({ timeout: 3000 }).then(() => true).catch(() => false)) await ask.getByRole('button', { name: 'Not now' }).click();
});
await step('home screen', async () => { await page.locator('.world-view').waitFor({ timeout: 5000 }); });
await step('walk with the joystick', async () => {
  // Owner, 2026-11-27: a joystick on the map. Hold it to one side and the hero keeps walking; let go and it stops.
  const hero = () => page.locator('.world-view').evaluate((v) => v.dataset.hero);
  const joy = await page.locator('.joystick').boundingBox();
  if (!joy) throw new Error('no joystick on the map');
  const cx = joy.x + joy.width / 2, cy = joy.y + joy.height / 2;
  const hold = async (dx, dy, ms) => {
    await page.mouse.move(cx, cy); await page.mouse.down(); await page.mouse.move(cx + dx, cy + dy, { steps: 4 });
    await page.waitForTimeout(ms); await page.mouse.up();
  };
  const start = await hero();
  let way = null;
  for (const [dx, dy] of [[-40, 0], [40, 0], [0, 40], [0, -40]]) {
    await hold(dx, dy, 500);
    if ((await hero()) !== start) { way = [dx, dy]; break; }
  }
  const moved = await hero();
  if (!way) throw new Error('the hero did not move with the joystick');
  await page.waitForTimeout(400);
  if ((await hero()) !== moved) throw new Error('the hero kept walking after letting go');
  // Walk back with the arrow keys (one step a press), so the next steps find the map where they expect it. A slow
  // (software) 3D renderer can stretch a short joystick push into a few steps, so the joystick can't be counted on for this.
  const key = { '-40,0': 'ArrowRight', '40,0': 'ArrowLeft', '0,40': 'ArrowUp', '0,-40': 'ArrowDown' }[way.join(',')];
  const back = { ArrowRight: 'ArrowLeft', ArrowLeft: 'ArrowRight', ArrowUp: 'ArrowDown', ArrowDown: 'ArrowUp' };
  const at = (s) => s.split(',').map(Number);
  const [sx, sy] = at(start), [mx, my] = at(moved);
  const sign = Math.sign(mx - sx + my - sy);
  for (let i = 0; i < 30 && (await hero()) !== start; i++) {
    const [hx, hy] = at(await hero());
    await page.keyboard.press(Math.sign(hx - sx + hy - sy) === sign ? key : back[key]);
    await page.waitForTimeout(120);
  }
  if ((await hero()) !== start) throw new Error('could not walk back with the joystick');
});
await step('walk to the quest board', async () => {
  // Owner, 2026-11-22: the main screen is a map to walk around. Tap the Quest Board (daily missions), then go in.
  await tapTile(11, 8);
  await page.getByRole('button', { name: 'Go in', exact: true }).click({ timeout: 5000 });
  await page.locator('.quest-modal').waitFor({ timeout: 3000 });
});
await step('back to the map', async () => { await page.getByText('Back to the map', { exact: true }).click(); });
await step('open the bot path', async () => { await place('Bot Tower'); await page.getByText('The Bot Path').waitFor({ timeout: 5000 }); });
await step('pick the first bot', async () => { await page.locator('.path-info').first().click(); });
await step('start as white', async () => { await page.getByText(/White \(move first\)/).click(); await page.waitForSelector('.board-wrap .board, .board-wrap canvas.board3d-canvas'); });
await step('play three moves', async () => {
  for (let k = 0; k < 3; k++) {
    await page.waitForFunction(() => /Your move/.test(document.body.innerText) || document.querySelector('.result-card'), null, { timeout: 20000 });
    const before = await page.locator('.moves .mv').count();
    let moved = false;
    // Squares and where to tap them, on the 3D board (owner, 2026-11-29) or the flat one.
    const squares = () => page.evaluate(() => {
      const gl = document.querySelector('canvas.board3d-canvas');
      if (gl && gl.__board3d) return gl.__board3d.squares().map((s) => ({ ...s, target: gl.__board3d.targetSquares().includes(s.sq) }));
      return [...document.querySelectorAll('[data-square]')].map((e) => { const r = e.getBoundingClientRect(); return { sq: +e.getAttribute('data-square'), x: r.x + r.width / 2, y: r.y + r.height / 2, target: false }; });
    });
    for (const s of await squares()) {
      await page.mouse.click(s.x, s.y);
      await page.waitForTimeout(60);
      const gl = (await squares()).find((q) => q.target);
      if (gl) { await page.mouse.click(gl.x, gl.y); moved = true; break; }
      const t = await page.$$('.target-dot, .target-ring');
      if (t.length) { const bb = await t[0].boundingBox(); await page.mouse.click(bb.x + bb.width / 2, bb.y + bb.height / 2); moved = true; break; }
    }
    if (!moved) throw new Error('could not find a move to tap');
    await page.waitForFunction((b) => document.querySelectorAll('.moves .mv').length > b + 1 || document.querySelector('.result-card'), before, { timeout: 20000 });
  }
});
await step('back home from a game', async () => { await home(); await page.locator('.world-view').waitFor({ timeout: 5000 }); });
await step('party match setup', async () => { await place('Party Arena'); await page.waitForTimeout(1500); });
await step('home again', async () => { await home(); });
await step('puzzles', async () => { await place('Puzzle Cave'); await page.getByRole('heading', { name: 'Puzzles' }).waitFor({ timeout: 5000 }); });
await step('home again 2', async () => { await home(); });
await step('game modes', async () => { await place('Chaos Carnival'); await page.getByRole('heading', { name: 'Game modes' }).waitFor({ timeout: 5000 }); });
await step('home again 3', async () => { await home(); });
await step('settings', async () => { await page.getByText('⚙️ Settings').click(); });

report.ok = report.steps.every((s) => s.ok && !s.blank) && !report.errors.length;
writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
console.log(JSON.stringify({ ok: report.ok, failed: report.steps.filter((s) => !s.ok || s.blank).map((s) => `${s.step}: ${s.note || 'blank screen'}`), errors: report.errors }, null, 2));
await browser.close();
