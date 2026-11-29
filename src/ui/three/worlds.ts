import type { LandscapeId } from '../../content/cosmetics';
import { landscapeById } from '../landscapes';
import { compose, hash, mixColor, rgb, type Vec3 } from './math';
import { MeshBuilder, type MeshData } from './mesh';
import type { Lighting } from './renderer';
import type { Detail } from './theme3d';
import type { BoardLayout, P2 } from './layout';

/**
 * The landscapes as small 3D worlds round the board (owner, 2026-11-29: "the
 * selectable board landscapes become real 3D worlds... chunky, characterful,
 * a bit toy-like for kids"). The board sits on a chunky wooden frame on a
 * little island of its landscape; scenery stands round it, never in front of
 * the bottom player's view. Part of the 3D theme module.
 */
const C = (hex: string) => rgb(hex);
type Prop = (b: MeshBuilder, x: number, z: number, r: (i: number) => number, d: Detail) => void;

interface WorldDef {
  light: Lighting;
  ground: [string, string];
  /** Frame wood and the slab under the board. */
  frame: string;
  props: Prop[];
  /** Big set pieces (a volcano, the sea, planets). */
  extra?: (b: MeshBuilder, R: number, d: Detail) => void;
  /** Glowing bits (lava, stars) are drawn as a second, self-lit mesh. */
  glow?: (b: MeshBuilder, R: number, d: Detail) => void;
}

const L = (sky: string, ground: string, sun: string, fog: string, near: number, far: number, clear = fog): Lighting => ({
  // Fog starts further out than the island, so it only softens the far sky.
  sky: C(sky), ground: C(ground), sun: norm([0.45, 0.85, 0.35]), sunColor: C(sun), fog: C(fog), fogNear: near + 10, fogFar: far + 18, clear: C(clear),
});
function norm(v: Vec3): Vec3 { const l = Math.hypot(v[0], v[1], v[2]); return [v[0] / l, v[1] / l, v[2] / l]; }

// ---- props ----
const tree: Prop = (b, x, z, r, d) => {
  const h = 0.9 + r(1) * 0.8;
  b.cylinder(x, 0, z, 0.12, h * 0.5, C('#7a4a26'), 5, 0.09);
  const greens = ['#4caf50', '#5fbf4a', '#3e9a45', '#7cc84a'];
  const g = C(greens[Math.floor(r(2) * greens.length)]);
  if (r(3) < 0.5) for (let i = 0; i < 3; i++) b.cone(x, h * (0.35 + i * 0.25), z, 0.55 - i * 0.13, 0.55, g, d === 'low' ? 5 : 7);
  else { b.sphere(x, h * 0.75, z, 0.45 + r(4) * 0.2, g, d === 'low' ? 5 : 7, 1, 0.9, 1, Math.floor(r(5) * 99)); b.sphere(x + 0.2, h * 0.95, z - 0.1, 0.28, g, 5); }
};
const flowerBed: Prop = (b, x, z, r) => {
  const cs = ['#ff6fb5', '#ffffff', '#a77bff', '#ffd23f'];
  for (let i = 0; i < 5; i++) {
    const fx = x + (r(10 + i) - 0.5) * 0.9, fz = z + (r(20 + i) - 0.5) * 0.9;
    b.cylinder(fx, 0, fz, 0.015, 0.16, C('#3e8f3a'), 3);
    b.sphere(fx, 0.18, fz, 0.06, C(cs[i % 4]), 5);
  }
};
const rock = (col: string): Prop => (b, x, z, r) => {
  const s = 0.25 + r(1) * 0.45;
  b.sphere(x, s * 0.4, z, s, C(col), 5, 1.2, 0.75, 1, Math.floor(r(2) * 999));
};
const fence: Prop = (b, x, z, r) => {
  const a = r(1) * Math.PI;
  b.with(compose([x, 0, z], a), () => {
    for (const px of [-0.6, 0, 0.6]) b.box(px, 0.3, 0, 0.1, 0.6, 0.1, C('#c49a6c'));
    b.box(0, 0.42, 0, 1.4, 0.08, 0.05, C('#d9b07e'));
    b.box(0, 0.22, 0, 1.4, 0.08, 0.05, C('#d9b07e'));
  });
};
const mushroom = (cap: string): Prop => (b, x, z, r) => {
  const s = 0.5 + r(1) * 0.7;
  b.cylinder(x, 0, z, 0.08 * s, 0.35 * s, C('#f3ead6'), 6);
  b.sphere(x, 0.38 * s, z, 0.26 * s, C(cap), 8, 1, 0.55, 1);
  for (let i = 0; i < 3; i++) b.sphere(x + (r(5 + i) - 0.5) * 0.3 * s, 0.48 * s, z + (r(9 + i) - 0.5) * 0.3 * s, 0.04 * s, C('#ffffff'), 4);
};
const pine = (snow: boolean): Prop => (b, x, z, r, d) => {
  const h = 1 + r(1) * 0.8;
  b.cylinder(x, 0, z, 0.1, 0.3, C('#6b4423'), 5);
  for (let i = 0; i < 3; i++) {
    b.cone(x, 0.25 + i * h * 0.25, z, 0.5 - i * 0.12, h * 0.4, C('#2e7d5b'), d === 'low' ? 5 : 7);
    if (snow) b.cone(x, 0.25 + i * h * 0.25 + h * 0.22, z, 0.24 - i * 0.05, h * 0.18, C('#ffffff'), d === 'low' ? 5 : 7);
  }
};
const snowman: Prop = (b, x, z) => {
  b.sphere(x, 0.3, z, 0.3, C('#ffffff'), 8);
  b.sphere(x, 0.72, z, 0.21, C('#ffffff'), 8);
  b.sphere(x, 1.02, z, 0.15, C('#ffffff'), 8);
  b.with(compose([x, 1.02, z + 0.12], 0, 1, Math.PI / 2), () => b.cone(0, 0, 0, 0.035, 0.18, C('#ff8a3d'), 5));
  b.cylinder(x, 1.13, z, 0.13, 0.04, C('#241f33'), 8);
  b.cylinder(x, 1.15, z, 0.09, 0.16, C('#241f33'), 8);
};
const iceBlock: Prop = (b, x, z, r) => {
  const s = 0.4 + r(1) * 0.6;
  b.with(compose([x, s * 0.4, z], r(2) * 3, 1, (r(3) - 0.5) * 0.4), () => b.box(0, 0, 0, s, s * 0.9, s * 0.8, C('#bfe9ff'), C('#ffffff')));
};
const palm: Prop = (b, x, z, r) => {
  const lean = (r(1) - 0.5) * 0.5, h = 1.6 + r(2) * 0.6;
  let px = x, py = 0;
  for (let i = 0; i < 6; i++) {
    b.cylinder(px, py, z, 0.11 - i * 0.008, h / 6 + 0.02, C(i % 2 ? '#b07a3c' : '#9c6a30'), 5);
    py += h / 6; px += lean * 0.15;
  }
  for (let i = 0; i < 6; i++) b.with(compose([px, py, z], (i / 6) * Math.PI * 2, 1, 0.55), () => b.box(0, 0, 0.45, 0.22, 0.04, 0.9, C(i % 2 ? '#3fae4a' : '#5fc85a')));
  b.sphere(px, py - 0.08, z, 0.1, C('#7a4a26'), 5);
};
const umbrella: Prop = (b, x, z, r) => {
  b.with(compose([x, 0, z], 0, 1, (r(1) - 0.5) * 0.3), () => {
    b.cylinder(0, 0, 0, 0.03, 1.2, C('#ffffff'), 5);
    const cols = ['#ff5a3c', '#ffffff'];
    b.lathe([[0.75, 1.05], [0.5, 1.2], [0, 1.32]], 8, (i) => C(cols[i % 2]));
  });
  b.with(compose([x + 0.5, 0.03, z + 0.2], r(2) * 3), () => b.box(0, 0, 0, 0.9, 0.04, 0.45, C(['#ffd23f', '#4fc3ff', '#ff6fb5'][Math.floor(r(3) * 3)])));
};
const shell: Prop = (b, x, z, r) => {
  b.sphere(x, 0.08, z, 0.15, C(['#ffd6e8', '#fff4c2', '#ffd0b0'][Math.floor(r(1) * 3)]), 6, 1, 0.5, 1);
  if (r(2) < 0.4) { // a little crab
    b.sphere(x + 0.5, 0.12, z, 0.14, C('#ff5a3c'), 6, 1.3, 0.6, 1);
    for (const s of [-1, 1]) b.sphere(x + 0.5 + s * 0.2, 0.16, z + 0.1, 0.06, C('#ff5a3c'), 5);
  }
};
const lollipop: Prop = (b, x, z, r) => {
  const h = 0.9 + r(1) * 0.8;
  b.cylinder(x, 0, z, 0.04, h, C('#ffffff'), 5);
  const cols = ['#ff6fb5', '#ffd23f', '#7fd8ff', '#9be04a', '#c38bff'];
  b.with(compose([x, h + 0.25, z], r(2) * 3), () => {
    b.with(compose([0, 0, 0], 0, 1, Math.PI / 2), () => b.cylinder(0, -0.06, 0, 0.32, 0.12, C(cols[Math.floor(r(3) * cols.length)]), 10));
    b.with(compose([0, 0, 0.07], 0, 1, Math.PI / 2), () => b.cylinder(0, 0, 0, 0.18, 0.01, C('#ffffff'), 10));
  });
};
const gumdrop: Prop = (b, _x, _z, r) => {
  const cols = ['#ff4f9a', '#ffd23f', '#5fd36b', '#7fb8ff', '#ff8a3d'];
  const s = 0.3 + r(1) * 0.35;
  b.lathe([[s, 0], [s * 0.95, s * 0.5], [s * 0.6, s * 0.95], [0, s * 1.1]], 8, C(cols[Math.floor(r(2) * cols.length)]), 3, 0.08);
};
const cane: Prop = (b, x, z, r) => {
  const h = 1.2 + r(1) * 0.6;
  for (let i = 0; i < 8; i++) b.cylinder(x, (i * h) / 8, z, 0.07, h / 8, C(i % 2 ? '#ffffff' : '#ff3d5a'), 6);
  b.with(compose([x + 0.15, h, z], 0, 1, 0, -1.2), () => b.cylinder(0, 0, 0, 0.07, 0.3, C('#ff3d5a'), 6));
};
const reeds: Prop = (b, x, z, r) => {
  for (let i = 0; i < 5; i++) {
    const fx = x + (r(10 + i) - 0.5) * 0.5, fz = z + (r(20 + i) - 0.5) * 0.5, h = 0.6 + r(30 + i) * 0.7;
    b.with(compose([fx, 0, fz], 0, 1, (r(40 + i) - 0.5) * 0.3), () => {
      b.cylinder(0, 0, 0, 0.025, h, C('#6f8f3a'), 4);
      if (i % 2) b.cylinder(0, h, 0, 0.05, 0.22, C('#6b4423'), 5);
    });
  }
};
const lilypad: Prop = (b, x, z, r) => {
  b.disc(x, 0.02, z, 0.6 + r(1) * 0.4, C('#3d6b4a'), 10);
  b.disc(x + 0.1, 0.04, z, 0.28, C('#5fae5a'), 8);
  if (r(2) < 0.4) b.sphere(x + 0.1, 0.1, z, 0.08, C('#ff8fd0'), 6);
};
const log: Prop = (b, x, z, r) => {
  b.with(compose([x, 0.18, z], r(1) * 3, 1, 0, Math.PI / 2), () => b.cylinder(0, -0.6, 0, 0.18, 1.2, C('#6b4a2a'), 7));
};
const asteroid: Prop = (b, x, z, r) => {
  const s = 0.3 + r(1) * 0.6;
  b.sphere(x, 0.6 + r(2) * 2.4, z, s, C(['#8a8098', '#6f6680', '#a89cb8'][Math.floor(r(3) * 3)]), 6, 1.2, 0.9, 1, Math.floor(r(4) * 999));
};
const crystal: Prop = (b, x, z, r) => {
  for (let i = 0; i < 3; i++) b.with(compose([x + (r(10 + i) - 0.5) * 0.4, 0, z + (r(20 + i) - 0.5) * 0.4], r(30 + i) * 3, 1, (r(40 + i) - 0.5) * 0.6), () => b.cone(0, 0, 0, 0.12, 0.5 + r(50 + i) * 0.5, C(['#9be7ff', '#c38bff', '#ff8fd0'][i]), 4));
};

const WORLDS: Record<LandscapeId, WorldDef> = {
  meadow: {
    light: L('#cfeeff', '#7c9a4a', '#fff2cc', '#cfe9ff', 16, 34),
    ground: ['#86c95a', '#7cbd52'],
    frame: '#8b5a2b',
    props: [tree, tree, tree, flowerBed, flowerBed, rock('#a8a39a'), fence, mushroom('#ff5a3c')],
    extra: (b, R) => {
      // Rolling hills on the horizon.
      for (let i = 0; i < 4; i++) { const a = -Math.PI / 2 + (i - 1.5) * 0.55, rr = R + 5.5; b.sphere(Math.cos(a) * rr, -0.9, Math.sin(a) * rr, 1.8 + (i % 2) * 0.7, C(i % 2 ? '#6fb84a' : '#79c552'), 8, 1.4, 0.8, 1.1, i + 3); }
    },
  },
  volcano: {
    light: L('#ffb08a', '#3a1a14', '#ffcf9a', '#5a1f14', 14, 30, '#2e0e0a'),
    ground: ['#3d2b2b', '#33231f'],
    frame: '#1f1414',
    props: [rock('#5a4a48'), rock('#4a3a3a'), rock('#6b5a55'), crystal],
    extra: (b, R) => {
      b.with(compose([0, -0.6, -R - 5]), () => b.lathe([[4.2, 0], [3.3, 2], [1.8, 4.2], [1.3, 4], [0, 3.7]], 10, (i) => C(i < 2 ? '#4a3330' : '#3a2725'), 17, 0.12));
    },
    glow: (b, R) => {
      // Lava: the volcano's crater, pools and cracks glow by themselves.
      b.disc(0, 3.35, -R - 5, 1.35, C('#ff7a1a'), 10);
      // Lava running down the front of the volcano, and glowing pools.
      for (let i = 0; i < 4; i++) b.box((i - 1.5) * 0.4, 2.4 - i * 0.55, -R - 5 + 1.2 + i * 0.5, 0.35, 0.12, 0.6, C('#ff6a1a'));
      for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2 + 0.4, rr = R + 2.5 + (i % 3) * 1.4; b.disc(Math.cos(a) * rr, -0.57, Math.sin(a) * rr, 0.5 + (i % 2) * 0.4, C(i % 2 ? '#ff8a1f' : '#ff5a1a'), 9); }
    },
  },
  glacier: {
    light: L('#e8f7ff', '#9fc4d8', '#ffffff', '#e4f3ff', 15, 32),
    ground: ['#f2f8ff', '#e3eff9'],
    frame: '#6e8fae',
    props: [pine(true), pine(true), iceBlock, iceBlock, snowman, rock('#cfe3f0')],
    extra: (b, R) => { for (let i = 0; i < 4; i++) { const a = -Math.PI / 2 + (i - 1.5) * 0.5, rr = R + 5.2; b.cone(Math.cos(a) * rr, -0.7, Math.sin(a) * rr, 1.6 + (i % 2) * 0.6, 3 + (i % 3), C(i % 2 ? '#dff1ff' : '#c4e2f7'), 6); } },
  },
  beach: {
    light: L('#bfeaff', '#e8cf8a', '#fff4d6', '#c9eeff', 16, 34),
    ground: ['#f2d896', '#ead08a'],
    frame: '#b07a3c',
    props: [palm, palm, umbrella, shell, shell, rock('#c9b48a')],
    extra: (b, R) => {
      // The sea all round, with a few waves.
      b.ring(0, -1.05, 0, R + 4, R + 45, C('#3fb2f0'), 24);
      b.ring(0, -1.02, 0, R + 6.6, R + 7.4, C('#ffffff'), 24);
    },
  },
  space: {
    light: L('#a9b6ff', '#2a1d4a', '#ffffff', '#0d0a24', 18, 40, '#0a0820'),
    ground: ['#3a3158', '#30284d'],
    frame: '#1a1533',
    props: [asteroid, asteroid, asteroid, crystal, crystal],
    extra: (b, R) => {
      b.sphere(-R - 4, 4, -R - 7, 2.6, C('#ff8a3d'), 12, 1, 1, 1);
      b.ring(-R - 4, 4, -R - 7, 3.3, 4.4, C('#ffd23f'), 20);
      b.sphere(R + 5, 5.5, -R - 4, 1.3, C('#5fe0d0'), 10);
    },
    glow: (b, R) => { for (let i = 0; i < 70; i++) b.box((hash(i, 1) - 0.5) * 70, 3 + hash(i, 2) * 18, (hash(i, 3) - 0.5) * 70 - 10, 0.12, 0.12, 0.12, C('#ffffff')); void R; },
  },
  candy: {
    light: L('#ffe3f4', '#f2a8d0', '#fff6fb', '#ffe0f2', 16, 34),
    ground: ['#ffc2e2', '#ffb6dc'],
    frame: '#ff7ab8',
    props: [lollipop, lollipop, gumdrop, gumdrop, cane, mushroom('#ff4f9a')],
    // Big frosted cake-hills on the horizon.
    extra: (b, R) => { for (let i = 0; i < 3; i++) { const a = -Math.PI / 2 + (i - 1) * 0.6, rr = R + 5.3; b.with(compose([Math.cos(a) * rr, -0.6, Math.sin(a) * rr]), () => { b.lathe([[1.6, 0], [1.5, 1], [0, 1.3]], 10, C(['#fff4fa', '#c9f0ff', '#fff1b8'][i % 3]), i + 5, 0.06); b.sphere(0, 1.35, 0, 0.25, C('#ff3d5a'), 8); }); } },
  },
  swamp: {
    light: L('#d4e6c0', '#3f4a2a', '#f3f0c8', '#9fb08a', 13, 29),
    ground: ['#5e7a3e', '#56713a'],
    frame: '#4a3a24',
    props: [reeds, reeds, lilypad, lilypad, mushroom('#c38bff'), log, tree],
  },
};

/** The light for a landscape. */
export function worldLight(id: string): Lighting {
  return (WORLDS[id as LandscapeId] ?? WORLDS.meadow).light;
}

/**
 * The board: chunky wooden frame, a slab, and one raised block per square
 * (blocked squares are holes, or brick walls in maze mini-games).
 */
export function boardMesh(layout: BoardLayout, landscape: string, walls: boolean): MeshData {
  const land = landscapeById(landscape);
  const def = WORLDS[land.id] ?? WORLDS.meadow;
  const b = new MeshBuilder();
  const light = C(land.light), dark = C(land.dark), frame = C(def.frame);
  for (const c of layout.cells) {
    if (c.blocked) {
      // Maze walls stand up; other blocked squares are dark holes in the board.
      if (walls) b.prism(shrink(c.poly, 0.01), -0.3, 0.42, C('#9c5a3c'), C('#7a4430'));
      else b.prism(c.poly, -0.32, -0.26, mixColor(frame, [0, 0, 0], 0.55), mixColor(frame, [0, 0, 0], 0.6));
      continue;
    }
    // Each square a slightly different height and shade: hand-made, not printed.
    const j = (hash(c.sq, 7) - 0.5) * 0.02;
    const shade = 1 + (hash(c.sq, 3) - 0.5) * 0.08;
    const top = (c.light ? light : dark).map((v) => Math.min(1, v * shade)) as Vec3;
    b.prism(shrink(c.poly, 0.012), -0.18, j, top, mixColor(top, [0, 0, 0], 0.25));
  }
  // Frame round the board, then the slab it sits on.
  const out = grow(layout.outline, 0.42);
  const inner = grow(layout.outline, 0.04);
  for (let i = 0; i < out.length; i++) {
    const j = (i + 1) % out.length;
    const quad: P2[] = [inner[i], inner[j], out[j], out[i]];
    b.prism(quad, -0.35, 0.07, mixColor(frame, [1, 1, 1], 0.12), frame);
  }
  b.prism(grow(layout.outline, 0.5), -0.75, -0.3, frame, mixColor(frame, [0, 0, 0], 0.3));
  return b.build();
}

/** The world round the board: ground, scenery, set pieces. Two meshes: lit, and glowing. */
export function worldMeshes(layout: BoardLayout, landscape: string, d: Detail): { lit: MeshData; glow: MeshData | null } {
  const land = landscapeById(landscape);
  const def = WORLDS[land.id] ?? WORLDS.meadow;
  const b = new MeshBuilder();
  const R = Math.max(layout.hx, layout.hz);
  // A chunky floating island of the landscape's ground, like a toy diorama.
  const segs = d === 'low' ? 16 : 24;
  const island = R + 7;
  const g0 = C(def.ground[0]), g1 = C(def.ground[1]);
  const cliff = mixColor(g1, C(def.frame), 0.55), under = mixColor(cliff, [0, 0, 0], 0.35);
  const rim = (s: number) => island * (0.92 + hash(s % segs, 5) * 0.14);
  const pt = (s: number, r: number, y: number): Vec3 => { const a = (s / segs) * Math.PI * 2; return [Math.cos(a) * r, y, Math.sin(a) * r]; };
  for (let s = 0; s < segs; s++) {
    const col = s % 2 ? g0 : g1;
    b.tri([0, -0.62, 0], pt(s + 1, rim(s + 1), -0.62), pt(s, rim(s), -0.62), col);
    b.quad(pt(s, rim(s), -0.62), pt(s + 1, rim(s + 1), -0.62), pt(s + 1, rim(s + 1) * 0.97, -1.6), pt(s, rim(s) * 0.97, -1.6), cliff);
    b.quad(pt(s, rim(s) * 0.97, -1.6), pt(s + 1, rim(s + 1) * 0.97, -1.6), pt(s + 1, rim(s + 1) * 0.6, -3.4 - hash(s + 1, 9) * 1.5), pt(s, rim(s) * 0.6, -3.4 - hash(s, 9) * 1.5), under);
    b.tri(pt(s, rim(s) * 0.6, -3.4 - hash(s, 9) * 1.5), pt(s + 1, rim(s + 1) * 0.6, -3.4 - hash(s + 1, 9) * 1.5), [0, -6.5, 0], mixColor(under, [0, 0, 0], 0.3));
  }
  // Scenery round the board, keeping the bottom player's view of their own pieces clear.
  const n = d === 'low' ? 30 : 56;
  let placed = 0;
  for (let i = 0; placed < n && i < n * 8; i++) {
    const a = hash(i, 11) * Math.PI * 2;
    const rr = R + 1.3 + hash(i, 12) * (island - R - 2.2);
    const x = Math.cos(a) * rr, z = Math.sin(a) * rr;
    // In front of the board (towards the camera) only far out, where it frames the view.
    if (z > 0 && Math.abs(x) < R + 1.5 && z < R + 3.2) continue;
    const prop = def.props[Math.floor(hash(i, 13) * def.props.length)];
    b.with(compose([x, -0.6, z], hash(i, 14) * 6, 1.25), () => prop(b, 0, 0, (k) => hash(i, 20 + k), d));
    placed++;
  }
  def.extra?.(b, R, d);
  let glow: MeshData | null = null;
  if (def.glow) { const g = new MeshBuilder(); def.glow(g, R, d); glow = g.build(); }
  return { lit: b.build(), glow };
}

function grow(poly: P2[], by: number): P2[] {
  const n = poly.length;
  const cx = poly.reduce((s, p) => s + p[0], 0) / n, cz = poly.reduce((s, p) => s + p[1], 0) / n;
  return poly.map(([x, z]) => {
    const dx = x - cx, dz = z - cz, l = Math.hypot(dx, dz) || 1;
    // Push corners out along the corner direction, scaled so edges move by `by`.
    const k = by / Math.cos(Math.PI / n);
    return [x + (dx / l) * k, z + (dz / l) * k];
  });
}
function shrink(poly: P2[], by: number): P2[] { return grow(poly, -by); }
