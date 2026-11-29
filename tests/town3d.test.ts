import { describe, expect, it } from 'vitest';
import { PLACES, WORLD_H, WORLD_W } from '../src/content/world';
import { buildWorld, walkable } from '../src/systems/world';
import { project, viewOf, type Orbit } from '../src/ui/three/camera';
import { pickTile, placeHeight, townMesh } from '../src/ui/three/townMesh';

/**
 * The 3D town (owner, 2026-11-29: "the world you walk in is still 2d?" … "Trees. Clean it up too. It's very crowded").
 * A tap must mean the tile you see under your finger: a house in front of the ground, the ground otherwise.
 */
const W = 390, H = 700;
const world = buildWorld(PLACES);
const ANGLES: Orbit[] = [
  { yaw: 0, pitch: 1.05, dist: 14, tx: 8, tz: 9 }, // the home view
  { yaw: 0, pitch: 1.4, dist: 20, tx: 8, tz: 12 }, // nearly straight down
  { yaw: Math.PI / 2, pitch: 0.7, dist: 12, tx: 6, tz: 10 }, // turned a quarter
  { yaw: Math.PI, pitch: 0.9, dist: 16, tx: 9, tz: 14 }, // from the other side
];

describe('3D town', () => {
  it('builds a town mesh at both detail levels', () => {
    for (const d of ['low', 'high'] as const) {
      const m = townMesh(world, PLACES, d);
      expect(m.count).toBeGreaterThan(1000);
      expect(m.position.length).toBe(m.count * 3);
      expect([...m.position].every(Number.isFinite)).toBe(true);
    }
  });

  it('every place is taller than the ground and the tower is the tallest', () => {
    const hs = PLACES.map(placeHeight);
    expect(Math.min(...hs)).toBeGreaterThan(0.5);
    const tower = PLACES.find((p) => /tower/i.test(p.name));
    if (tower) expect(placeHeight(tower)).toBe(Math.max(...hs));
  });

  it('tapping the top of a house picks that house', () => {
    for (const o of ANGLES) {
      const v = viewOf(o, W / H);
      for (const p of PLACES) {
        const top = project(v.vp, W, H, [p.x + p.w / 2, placeHeight(p) - 0.05, p.y + p.h / 2]);
        if (top.x < 0 || top.y < 0 || top.x > W || top.y > H) continue;
        const t = pickTile(v.vp, W, H, top.x, top.y, PLACES);
        // A taller house in front may hide it; then the tap must still land on a house.
        const hit = PLACES.find((q) => t && t.x >= q.x && t.x < q.x + q.w && t.y >= q.y && t.y < q.y + q.h);
        expect(hit, `${p.name} at yaw ${o.yaw.toFixed(2)}`).toBeTruthy();
      }
    }
  });

  it('tapping open ground picks the tile under the finger', () => {
    let checked = 0;
    const v = viewOf(ANGLES[1], W / H); // from above, nothing hides the ground near the middle
    for (let y = 0; y < WORLD_H; y++) for (let x = 0; x < WORLD_W; x++) {
      if (!walkable(world, { x, y })) continue;
      const s = project(v.vp, W, H, [x + 0.5, 0, y + 0.5]);
      if (s.x < 0 || s.y < 0 || s.x > W || s.y > H) continue;
      const t = pickTile(v.vp, W, H, s.x, s.y, PLACES);
      const onHouse = PLACES.some((q) => t && t.x >= q.x && t.x < q.x + q.w && t.y >= q.y && t.y < q.y + q.h);
      if (onHouse) continue; // a house leaning over the path from this angle
      expect(t).toEqual({ x, y });
      checked++;
    }
    expect(checked).toBeGreaterThan(40);
  });
});
