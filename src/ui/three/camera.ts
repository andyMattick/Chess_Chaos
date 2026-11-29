import { clamp, invert, lookAt, multiply, perspective, transformPoint, type Mat4, type Vec3 } from './math';
import type { View } from './renderer';

/**
 * Orbit camera for the 3D board: it circles a point on the board. Yaw 0 looks
 * from the bottom player's side; pitch is how high above the board it sits.
 * Drag to rotate and tilt, pinch or wheel to zoom, two fingers or right-drag
 * to pan (Board3D). Everything here is pure maths so it can be tested.
 */
export interface Orbit { yaw: number; pitch: number; dist: number; tx: number; tz: number }

export const FOV = (36 * Math.PI) / 180;
export const PITCH_MIN = 0.32;
export const PITCH_MAX = 1.5;

export function eyeOf(o: Orbit): Vec3 {
  return [o.tx + Math.sin(o.yaw) * Math.cos(o.pitch) * o.dist, Math.sin(o.pitch) * o.dist, o.tz + Math.cos(o.yaw) * Math.cos(o.pitch) * o.dist];
}

export function viewOf(o: Orbit, aspect: number): View & { vp: Mat4 } {
  const eye = eyeOf(o);
  const view = lookAt(eye, [o.tx, 0, o.tz]);
  const proj = perspective(FOV, aspect, 0.1, 400);
  return { view, proj, eye, vp: multiply(proj, view) };
}

/** Screen position (CSS pixels in a w × h canvas) of a point in the world. */
export function project(vp: Mat4, w: number, h: number, p: Vec3): { x: number; y: number; behind: boolean } {
  const q = transformPoint(vp, p);
  return { x: (q[0] * 0.5 + 0.5) * w, y: (1 - (q[1] * 0.5 + 0.5)) * h, behind: (q.w ?? 1) <= 0 };
}

export interface Ray { o: Vec3; d: Vec3 }

/** The ray from the camera through a screen point. */
export function rayAt(vp: Mat4, w: number, h: number, x: number, y: number): Ray {
  const inv = invert(vp)!;
  const nx = (x / w) * 2 - 1, ny = 1 - (y / h) * 2;
  const a = transformPoint(inv, [nx, ny, -1]), b = transformPoint(inv, [nx, ny, 1]);
  const d: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const l = Math.hypot(d[0], d[1], d[2]) || 1;
  return { o: [a[0], a[1], a[2]], d: [d[0] / l, d[1] / l, d[2] / l] };
}

/** Where a ray meets the flat plane y = h (or null if it never does). */
export function hitPlane(r: Ray, h = 0): { x: number; z: number; t: number } | null {
  if (Math.abs(r.d[1]) < 1e-6) return null;
  const t = (h - r.o[1]) / r.d[1];
  if (t <= 0) return null;
  return { x: r.o[0] + r.d[0] * t, z: r.o[2] + r.d[2] * t, t };
}

/** Where a ray first meets an upright cylinder standing at (x, z) from y0 to y1 (a piece), or null. */
export function hitCylinder(r: Ray, x: number, z: number, radius: number, y0: number, y1: number): number | null {
  const ox = r.o[0] - x, oz = r.o[2] - z;
  const a = r.d[0] * r.d[0] + r.d[2] * r.d[2];
  const b = 2 * (ox * r.d[0] + oz * r.d[2]);
  const c = ox * ox + oz * oz - radius * radius;
  let best: number | null = null;
  if (a > 1e-9) {
    const disc = b * b - 4 * a * c;
    if (disc >= 0) {
      for (const t of [(-b - Math.sqrt(disc)) / (2 * a), (-b + Math.sqrt(disc)) / (2 * a)]) {
        const y = r.o[1] + r.d[1] * t;
        if (t > 0 && y >= y0 && y <= y1 && (best === null || t < best)) best = t;
      }
    }
  }
  // The top cap, seen from above.
  if (Math.abs(r.d[1]) > 1e-9) {
    const t = (y1 - r.o[1]) / r.d[1];
    const px = r.o[0] + r.d[0] * t - x, pz = r.o[2] + r.d[2] * t - z;
    if (t > 0 && px * px + pz * pz <= radius * radius && (best === null || t < best)) best = t;
  }
  return best;
}

/** The distance that fits points (the board's corners) inside 90% of the screen. */
export function fitDistance(o: Orbit, aspect: number, points: Vec3[], margin = 0.9): number {
  let lo = 2, hi = 300;
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2;
    const { vp } = viewOf({ ...o, dist: mid }, aspect);
    const ok = points.every((p) => {
      const q = transformPoint(vp, p);
      return (q.w ?? 1) > 0 && Math.abs(q[0]) <= margin && Math.abs(q[1]) <= margin;
    });
    if (ok) hi = mid; else lo = mid;
  }
  return hi;
}

export function clampOrbit(o: Orbit, maxDist: number, extent: number): Orbit {
  return {
    yaw: o.yaw,
    pitch: clamp(o.pitch, PITCH_MIN, PITCH_MAX),
    dist: clamp(o.dist, 3, maxDist),
    tx: clamp(o.tx, -extent, extent),
    tz: clamp(o.tz, -extent, extent),
  };
}
