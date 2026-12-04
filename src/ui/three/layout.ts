import { fileOf, isLightSquare, rankOf } from '../../core/board';
import type { GameState } from '../../core/types';
import { triCells, triRotation } from '../TriBoard';
import { hitCylinder, hitPlane, type Ray } from './camera';

/**
 * Where every square sits on the 3D table. Squares are 1 unit wide, the board
 * is centred on (0, 0), and the bottom player's side faces the camera at +z
 * (the same turn as the SVG board, so 2, 3 and 4 seat boards all work). Any
 * shape: rectangles of any size, blocked squares, and the three-player hexagon.
 */
export type P2 = [number, number];
export interface Cell { sq: number; poly: P2[]; c: P2; light: boolean; blocked: boolean }
export interface BoardLayout {
  cells: Cell[];
  bySq: Map<number, Cell>;
  /** Half the board's width and depth (for the camera and the frame). */
  hx: number;
  hz: number;
  shape: 'rect' | 'tri';
  /** The outline of the whole board (frame). */
  outline: P2[];
}

export function boardLayout(state: GameState, bottom: string): BoardLayout {
  const b = state.board;
  const cells: Cell[] = [];
  if (b.topology === 'tri') {
    const sector = Math.max(0, state.seats.findIndex((x) => x.id === bottom));
    const rot = (triRotation(sector) * Math.PI) / 180;
    const S = 1 / 57.5;
    const turn = ([x, y]: P2): P2 => [(x * Math.cos(rot) - y * Math.sin(rot)) * S, (x * Math.sin(rot) + y * Math.cos(rot)) * S];
    for (const t of triCells()) cells.push({ sq: t.sq, poly: t.poly.map(turn), c: turn(t.c), light: t.light, blocked: !!b.blocked[t.sq] });
    const R = 460 * S;
    const outline: P2[] = [];
    for (let k = 0; k < 6; k++) {
      const a = (k * Math.PI) / 3 + Math.PI * (2 / 3);
      outline.push(turn([Math.cos(a) * 460, Math.sin(a) * 460]));
    }
    return { cells, bySq: new Map(cells.map((c) => [c.sq, c])), hx: R, hz: R, shape: 'tri', outline };
  }
  const fwd = state.seats.find((x) => x.id === bottom)?.forward ?? [0, 1];
  const side = fwd[0] !== 0;
  const cols = side ? b.height : b.width, rows = side ? b.width : b.height;
  for (let sq = 0; sq < b.width * b.height; sq++) {
    const f = fileOf(b, sq), r = rankOf(b, sq);
    let x: number, y: number;
    if (fwd[1] > 0) { x = f; y = b.height - 1 - r; }
    else if (fwd[1] < 0) { x = b.width - 1 - f; y = r; }
    else if (fwd[0] > 0) { x = b.height - 1 - r; y = b.width - 1 - f; }
    else { x = r; y = f; }
    const x0 = x - cols / 2, z0 = y - rows / 2;
    cells.push({ sq, poly: [[x0, z0], [x0 + 1, z0], [x0 + 1, z0 + 1], [x0, z0 + 1]], c: [x0 + 0.5, z0 + 0.5], light: isLightSquare(b, sq), blocked: !!b.blocked[sq] });
  }
  const hx = cols / 2, hz = rows / 2;
  return { cells, bySq: new Map(cells.map((c) => [c.sq, c])), hx, hz, shape: 'rect', outline: [[-hx, -hz], [hx, -hz], [hx, hz], [-hx, hz]] };
}

function inside(poly: P2[], x: number, z: number): boolean {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i], [xj, zj] = poly[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) hit = !hit;
  }
  return hit;
}

/** The square at a point on the table, or -1. */
export function squareAt(layout: BoardLayout, x: number, z: number): number {
  for (const c of layout.cells) if (!c.blocked && inside(c.poly, x, z)) return c.sq;
  return -1;
}

/** Board top height, and how tall a piece is for tapping. */
export const TOP = 0;
export const PIECE_TAP_RADIUS = 0.36;
/** How tall each piece stands with its type hat on, for tapping (a pawn is short, a king with its crown is tall). */
const TAP_HEIGHT: Record<string, number> = { pawn: 0.8, knight: 1.4, bishop: 1.35, rook: 1.1, queen: 1.2, king: 1.4, wall: 0.6 };
export function tapHeight(base: string): number { return TAP_HEIGHT[base] ?? 0.9; }
export interface TapPiece { sq: number; h: number }

/**
 * Which square a tap means, from any camera angle. A tap on a piece counts
 * for its square even when the piece stands in front of another square (seen
 * from low down, a tall piece covers the square behind it); otherwise the
 * square under the tap on the board.
 */
export function pickSquare(layout: BoardLayout, ray: Ray, pieces: TapPiece[], scale = 1): number {
  let best = -1, bestT = Infinity;
  for (const { sq, h } of pieces) {
    const c = layout.bySq.get(sq);
    if (!c) continue;
    const t = hitCylinder(ray, c.c[0], c.c[1], PIECE_TAP_RADIUS * scale, TOP, TOP + h * scale);
    if (t !== null && t < bestT) { bestT = t; best = sq; }
  }
  const p = hitPlane(ray, TOP);
  if (p && p.t < bestT) {
    const sq = squareAt(layout, p.x, p.z);
    if (sq >= 0) return sq;
  }
  return best;
}

/** How big pieces are on this board (the hexagon's cells are smaller). */
export function pieceScale(layout: BoardLayout): number {
  return layout.shape === 'tri' ? 0.82 : 1;
}
