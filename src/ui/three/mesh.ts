import { hash, multiply, type Mat4, type Vec3 } from './math';

/**
 * Mesh builder for the 3D board. Everything is flat shaded (each triangle has
 * its own normal), which gives the chunky, carved-toy look the owner asked
 * for ("chunky, characterful, a bit toy-like", 2026-11-29). Shapes go through
 * a transform stack, so a piece or a tree is built in its own little space.
 */
export interface MeshData { position: Float32Array; normal: Float32Array; color: Float32Array; count: number }

export type Colour = Vec3;
type P2 = [number, number];

export class MeshBuilder {
  private p: number[] = [];
  private n: number[] = [];
  private c: number[] = [];
  private stack: Mat4[] = [];
  private m: Mat4 | null = null;

  /** Draw what `fn` adds through matrix `m` (on top of any outer matrix). */
  with(m: Mat4, fn: () => void): this {
    this.stack.push(this.m ?? (null as unknown as Mat4));
    this.m = this.m ? multiply(this.m, m) : m;
    fn();
    const prev = this.stack.pop()!;
    this.m = prev ?? null;
    return this;
  }

  private tf(v: Vec3): Vec3 {
    const m = this.m;
    if (!m) return v;
    return [
      m[0] * v[0] + m[4] * v[1] + m[8] * v[2] + m[12],
      m[1] * v[0] + m[5] * v[1] + m[9] * v[2] + m[13],
      m[2] * v[0] + m[6] * v[1] + m[10] * v[2] + m[14],
    ];
  }

  tri(a: Vec3, b: Vec3, c: Vec3, col: Colour): this {
    const A = this.tf(a), B = this.tf(b), C = this.tf(c);
    const ux = B[0] - A[0], uy = B[1] - A[1], uz = B[2] - A[2];
    const vx = C[0] - A[0], vy = C[1] - A[1], vz = C[2] - A[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz);
    if (l < 1e-9) return this;
    nx /= l; ny /= l; nz /= l;
    for (const v of [A, B, C]) { this.p.push(v[0], v[1], v[2]); this.n.push(nx, ny, nz); this.c.push(col[0], col[1], col[2]); }
    return this;
  }

  quad(a: Vec3, b: Vec3, c: Vec3, d: Vec3, col: Colour): this {
    return this.tri(a, b, c, col).tri(a, c, d, col);
  }

  /** A box centred at (x, y, z). `top` colours the top face differently (grass on a block, icing on a cake). */
  box(x: number, y: number, z: number, sx: number, sy: number, sz: number, col: Colour, top?: Colour): this {
    const a = sx / 2, b = sy / 2, c = sz / 2;
    const v = (i: number, j: number, k: number): Vec3 => [x + i * a, y + j * b, z + k * c];
    this.quad(v(-1, 1, 1), v(1, 1, 1), v(1, 1, -1), v(-1, 1, -1), top ?? col);
    this.quad(v(-1, -1, -1), v(1, -1, -1), v(1, -1, 1), v(-1, -1, 1), col);
    this.quad(v(-1, -1, 1), v(1, -1, 1), v(1, 1, 1), v(-1, 1, 1), col);
    this.quad(v(1, -1, -1), v(-1, -1, -1), v(-1, 1, -1), v(1, 1, -1), col);
    this.quad(v(1, -1, 1), v(1, -1, -1), v(1, 1, -1), v(1, 1, 1), col);
    this.quad(v(-1, -1, -1), v(-1, -1, 1), v(-1, 1, 1), v(-1, 1, -1), col);
    return this;
  }

  /**
   * Turn a profile of (radius, height) points round the Y axis, like a lathe:
   * the classic chess pieces. `col` can colour each band. A seed adds a
   * little hand-made wobble.
   */
  lathe(profile: P2[], segs: number, col: Colour | ((band: number) => Colour), seed = 0, wobble = 0): this {
    const ring = (i: number) => {
      const [r, y] = profile[i];
      const pts: Vec3[] = [];
      for (let s = 0; s < segs; s++) {
        const a = (s / segs) * Math.PI * 2;
        const rr = r * (1 + (seed ? (hash(seed, i, s) - 0.5) * wobble : 0));
        pts.push([Math.cos(a) * rr, y, Math.sin(a) * rr]);
      }
      return pts;
    };
    let prev = ring(0);
    for (let i = 1; i < profile.length; i++) {
      const cur = ring(i);
      const c = typeof col === 'function' ? col(i - 1) : col;
      for (let s = 0; s < segs; s++) {
        const t = (s + 1) % segs;
        const a = prev[s], b = prev[t], d = cur[s], e = cur[t];
        if (profile[i - 1][0] === 0) this.tri(a, e, d, c);
        else if (profile[i][0] === 0) this.tri(a, b, d, c);
        else this.quad(a, b, e, d, c);
      }
      prev = cur;
    }
    // Close the bottom if the profile starts off the axis.
    if (profile[0][0] > 0) {
      const base = ring(0), y = profile[0][1];
      const c = typeof col === 'function' ? col(0) : col;
      for (let s = 0; s < segs; s++) this.tri([0, y, 0], base[(s + 1) % segs], base[s], c);
    }
    if (profile[profile.length - 1][0] > 0) {
      const top = ring(profile.length - 1), y = profile[profile.length - 1][1];
      const c = typeof col === 'function' ? col(profile.length - 2) : col;
      for (let s = 0; s < segs; s++) this.tri([0, y, 0], top[s], top[(s + 1) % segs], c);
    }
    return this;
  }

  /** A low-poly ball, squashed by (sx, sy, sz). */
  sphere(x: number, y: number, z: number, r: number, col: Colour, segs = 8, sx = 1, sy = 1, sz = 1, seed = 0): this {
    const rows = Math.max(3, Math.round(segs * 0.6));
    const pt = (i: number, j: number): Vec3 => {
      const th = (i / rows) * Math.PI, ph = (j / segs) * Math.PI * 2;
      const w = seed ? 1 + (hash(seed, i, j % segs) - 0.5) * 0.18 : 1;
      return [x + Math.sin(th) * Math.cos(ph) * r * sx * w, y + Math.cos(th) * r * sy * w, z + Math.sin(th) * Math.sin(ph) * r * sz * w];
    };
    for (let i = 0; i < rows; i++) for (let j = 0; j < segs; j++) {
      const a = pt(i, j), b = pt(i, j + 1), c = pt(i + 1, j + 1), d = pt(i + 1, j);
      if (i === 0) this.tri(a, c, d, col);
      else if (i === rows - 1) this.tri(a, b, d, col);
      else this.quad(a, b, c, d, col);
    }
    return this;
  }

  cylinder(x: number, y: number, z: number, r: number, h: number, col: Colour, segs = 8, rTop = r): this {
    return this.with(translationOf(x, y, z), () => this.lathe([[r, 0], [rTop, h]], segs, col));
  }

  cone(x: number, y: number, z: number, r: number, h: number, col: Colour, segs = 6): this {
    return this.with(translationOf(x, y, z), () => this.lathe([[r, 0], [0, h]], segs, col));
  }

  /** A flat polygon (in x, z) pushed up from y0 to y1: board squares of any shape. */
  prism(poly: P2[], y0: number, y1: number, top: Colour, side: Colour): this {
    poly = ccw(poly);
    const n = poly.length;
    // Top, as a fan (cells are convex).
    for (let i = 1; i < n - 1; i++) this.tri([poly[0][0], y1, poly[0][1]], [poly[i + 1][0], y1, poly[i + 1][1]], [poly[i][0], y1, poly[i][1]], top);
    for (let i = 0; i < n; i++) {
      const a = poly[i], b = poly[(i + 1) % n];
      this.quad([a[0], y0, a[1]], [b[0], y0, b[1]], [b[0], y1, b[1]], [a[0], y1, a[1]], side);
    }
    return this;
  }

  /** A flat polygon lying at height y (marks and tints on the board). */
  flat(poly: P2[], y: number, col: Colour): this {
    poly = ccw(poly);
    for (let i = 1; i < poly.length - 1; i++) this.tri([poly[0][0], y, poly[0][1]], [poly[i + 1][0], y, poly[i + 1][1]], [poly[i][0], y, poly[i][1]], col);
    return this;
  }

  /** A flat ring (outline) round a polygon, `w` wide, at height y. */
  outline(poly: P2[], y: number, w: number, col: Colour): this {
    const n = poly.length;
    const cx = poly.reduce((s, p) => s + p[0], 0) / n, cz = poly.reduce((s, p) => s + p[1], 0) / n;
    const inner = poly.map(([x, z]) => {
      const dx = cx - x, dz = cz - z, l = Math.hypot(dx, dz) || 1;
      return [x + (dx / l) * w, z + (dz / l) * w] as P2;
    });
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      this.quad([poly[i][0], y, poly[i][1]], [inner[i][0], y, inner[i][1]], [inner[j][0], y, inner[j][1]], [poly[j][0], y, poly[j][1]], col);
    }
    return this;
  }

  /** A flat disc (target dots, shadows). */
  disc(x: number, y: number, z: number, r: number, col: Colour, segs = 16): this {
    for (let s = 0; s < segs; s++) {
      const a = (s / segs) * Math.PI * 2, b = ((s + 1) / segs) * Math.PI * 2;
      this.tri([x, y, z], [x + Math.cos(b) * r, y, z + Math.sin(b) * r], [x + Math.cos(a) * r, y, z + Math.sin(a) * r], col);
    }
    return this;
  }

  /** A flat ring (target rings, glows). */
  ring(x: number, y: number, z: number, r0: number, r1: number, col: Colour, segs = 20): this {
    for (let s = 0; s < segs; s++) {
      const a = (s / segs) * Math.PI * 2, b = ((s + 1) / segs) * Math.PI * 2;
      const p = (ang: number, r: number): Vec3 => [x + Math.cos(ang) * r, y, z + Math.sin(ang) * r];
      this.quad(p(a, r0), p(a, r1), p(b, r1), p(b, r0), col);
    }
    return this;
  }

  get vertexCount() { return this.p.length / 3; }

  build(): MeshData {
    return { position: new Float32Array(this.p), normal: new Float32Array(this.n), color: new Float32Array(this.c), count: this.p.length / 3 };
  }
}

/** Same polygon, with its points in the order the top faces expect (positive area in x, z). */
function ccw(poly: P2[]): P2[] {
  let a = 0;
  for (let i = 0; i < poly.length; i++) { const p = poly[i], q = poly[(i + 1) % poly.length]; a += p[0] * q[1] - q[0] * p[1]; }
  return a >= 0 ? poly : [...poly].reverse();
}

function translationOf(x: number, y: number, z: number): Mat4 {
  const m = new Float32Array(16);
  m[0] = m[5] = m[10] = m[15] = 1;
  m[12] = x; m[13] = y; m[14] = z;
  return m;
}
