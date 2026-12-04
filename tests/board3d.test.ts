import { describe, expect, it } from 'vitest';
import { fromFEN } from '../src/core';
import { battleStart } from '../src/core/variants';
import type { GameState } from '../src/core/types';
import { project, rayAt, viewOf, fitDistance, type Orbit } from '../src/ui/three/camera';
import { boardLayout, pickSquare, pieceScale, squareAt, tapHeight } from '../src/ui/three/layout';
import { baseType } from '../src/core/pieces';
import { compose, invert, multiply, transformPoint, type Vec3 } from '../src/ui/three/math';
import { MeshBuilder } from '../src/ui/three/mesh';
import { HAT_SCALE, pieceMesh, skinLook } from '../src/ui/three/theme3d';

/**
 * The 3D board (owner, 2026-11-29): a tap must land on the right square from
 * any camera angle, on any board shape.
 */
const W = 390, H = 520;
const ANGLES: Orbit[] = [
  { yaw: 0, pitch: 0.98, dist: 0, tx: 0, tz: 0 }, // the default view
  { yaw: 0, pitch: 1.5, dist: 0, tx: 0, tz: 0 }, // straight down
  { yaw: Math.PI / 4, pitch: 0.6, dist: 0, tx: 0, tz: 0 }, // turned and low
  { yaw: -Math.PI / 2, pitch: 0.45, dist: 0, tx: 0, tz: 0 }, // from the side, very low
  { yaw: Math.PI, pitch: 0.8, dist: 0, tx: 1, tz: -1 }, // from the other player's side, panned
];

function camera(state: GameState, bottom: string, o: Orbit) {
  const layout = boardLayout(state, bottom);
  const corners: Vec3[] = layout.outline.map(([x, z]) => [x, 0, z]);
  const fitted = { ...o, dist: fitDistance(o, W / H, corners, 0.92) };
  return { layout, vp: viewOf(fitted, W / H).vp };
}

/**
 * Tap every square where you can see it (as a child would) and check the
 * square that comes back. A piece seen from low down can hide part of the
 * square behind it, so an empty square is tapped on a visible spot of it; a
 * piece is tapped on its head. Squares hidden completely are counted, not tapped.
 */
function tapsLand(state: GameState, bottom: string, o: Orbit, withPieces: boolean) {
  const { layout, vp } = camera(state, bottom, o);
  const pieces = withPieces ? state.pieces.filter((p) => p.at >= 0).map((p) => ({ sq: p.at, h: tapHeight(baseType(p.type)) })) : [];
  const wrong: string[] = [];
  let hidden = 0;
  const s = pieceScale(layout);
  for (const c of layout.cells) {
    if (c.blocked) continue;
    const on = pieces.find((p) => p.sq === c.sq);
    const offsets = [[0, 0], [0.3, 0], [-0.3, 0], [0, 0.3], [0, -0.3], [0.3, 0.3], [-0.3, -0.3], [0.3, -0.3], [-0.3, 0.3]];
    const spots: Vec3[] = on
      ? [0.8, 0.55, 0.95].flatMap((k) => offsets.slice(0, 5).map(([dx, dz]) => [c.c[0] + dx * 0.4 * s, on.h * k * s, c.c[1] + dz * 0.4 * s] as Vec3))
      : offsets.map(([dx, dz]) => [c.c[0] + dx * s, 0.01, c.c[1] + dz * s] as Vec3);
    // A spot is visible if nothing else stands in front of it: no other piece on the way.
    const spot = spots.find((p) => {
      const q = project(vp, W, H, p);
      const ray = rayAt(vp, W, H, q.x, q.y);
      const others = pieces.filter((x) => x.sq !== c.sq);
      const mine = on ? [on] : [];
      return pickSquare(layout, ray, others, s) === pickSquare(layout, ray, [], s) || pickSquare(layout, ray, [...others, ...mine], s) === pickSquare(layout, ray, mine, s);
    });
    if (!spot) { hidden++; continue; }
    const q = project(vp, W, H, spot);
    const got = pickSquare(layout, rayAt(vp, W, H, q.x, q.y), pieces, s);
    if (got !== c.sq) wrong.push(`${c.sq}->${got}`);
  }
  // Only a few squares may be hidden completely, even from very low down.
  if (hidden > layout.cells.length * 0.1) wrong.push(`${hidden} squares hidden`);
  return wrong;
}

describe('3D board picking', () => {
  const start = fromFEN('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
  ANGLES.forEach((o, i) => {
    it(`lands every tap on its square, camera angle ${i + 1}`, () => {
      expect(tapsLand(start, 'p1', o, false)).toEqual([]);
      expect(tapsLand(start, 'p1', o, true)).toEqual([]);
    });
  });

  it('works for Black at the bottom, a 4-player cross board with blocked corners, and the 3-player hexagon', () => {
    expect(tapsLand(start, 'p2', ANGLES[2], true)).toEqual([]);
    const four = battleStart('four');
    expect(four.board.blocked.some(Boolean)).toBe(true);
    for (const seat of four.seats.map((s) => s.id)) expect(tapsLand(four, seat, ANGLES[0], true), seat).toEqual([]);
    const tri = battleStart('tri', 'battle', 1, true);
    for (const seat of tri.seats.map((s) => s.id)) expect(tapsLand(tri, seat, ANGLES[2], true), seat).toEqual([]);
  });

  it('a tap on a tall piece seen from low down counts for the piece, not the square behind it', () => {
    const { layout, vp } = camera(start, 'p1', { yaw: 0, pitch: 0.35, dist: 0, tx: 0, tz: 0 });
    const e2 = 12; // White's e-pawn
    const c = layout.bySq.get(e2)!.c;
    const q = project(vp, W, H, [c[0], 0.7, c[1]]); // the pawn's head, which covers e3 behind it
    expect(squareAt(layout, ...([c[0], c[1] - 1] as [number, number]))).toBe(20);
    expect(pickSquare(layout, rayAt(vp, W, H, q.x, q.y), [{ sq: e2, h: tapHeight('pawn') }], 1)).toBe(e2);
  });

  it('blocked squares and taps off the board give no square', () => {
    const four = battleStart('four');
    const layout = boardLayout(four, 'p1');
    const blocked = layout.cells.find((c) => c.blocked)!;
    expect(squareAt(layout, blocked.c[0], blocked.c[1])).toBe(-1);
    expect(squareAt(layout, 99, 99)).toBe(-1);
  });
});

describe('3D kit', () => {
  it('matrices invert and project points', () => {
    const m = multiply(compose([1, 2, 3], 0.7, 2, 0.3), compose([-1, 0, 4], -0.2));
    const back = transformPoint(multiply(invert(m)!, m), [0.3, -2, 5]);
    expect(back[0]).toBeCloseTo(0.3, 4);
    expect(back[1]).toBeCloseTo(-2, 4);
    expect(back[2]).toBeCloseTo(5, 4);
  });

  it('builds a mesh for every piece of every skin, standing on the board and inside its square', () => {
    for (const skin of ['classic', 'gremlin', 'robot', 'ghost', 'critter', 'veggie', 'dog', 'fish', 'slime', 'muncher', 'wolf', 'dino', 'alien', 'unicorn', 'gremlin~lava', 'set-royal-court'] as const) {
      for (const type of ['pawn', 'knight', 'bishop', 'rook', 'queen', 'king']) {
        for (const owner of ['p1', 'p2', 'p3', 'p4']) {
          const m = pieceMesh(skin as never, type, owner, 'low', 1);
          expect(m.count, `${skin} ${type}`).toBeGreaterThan(30);
          let minY = Infinity, maxR = 0;
          for (let i = 0; i < m.position.length; i += 3) { minY = Math.min(minY, m.position[i + 1]); maxR = Math.max(maxR, Math.hypot(m.position[i], m.position[i + 2])); }
          expect(minY, `${skin} ${type} floats`).toBeGreaterThan(-0.06);
          expect(maxR, `${skin} ${type} too wide`).toBeLessThan(0.9); // ears and tails may poke a little into the next square, bodies may not
        }
      }
    }
  });

  it('type hats are big enough to read on a phone, and tapping a hat picks its piece', () => {
    // Weekly check 2026-12-03: the far army's hats were too small to tell a rook from a knight on a phone.
    expect(HAT_SCALE).toBeGreaterThanOrEqual(1.6);
    for (const skin of ['gremlin', 'robot', 'ghost', 'critter', 'veggie', 'dog', 'fish', 'slime', 'muncher', 'wolf', 'dino', 'alien', 'unicorn'] as const) {
      for (const type of ['knight', 'bishop', 'rook', 'queen', 'king']) {
        const m = pieceMesh(skin as never, type, 'p2', 'low', 1);
        let top = 0;
        for (let i = 1; i < m.position.length; i += 3) top = Math.max(top, m.position[i]);
        expect(top, `${skin} ${type} hat sticks out above the tap area`).toBeLessThanOrEqual(tapHeight(type) + 0.06);
      }
    }
  });

  it('third and fourth armies get their own colours', () => {
    expect(skinLook('gremlin', 'p3').pal.body).not.toBe(skinLook('gremlin', 'p1').pal.body);
    expect(skinLook('gremlin', 'p4').pal.body).not.toBe(skinLook('gremlin', 'p2').pal.body);
  });

  it('mesh shapes have outward normals on a box', () => {
    const m = new MeshBuilder().box(0, 0, 0, 1, 1, 1, [1, 1, 1]).build();
    for (let i = 0; i < m.count; i++) {
      const p = [m.position[i * 3], m.position[i * 3 + 1], m.position[i * 3 + 2]], n = [m.normal[i * 3], m.normal[i * 3 + 1], m.normal[i * 3 + 2]];
      expect(p[0] * n[0] + p[1] * n[1] + p[2] * n[2]).toBeGreaterThan(0);
    }
  });
});
