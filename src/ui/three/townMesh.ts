import { DISTRICTS, districtAt, doorOf, GATE_STEP, MAIN_STREET, SQUARE, wallBetween, WORLD_H, WORLD_W, type Place } from '../../content/world';
import { groundAt, type Tile, type World } from '../../systems/world';
import { hitPlane, rayAt } from './camera';
import { compose, hash, mixColor, rgb, type Mat4, type Vec3 } from './math';
import { MeshBuilder, type MeshData } from './mesh';
import type { Detail } from './theme3d';

/**
 * The town you walk around, in 3D (owner, 2026-11-29: "the world you walk
 * in is still 2d?" … "Trees. Clean it up too. It's very crowded"). Built
 * from the same data as the flat map (content/world.ts, systems/world.ts):
 * the walled parts of town, the paved square and main street, the houses,
 * the forest round the edge and the sea. Chunky toy shapes, like the board.
 *
 * Tile (x, y) covers x..x+1 and z = y..y+1; up is +y. Labels (names,
 * icons, badges) are drawn over the canvas by Town3D, not here.
 */
const C = rgb;
const INK = C('#2d2a3e');

/** Height of each place's walls (to the eaves) and its roof, for picking and labels. */
export function placeHeight(p: Place): number {
  if (p.id === 'tower') return 2.6;
  if (p.id === 'cave') return 1.3;
  if (p.id === 'quests') return 1.1;
  if (p.id === 'signpost') return 1.2;
  return 1.0 + Math.min(p.w, p.h) * 0.15 + 0.75;
}

function grassOf(x: number, y: number): Vec3 {
  const d = districtAt(x, y);
  const pair = d?.ground ?? ['#7fcf6b', '#77c763'];
  return C(pair[(x + y) % 2]);
}
const inRect = (r: { x: number; y: number; w: number; h: number }, x: number, y: number) => x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h;

/** The ground, walls, gates, houses, trees and water: one mesh that never changes while you walk. */
export function townMesh(world: World, places: Place[], d: Detail): MeshData {
  const b = new MeshBuilder();
  // ---- ground ----
  for (let y = 0; y < WORLD_H; y++) for (let x = 0; x < WORLD_W; x++) {
    const g = groundAt(world, { x, y });
    const tile: [number, number][] = [[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1]];
    if (g === 'water') {
      b.prism(tile, -0.6, -0.16, C((x + y) % 2 ? '#4aa8ff' : '#45a0f5'), C('#2f7fd0'));
      continue;
    }
    const paved = !districtAt(x, y) && (inRect(SQUARE, x, y) || inRect(MAIN_STREET, x, y));
    const shop = districtAt(x, y)?.paved;
    let top: Vec3;
    if (paved) top = C((x + y) % 2 ? '#e8dfcc' : '#e2d9c5');
    else if (g === 'road') top = C(shop ? '#d8cdb3' : '#e9d08f');
    else top = shop ? C((x + y) % 2 ? '#ddd3bd' : '#d5cbb4') : grassOf(x, y);
    b.prism(tile, -0.6, 0, top, mixColor(top, [0.35, 0.22, 0.1], 0.45));
    // A few flowers in the yards: small, and not many.
    if (g === 'flowers' && !paved) {
      const cols = ['#ff6fb5', '#ffffff', '#ffd23f', '#a77bff'];
      for (let i = 0; i < 3; i++) b.sphere(x + 0.25 + hash(x, y, i) * 0.5, 0.06, y + 0.25 + hash(y, x, i) * 0.5, 0.06, C(cols[(x + y + i) % 4]), 5);
    }
  }
  // The town sits on a chunky island in the sea.
  b.prism([[-0.2, -0.2], [WORLD_W + 0.2, -0.2], [WORLD_W + 0.2, WORLD_H - 1.6], [-0.2, WORLD_H - 1.6]], -1.6, -0.58, C('#8a6a44'), C('#7a5a38'));
  b.prism([[-30, -30], [WORLD_W + 30, -30], [WORLD_W + 30, WORLD_H + 30], [-30, WORLD_H + 30]], -0.9, -0.7, C('#3fa0e8'), C('#2f7fd0'));

  // ---- forest round the edge: spaced out, not a solid wall ----
  for (let y = 0; y < WORLD_H; y++) for (let x = 0; x < WORLD_W; x++) {
    if (groundAt(world, { x, y }) !== 'tree') continue;
    const r = hash(x * 7, y * 13);
    if (r < 0.28) continue; // a gap now and then
    tree(b, x + 0.5 + (hash(x, y, 3) - 0.5) * 0.3, y + 0.5 + (hash(y, x, 4) - 0.5) * 0.3, r, d);
  }

  // ---- low stone walls round each part of town, with pillars at the gates ----
  const stone = C('#d6cdb9'), cap = C('#e6dec9');
  const interior = (x: number, y: number) => x >= 1 && y >= 1 && x < WORLD_W - 1 && y < WORLD_H - 2;
  for (let y = 1; y < WORLD_H - 2; y++) for (let x = 1; x < WORLD_W - 1; x++) {
    if (interior(x + 1, y) && wallBetween({ x, y }, { x: x + 1, y })) { b.box(x + 1, 0.2, y + 0.5, 0.16, 0.4, 1.0, stone, cap); }
    if (interior(x, y + 1) && wallBetween({ x, y }, { x, y: y + 1 })) { b.box(x + 0.5, 0.2, y + 1, 1.0, 0.4, 0.16, stone, cap); }
  }
  for (const dist of DISTRICTS) {
    if (!places.some((p) => p.district === dist.id)) continue;
    for (const g of dist.gates) {
      const [dx, dy] = GATE_STEP[g.side];
      const ends: Vec3[] = dy ? [[g.x, 0, g.y + (dy > 0 ? 1 : 0)], [g.x + 1, 0, g.y + (dy > 0 ? 1 : 0)]] : [[g.x + (dx > 0 ? 1 : 0), 0, g.y], [g.x + (dx > 0 ? 1 : 0), 0, g.y + 1]];
      for (const e of ends) { b.box(e[0], 0.32, e[2], 0.24, 0.64, 0.24, cap, C('#f2ecdc')); }
    }
  }

  // ---- houses ----
  for (const p of places) house(b, p, d);

  // ---- signposts (the words are labels) ----
  for (const s of world.signposts) {
    b.box(s.x + 0.5, 0.6, s.y + 0.5, 0.1, 1.2, 0.1, C('#8a5a2b'));
    s.arms.forEach((a, i) => {
      const dir = a.dir === 'left' ? -1 : a.dir === 'right' ? 1 : 0;
      const yy = 1.05 - i * 0.24;
      b.box(s.x + 0.5 + dir * 0.32, yy, s.y + 0.5, dir ? 0.62 : 0.5, 0.18, 0.05, C(i % 2 ? '#c98b4b' : '#b77a3d'));
      if (dir) b.with(compose([s.x + 0.5 + dir * 0.66, yy, s.y + 0.5], 0, 1, 0, Math.PI / 4), () => b.box(0, 0, 0, 0.13, 0.13, 0.05, C(i % 2 ? '#c98b4b' : '#b77a3d')));
    });
  }
  return b.build();
}

/** A tree: leafy oaks, some pines, a few with apples or blossom (as on the flat map). */
function tree(b: MeshBuilder, x: number, z: number, r: number, d: Detail) {
  const kind = r < 0.62 ? 'oak' : r < 0.85 ? 'pine' : r < 0.94 ? 'apple' : 'blossom';
  const s = 0.85 + hash(x, z) * 0.4;
  b.cylinder(x, 0, z, 0.09 * s, 0.45 * s, C('#7a4a22'), 5, 0.07 * s);
  if (kind === 'pine') {
    for (let i = 0; i < 3; i++) b.cone(x, (0.3 + i * 0.32) * s, z, (0.48 - i * 0.12) * s, 0.55 * s, C(i % 2 ? '#2f7d4f' : '#3a8f5c'), d === 'low' ? 5 : 7);
    return;
  }
  const leaf = kind === 'blossom' ? ['#f08cbc', '#ffc2de'] : ['#45a852', '#7fd07a'];
  b.sphere(x, 0.75 * s, z, 0.42 * s, C(leaf[0]), d === 'low' ? 6 : 8, 1, 0.9, 1, Math.floor(x * 31 + z * 17));
  b.sphere(x + 0.12 * s, 0.98 * s, z - 0.08 * s, 0.26 * s, C(leaf[1]), 6);
  if (kind === 'apple') for (let i = 0; i < 3; i++) b.sphere(x + Math.cos(i * 2.1) * 0.38 * s, 0.72 * s, z + Math.sin(i * 2.1) * 0.38 * s, 0.06, C('#e8413c'), 5);
}

/** One building, by kind. The front (door) faces +z (the bottom of the map). */
function house(b: MeshBuilder, p: Place, d: Detail) {
  const x0 = p.x + 0.08, z0 = p.y + 0.08, x1 = p.x + p.w - 0.08, z1 = p.y + p.h - 0.08;
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, W = x1 - x0, D = z1 - z0;
  const wall = C(p.wall), roof = C(p.roof), dark = C('#5a3a22');
  const door = doorOf(p);
  const doorX = door.x + 0.5;
  const segs = d === 'low' ? 8 : 12;

  if (p.id === 'quests') {
    // The Quest Board: a wooden notice board with paper notes.
    for (const px of [x0 + 0.15, x1 - 0.15]) b.box(px, 0.5, cz + 0.2, 0.1, 1.0, 0.1, C('#7a4a22'));
    b.box(cx, 0.72, cz + 0.2, W, 0.6, 0.1, C('#a8743f'));
    ['#fff4c2', '#ffd6e8', '#c9f0ff'].forEach((c, i) => b.box(x0 + 0.35 + i * (W - 0.7) / 2, 0.74, cz + 0.27, 0.32, 0.36, 0.02, C(c)));
    b.box(cx, 1.07, cz + 0.2, W + 0.15, 0.1, 0.25, C('#8a5a2b'));
    return;
  }
  if (p.id === 'signpost') {
    b.box(cx, 0.55, cz, 0.1, 1.1, 0.1, C('#7a4a22'));
    b.box(cx + 0.2, 0.92, cz, 0.6, 0.24, 0.06, C('#ffffff'));
    b.box(cx + 0.2, 0.92, cz + 0.035, 0.5, 0.08, 0.01, C('#7fa650'));
    return;
  }
  if (p.id === 'cave') {
    // Puzzle Cave: a rocky hill with a dark mouth.
    b.sphere(cx, 0.1, cz, Math.max(W, D) * 0.55, C('#8f8a80'), segs, 1, 0.75, 0.75, 41);
    b.sphere(cx - W * 0.2, 0.5, cz - 0.1, W * 0.25, C('#a39d92'), 7, 1, 0.8, 1, 9);
    b.sphere(doorX, 0.25, z1 - 0.05, 0.36, C('#241f2e'), 8, 1, 1, 0.45);
    b.sphere(cx + W * 0.3, 0.95, cz - 0.1, 0.12, C('#9be04a'), 6);
    return;
  }
  const tall = p.id === 'tower';
  const H = tall ? 2.0 : 1.0 + Math.min(p.w, p.h) * 0.15;
  b.box(cx, H / 2, cz, W, H, D, wall);
  // Door and windows on the front.
  b.box(doorX, 0.33, z1 + 0.01, 0.34, 0.66, 0.04, dark);
  b.sphere(doorX + 0.1, 0.33, z1 + 0.04, 0.025, C('#ffd23f'), 4);
  const winY = tall ? [0.75, 1.45] : [H * 0.62];
  for (const wy of winY) for (const wx of [x0 + W * 0.22, x1 - W * 0.22]) {
    if (Math.abs(wx - doorX) < 0.35) continue;
    b.box(wx, wy, z1 + 0.01, 0.3, 0.3, 0.04, C('#ffe9a8'));
    b.box(wx, wy, z1 + 0.025, 0.32, 0.04, 0.02, INK);
  }
  if (tall) {
    // Bot Tower: battlements and a flag.
    for (let i = 0; i < Math.round(W / 0.5); i++) b.box(x0 + 0.25 + i * (W - 0.5) / Math.max(1, Math.round(W / 0.5) - 1), H + 0.15, z0 + 0.12, 0.26, 0.3, 0.24, wall);
    for (let i = 0; i < Math.round(W / 0.5); i++) b.box(x0 + 0.25 + i * (W - 0.5) / Math.max(1, Math.round(W / 0.5) - 1), H + 0.15, z1 - 0.12, 0.26, 0.3, 0.24, wall);
    b.box(cx, H + 0.05, cz, W * 0.6, 0.1, D * 0.5, roof);
    b.box(cx, H + 0.75, cz, 0.05, 1.3, 0.05, INK);
    b.box(cx + 0.25, H + 1.2, cz, 0.45, 0.28, 0.03, C('#ff5a3c'));
    return;
  }
  if (p.id === 'carnival' || p.id === 'arena') {
    // A striped circus tent roof.
    const stripes = [roof, C('#ffffff')];
    b.with(compose([cx, H, cz], 0, 1), () => b.with(new Float32Array([W * 0.56, 0, 0, 0, 0, 1, 0, 0, 0, 0, D * 0.62, 0, 0, 0, 0, 1]), () =>
      b.lathe([[1, 0], [0.92, 0.12], [0.72, 0.45], [0.38, 0.85], [0, 1.15]], 16, (i) => stripes[i % 2])));
    b.box(cx, H + 1.3, cz, 0.04, 0.4, 0.04, INK);
    b.box(cx + 0.14, H + 1.43, cz, 0.24, 0.15, 0.02, C('#ffd23f'));
    return;
  }
  // A gable roof with a chimney.
  const o = 0.12, rh = 0.55 + Math.min(p.w, p.h) * 0.08;
  const L: Vec3 = [x0 - o, H, z0 - o], R: Vec3 = [x1 + o, H, z0 - o], LF: Vec3 = [x0 - o, H, z1 + o], RF: Vec3 = [x1 + o, H, z1 + o];
  const ridgeL: Vec3 = [x0 - o, H + rh, cz], ridgeR: Vec3 = [x1 + o, H + rh, cz];
  // Each slope in rows of tiles, alternating shades, so a roof never reads as one flat slab.
  const lerp3 = (a: Vec3, c: Vec3, k: number): Vec3 => [a[0] + (c[0] - a[0]) * k, a[1] + (c[1] - a[1]) * k, a[2] + (c[2] - a[2]) * k];
  const rows = 4;
  for (const [e0, e1, r0, r1, dim] of [[LF, RF, ridgeL, ridgeR, 0], [R, L, ridgeR, ridgeL, 0.15]] as [Vec3, Vec3, Vec3, Vec3, number][]) {
    for (let i = 0; i < rows; i++) {
      const k0 = i / rows, k1 = (i + 1) / rows;
      b.quad(lerp3(e0, r0, k0), lerp3(e1, r1, k0), lerp3(e1, r1, k1), lerp3(e0, r0, k1), mixColor(roof, [0, 0, 0], dim + (i % 2 ? 0.1 : 0)));
    }
  }
  b.box(cx, H + rh + 0.02, cz, W + 2 * o + 0.04, 0.07, 0.1, mixColor(roof, [0, 0, 0], 0.35));
  b.tri([x0, H, z0], [x0, H, z1], [x0, H + rh, cz], wall).tri([x1, H, z1], [x1, H, z0], [x1, H + rh, cz], wall);
  // Eaves trim so the roof reads at a glance.
  b.box(cx, H + 0.02, z1 + o, W + 2 * o, 0.06, 0.06, mixColor(roof, [0, 0, 0], 0.3));
  b.box(x1 - W * 0.25, H + rh * 0.75, z0 + D * 0.3, 0.2, rh * 0.9, 0.2, C('#9a5a3c'));
  if (p.id === 'fame') b.with(compose([cx, H + rh + 0.3, cz], 0, 1), () => star(b));
  if (p.id === 'school') { b.box(cx, H + rh + 0.15, cz, 0.3, 0.3, 0.3, wall, roof); b.sphere(cx, H + rh + 0.12, cz + 0.16, 0.07, C('#ffd84a'), 6); }
  if (p.id === 'library' || p.id === 'fame') for (const px of [doorX - 0.45, doorX + 0.45]) b.cylinder(px, 0, z1 + 0.06, 0.07, H, C('#fffaf0'), 6);
  if (p.id === 'post') { b.box(x1 + 0.05, 0.3, z1 + 0.2, 0.06, 0.6, 0.06, INK); b.box(x1 + 0.05, 0.62, z1 + 0.2, 0.26, 0.2, 0.18, C('#e8413c')); }
  if (p.id === 'harbour') b.ring(x0 + 0.3, 0.6, z1 + 0.03, 0.08, 0.15, C('#e8413c'), 10);
  if (p.id === 'ring') for (const [fx, c] of [[x0 + 0.1, '#ff5a3c'], [x1 - 0.1, '#4aa8ff']] as [number, string][]) { b.box(fx, H + rh * 0.5 + 0.4, z1, 0.04, 0.8, 0.04, INK); b.box(fx + 0.15, H + rh * 0.5 + 0.7, z1, 0.3, 0.18, 0.02, C(c)); }
}

function star(b: MeshBuilder) {
  const pts: [number, number][] = [];
  for (let i = 0; i < 10; i++) { const a = (i / 10) * Math.PI * 2 - Math.PI / 2, r = i % 2 ? 0.1 : 0.24; pts.push([Math.cos(a) * r, Math.sin(a) * r]); }
  const gold = C('#ffd84a');
  for (let i = 0; i < 10; i++) {
    const a = pts[i], c = pts[(i + 1) % 10];
    b.tri([0, 0, 0.04], [a[0], a[1], 0], [c[0], c[1], 0], gold).tri([0, 0, -0.04], [c[0], c[1], 0], [a[0], a[1], 0], gold);
  }
}

/** Which tile a tap means: a building you can see first, then the ground. */
export function pickTile(vp: Mat4, w: number, h: number, x: number, y: number, places: Place[]): Tile | null {
  const ray = rayAt(vp, w, h, x, y);
  let best: { t: number; tile: Tile } | null = null;
  for (const p of places) {
    const t = rayBox(ray.o, ray.d, [p.x, 0, p.y], [p.x + p.w, placeHeight(p), p.y + p.h]);
    if (t !== null && (!best || t < best.t)) best = { t, tile: { x: p.x, y: p.y } };
  }
  const g = hitPlane(ray, 0);
  if (g && (!best || g.t < best.t)) return { x: Math.floor(g.x), y: Math.floor(g.z) };
  return best?.tile ?? null;
}

function rayBox(o: Vec3, d: Vec3, lo: Vec3, hi: Vec3): number | null {
  let t0 = -Infinity, t1 = Infinity;
  for (let i = 0; i < 3; i++) {
    if (Math.abs(d[i]) < 1e-9) { if (o[i] < lo[i] || o[i] > hi[i]) return null; continue; }
    let a = (lo[i] - o[i]) / d[i], b = (hi[i] - o[i]) / d[i];
    if (a > b) [a, b] = [b, a];
    t0 = Math.max(t0, a); t1 = Math.min(t1, b);
  }
  return t1 >= Math.max(t0, 0) ? Math.max(t0, 0) : null;
}
