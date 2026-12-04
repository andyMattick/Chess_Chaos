import { COLOURWAYS, parseSkin, type BaseSkinId, type Palette, type SkinId } from '../../content/cosmetics';
import { setSkinById } from '../../content/collections';
import { PALETTES } from '../skins';
import { SET_PALETTES } from '../setSkins';
import { compose, multiply, rgb, rotationX, scaling, translation } from './math';
import { MeshBuilder, type MeshData } from './mesh';

/**
 * The 3D art (theme module): turned classic pieces, the skins as 3D
 * characters, and the extra shapes the board needs. Everything is built from
 * chunky, slightly wonky primitives so it looks hand-made and toy-like, not
 * polished (owner, 2026-11-29). An artist's set can replace this file:
 * Board3D only asks it for meshes.
 *
 * Every piece stands on y = 0, faces +z, and fits in a 1 x 1 square.
 */

export type Detail = 'low' | 'high';

/** Heights by piece type, so a king is always taller than a pawn whatever it is dressed as. */
export const TYPE_SCALE: Record<string, number> = { pawn: 0.74, knight: 0.86, bishop: 0.88, rook: 0.88, queen: 0.96, king: 1 };

const C = (hex: string) => rgb(hex);

/** Colours for the classic set, per army (3rd and 4th armies get their own). */
const CLASSIC: Record<string, { body: string; trim: string }> = {
  p1: { body: '#f3e6c8', trim: '#c9a56a' },
  p2: { body: '#3d3350', trim: '#1f1a2c' },
  p3: { body: '#ffcf3a', trim: '#c99712' },
  p4: { body: '#45c7a8', trim: '#22806b' },
};

/** Turn a hex colour's hue (third and fourth armies wear their friends' looks, recoloured). */
function hueShift(hex: string, deg: number): string {
  if (!deg) return hex;
  const [r, g, b] = rgb(hex);
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2;
  let h = 0, s = 0;
  if (mx !== mn) {
    const d = mx - mn;
    s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
    h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h /= 6;
  }
  h = (h + deg / 360) % 1;
  const f = (n: number) => {
    const k = (n + h * 12) % 12, a = s * Math.min(l, 1 - l);
    return Math.round((l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))) * 255);
  };
  return `#${[f(0), f(8), f(4)].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

/** Which body and colours a skin uses for one army. */
export function skinLook(skin: SkinId, owner: string): { base: BaseSkinId; pal: Palette } {
  const side = owner === 'p1' || owner === 'p3' ? 'p1' : 'p2';
  const hue = owner === 'p3' ? 150 : owner === 'p4' ? 200 : 0;
  const parsed = parseSkin(skin);
  let base: BaseSkinId = parsed.base;
  let pal: Palette | undefined;
  if (parsed.set) {
    const def = setSkinById(skin);
    base = def?.fallback.base ?? 'gremlin';
    pal = SET_PALETTES[parsed.set]?.[side] ?? COLOURWAYS.find((c) => c.id === def?.fallback.colourway)?.[side];
  } else if (parsed.colourway) {
    pal = COLOURWAYS.find((c) => c.id === parsed.colourway)?.[side];
  }
  if (base !== 'classic' && !pal) pal = PALETTES[base as Exclude<BaseSkinId, 'classic'>][side];
  const p = pal ?? { body: '#ccc', shade: '#999', belly: '#eee', ink: '#222', eye: '#fff' };
  return { base, pal: { body: hueShift(p.body, hue), shade: hueShift(p.shade, hue), belly: hueShift(p.belly, hue), ink: p.ink, eye: hueShift(p.eye, hue) } };
}

// ---------------------------------------------------------------- classic

/** Lathe profiles (radius, height) for the turned wooden set. */
const PROFILES: Record<string, [number, number][]> = {
  pawn: [[0.3, 0], [0.31, 0.05], [0.25, 0.09], [0.18, 0.12], [0.12, 0.3], [0.17, 0.33], [0.17, 0.36], [0.1, 0.39]],
  rook: [[0.32, 0], [0.33, 0.06], [0.26, 0.1], [0.21, 0.14], [0.19, 0.46], [0.24, 0.5], [0.25, 0.62], [0.17, 0.62], [0.17, 0.58], [0, 0.58]],
  bishop: [[0.31, 0], [0.32, 0.05], [0.24, 0.09], [0.16, 0.13], [0.11, 0.44], [0.18, 0.47], [0.18, 0.5], [0.11, 0.52], [0.15, 0.6], [0.16, 0.68], [0.12, 0.76], [0.05, 0.81], [0, 0.82]],
  queen: [[0.33, 0], [0.34, 0.06], [0.26, 0.1], [0.18, 0.15], [0.12, 0.52], [0.2, 0.56], [0.2, 0.59], [0.13, 0.62], [0.2, 0.76], [0.23, 0.8], [0.14, 0.8], [0, 0.82]],
  king: [[0.34, 0], [0.35, 0.06], [0.27, 0.1], [0.19, 0.15], [0.13, 0.56], [0.21, 0.6], [0.21, 0.63], [0.14, 0.66], [0.21, 0.8], [0.22, 0.84], [0.1, 0.86], [0, 0.86]],
  knight: [[0.32, 0], [0.33, 0.06], [0.25, 0.1], [0.19, 0.14], [0.18, 0.24], [0.21, 0.27], [0, 0.27]],
};

function classicPiece(b: MeshBuilder, type: string, owner: string, d: Detail) {
  const col = CLASSIC[owner] ?? CLASSIC.p1;
  const body = C(col.body), trim = C(col.trim);
  const segs = d === 'low' ? 10 : 16;
  const prof = PROFILES[type] ?? PROFILES.pawn;
  // A darker band where the base meets the stem, like a carved groove.
  b.lathe(prof, segs, (i) => (i === 1 || i === 4 ? trim : body), type.length, 0.03);
  if (type === 'pawn') b.sphere(0, 0.48, 0, 0.13, body, segs);
  if (type === 'rook') {
    // Battlements.
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * Math.PI * 2;
      b.with(compose([Math.cos(a) * 0.21, 0.66, Math.sin(a) * 0.21], -a), () => b.box(0, 0, 0, 0.07, 0.09, 0.09, body));
    }
  }
  if (type === 'bishop') b.with(compose([0, 0.68, 0.0], 0, 1, 0.5), () => b.box(0, 0, 0.11, 0.2, 0.05, 0.05, trim));
  if (type === 'queen') {
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      b.sphere(Math.cos(a) * 0.19, 0.84, Math.sin(a) * 0.19, 0.035, trim, 6);
    }
    b.sphere(0, 0.88, 0, 0.06, body, 8);
  }
  if (type === 'king') {
    b.box(0, 0.97, 0, 0.06, 0.2, 0.06, trim);
    b.box(0, 0.99, 0, 0.18, 0.06, 0.06, trim);
  }
  if (type === 'knight') {
    // Carved horse head: neck, head and muzzle tilted forward, ears and a mane.
    b.with(compose([0, 0.27, -0.02], 0, 1, -0.25), () => {
      b.box(0, 0.2, 0, 0.24, 0.42, 0.3, body);
      b.with(compose([0, 0.36, 0.08], 0, 1, 0.9), () => b.box(0, 0, 0.1, 0.2, 0.18, 0.32, body));
      b.box(0.06, 0.47, -0.04, 0.05, 0.12, 0.05, body);
      b.box(-0.06, 0.47, -0.04, 0.05, 0.12, 0.05, body);
      b.box(0, 0.22, -0.16, 0.08, 0.4, 0.06, trim);
      b.sphere(0.1, 0.36, 0.1, 0.03, trim, 5);
      b.sphere(-0.1, 0.36, 0.1, 0.03, trim, 5);
    });
  }
}

// ------------------------------------------------------------ characters

interface Kit { b: MeshBuilder; pal: Palette; d: Detail; seed: number }

const eyes = ({ b, pal, d }: Kit, y: number, z: number, gap = 0.09, r = 0.06) => {
  const s = d === 'low' ? 6 : 8;
  for (const x of [-gap, gap]) {
    b.sphere(x, y, z, r, C('#ffffff'), s);
    b.sphere(x, y + 0.005, z + r * 0.7, r * 0.5, C(pal.eye === '#fff' || pal.eye === '#ffffff' ? pal.ink : pal.eye), s);
    b.sphere(x, y + 0.005, z + r * 0.95, r * 0.24, C(pal.ink), 5);
  }
};

const blob = (k: Kit, h: number, w = 0.3) => {
  const { b, pal, d, seed } = k;
  const s = d === 'low' ? 8 : 12;
  b.sphere(0, h * 0.5, 0, w, C(pal.body), s, 1, h / (2 * w), 1, seed);
  b.sphere(0, h * 0.42, w * 0.55, w * 0.62, C(pal.belly), s, 0.9, (h / (2 * w)) * 0.8, 0.5);
  // Little feet.
  b.sphere(-0.12, 0.04, 0.08, 0.08, C(pal.shade), 6, 1.1, 0.6, 1.4);
  b.sphere(0.12, 0.04, 0.08, 0.08, C(pal.shade), 6, 1.1, 0.6, 1.4);
};

/** One builder per skin. `h` is the body height (the type hat goes on top). Returns the top of the head. */
const BODIES: Record<Exclude<BaseSkinId, 'classic'>, (k: Kit, h: number) => number> = {
  gremlin: (k, h) => {
    blob(k, h);
    const { b, pal } = k;
    eyes(k, h * 0.68, 0.24);
    for (const s of [-1, 1]) b.with(compose([s * 0.27, h * 0.75, 0], 0, 1, 0, s * -1.15), () => b.cone(0, 0, 0, 0.08, 0.22, C(pal.shade), 5));
    b.with(compose([0, h * 0.48, 0.3], 0, 1, 0.2), () => b.box(0, 0, 0, 0.14, 0.03, 0.02, C(pal.ink)));
    return h;
  },
  robot: (k, h) => {
    const { b, pal } = k;
    b.box(0, h * 0.3, 0, 0.42, h * 0.5, 0.36, C(pal.body), C(pal.shade));
    b.box(0, h * 0.3, 0.19, 0.24, h * 0.22, 0.03, C(pal.belly));
    b.box(0, h * 0.72, 0, 0.36, h * 0.3, 0.32, C(pal.body), C(pal.shade));
    b.box(-0.08, h * 0.74, 0.17, 0.08, 0.06, 0.02, C(pal.eye));
    b.box(0.08, h * 0.74, 0.17, 0.08, 0.06, 0.02, C(pal.eye));
    b.box(0, h * 0.63, 0.17, 0.16, 0.025, 0.02, C(pal.ink));
    b.cylinder(0, h * 0.87, 0, 0.015, 0.12, C(pal.ink), 5);
    b.sphere(0, h * 0.87 + 0.13, 0, 0.04, C(pal.belly), 6);
    for (const s of [-1, 1]) b.box(s * 0.25, h * 0.32, 0, 0.07, h * 0.36, 0.1, C(pal.shade));
    return h * 0.88;
  },
  ghost: (k, h) => {
    const { b, pal, d } = k;
    const segs = d === 'low' ? 10 : 14;
    // Bell body with a wavy hem.
    b.lathe([[0.3, 0.02], [0.29, h * 0.35], [0.25, h * 0.65], [0.16, h * 0.86], [0, h]], segs, C(pal.body), 11, 0.12);
    for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2; b.sphere(Math.cos(a) * 0.25, 0.03, Math.sin(a) * 0.25, 0.07, C(pal.shade), 6); }
    eyes(k, h * 0.66, 0.2, 0.08, 0.055);
    b.sphere(0, h * 0.48, 0.24, 0.04, C(pal.ink), 6, 1, 1.3, 0.6);
    return h;
  },
  critter: (k, h) => {
    blob(k, h);
    const { b, pal } = k;
    eyes(k, h * 0.66, 0.25);
    for (const s of [-1, 1]) { b.sphere(s * 0.18, h * 0.95, 0, 0.1, C(pal.body), 7, 1, 1, 0.5); b.sphere(s * 0.18, h * 0.95, 0.03, 0.06, C(pal.belly), 6, 1, 1, 0.4); }
    b.sphere(0, h * 0.5, 0.3, 0.035, C(pal.ink), 5);
    b.sphere(0, h * 0.3, -0.3, 0.09, C(pal.shade), 6);
    return h;
  },
  veggie: (k, h) => {
    const { b, pal, d } = k;
    const segs = d === 'low' ? 8 : 12;
    b.lathe([[0.05, 0], [0.24, h * 0.2], [0.3, h * 0.55], [0.24, h * 0.82], [0, h * 0.9]], segs, C(pal.body), 5, 0.1);
    eyes(k, h * 0.6, 0.25);
    for (let i = 0; i < 4; i++) b.with(compose([0, h * 0.86, 0], (i / 4) * Math.PI * 2, 1, 0.5), () => b.box(0, 0.1, 0.04, 0.08, 0.22, 0.02, C('#4caf50')));
    return h * 0.95;
  },
  dog: (k, h) => {
    blob(k, h);
    const { b, pal } = k;
    eyes(k, h * 0.7, 0.24);
    b.sphere(0, h * 0.52, 0.29, 0.1, C(pal.belly), 7, 1.2, 0.8, 1);
    b.sphere(0, h * 0.57, 0.38, 0.04, C(pal.ink), 6);
    for (const s of [-1, 1]) b.with(compose([s * 0.27, h * 0.72, 0], 0, 1, 0, s * 0.35), () => b.sphere(0, -0.08, 0, 0.09, C(pal.shade), 7, 0.6, 1.6, 1));
    b.with(compose([0, h * 0.35, -0.28], 0, 1, -0.9), () => b.cylinder(0, 0, 0, 0.03, 0.18, C(pal.body), 5));
    return h;
  },
  fish: (k, h) => {
    const { b, pal, d } = k;
    const s = d === 'low' ? 8 : 12;
    b.sphere(0, h * 0.5, 0, 0.27, C(pal.body), s, 0.8, h / 0.54, 1.15, k.seed);
    b.sphere(0, h * 0.42, 0.1, 0.18, C(pal.belly), s, 0.75, h / 0.4, 1);
    b.with(compose([0, h * 0.5, -0.34], 0, 1), () => { b.with(rotationX(0.5), () => b.box(0, 0.08, 0, 0.04, 0.2, 0.14, C(pal.shade))); b.with(rotationX(-0.5), () => b.box(0, -0.08, 0, 0.04, 0.2, 0.14, C(pal.shade))); });
    b.with(compose([0, h * 0.96, 0], 0, 1), () => b.box(0, 0, 0, 0.03, 0.14, 0.24, C(pal.shade)));
    eyes(k, h * 0.62, 0.26, 0.1, 0.06);
    b.sphere(0, h * 0.42, 0.33, 0.04, C(pal.ink), 6, 1.4, 0.6, 0.6);
    return h;
  },
  slime: (k, h) => {
    const { b, pal, d } = k;
    const segs = d === 'low' ? 10 : 14;
    b.lathe([[0.33, 0], [0.32, h * 0.18], [0.27, h * 0.45], [0.17, h * 0.75], [0.06, h * 0.95], [0, h]], segs, C(pal.body), 9, 0.18);
    for (let i = 0; i < 5; i++) { const a = (i / 5) * Math.PI * 2 + 0.3; b.sphere(Math.cos(a) * 0.3, 0.04, Math.sin(a) * 0.3, 0.06, C(pal.shade), 6, 1, 0.6, 1); }
    b.sphere(-0.1, h * 0.65, 0.12, 0.05, C(pal.belly), 6);
    eyes(k, h * 0.48, 0.24);
    return h;
  },
  muncher: (k, h) => {
    const { b, pal, d } = k;
    const s = d === 'low' ? 10 : 14;
    b.sphere(0, h * 0.5, 0, 0.32, C(pal.body), s, 1, h / 0.64, 1, k.seed);
    // A huge mouth with teeth.
    b.sphere(0, h * 0.36, 0.2, 0.2, C(pal.belly), s, 1.1, 0.45, 0.6);
    for (const x of [-0.1, 0, 0.1]) b.box(x, h * 0.44, 0.31, 0.05, 0.06, 0.02, C('#ffffff'));
    eyes(k, h * 0.76, 0.22, 0.1, 0.07);
    return h;
  },
  wolf: (k, h) => {
    blob(k, h, 0.29);
    const { b, pal } = k;
    eyes(k, h * 0.72, 0.23);
    b.with(compose([0, h * 0.55, 0.28], 0, 1, Math.PI / 2), () => b.cone(0, 0, 0, 0.1, 0.16, C(pal.belly), 6));
    b.sphere(0, h * 0.55, 0.45, 0.035, C(pal.ink), 5);
    for (const s of [-1, 1]) b.with(compose([s * 0.15, h * 0.92, 0], 0, 1, 0, s * -0.3), () => b.cone(0, 0, 0, 0.08, 0.2, C(pal.shade), 4));
    return h;
  },
  dino: (k, h) => {
    blob(k, h);
    const { b, pal } = k;
    eyes(k, h * 0.7, 0.24);
    for (let i = 0; i < 4; i++) b.with(compose([0, h * (0.95 - i * 0.2), -0.14 - i * 0.05], 0, 1, -0.6 - i * 0.2), () => b.cone(0, 0, 0, 0.07, 0.14, C(pal.shade), 4));
    b.with(compose([0, 0.12, -0.3], 0, 1, -1.2), () => b.cone(0, 0, 0, 0.1, 0.3, C(pal.body), 6));
    return h;
  },
  alien: (k, h) => {
    const { b, pal, d } = k;
    const s = d === 'low' ? 8 : 12;
    b.cylinder(0, 0, 0, 0.18, h * 0.45, C(pal.shade), s, 0.14);
    b.sphere(0, h * 0.68, 0, 0.27, C(pal.body), s, 1, 1.05, 0.95, k.seed);
    for (const x of [-0.1, 0.1]) b.sphere(x, h * 0.68, 0.2, 0.08, C(pal.eye), 8, 0.9, 1.3, 0.6);
    for (const sx of [-1, 1]) {
      b.with(compose([sx * 0.1, h * 0.88, 0], 0, 1, 0, sx * -0.4), () => b.cylinder(0, 0, 0, 0.015, 0.2, C(pal.ink), 4));
      b.sphere(sx * 0.19, h * 0.88 + 0.19, 0, 0.04, C(pal.belly), 6);
    }
    return h * 0.95;
  },
  unicorn: (k, h) => {
    blob(k, h);
    const { b, pal } = k;
    eyes(k, h * 0.68, 0.24);
    b.with(compose([0, h * 0.9, 0.12], 0, 1, 0.35), () => b.cone(0, 0, 0, 0.06, 0.3, C('#ffd84a'), 6));
    for (let i = 0; i < 4; i++) b.sphere(0, h * (0.9 - i * 0.16), -0.24 - i * 0.02, 0.08, C(pal.belly), 6);
    return h;
  },
};

/**
 * Type hats: big and readable from every side, so you can tell a king from a
 * queen whatever the skin (owner: "readable from every angle").
 */
function typeHat(b: MeshBuilder, type: string, top: number, ink: string) {
  const gold = C('#ffd23f'), dark = C(ink), white = C('#ffffff'), red = C('#ff4f6a');
  if (type === 'king') {
    b.cylinder(0, top - 0.02, 0, 0.17, 0.08, gold, 8, 0.18);
    for (let k = 0; k < 5; k++) { const a = (k / 5) * Math.PI * 2; b.cone(Math.cos(a) * 0.15, top + 0.06, Math.sin(a) * 0.15, 0.045, 0.09, gold, 4); }
    b.box(0, top + 0.16, 0, 0.04, 0.14, 0.04, gold);
    b.box(0, top + 0.18, 0, 0.11, 0.04, 0.04, gold);
  } else if (type === 'queen') {
    b.cylinder(0, top - 0.02, 0, 0.15, 0.06, gold, 8, 0.16);
    for (let k = 0; k < 6; k++) { const a = (k / 6) * Math.PI * 2; b.sphere(Math.cos(a) * 0.15, top + 0.07, Math.sin(a) * 0.15, 0.035, k % 2 ? red : white, 5); }
    b.sphere(0, top + 0.08, 0, 0.06, red, 6);
  } else if (type === 'bishop') {
    // A tall pointed purple mitre with a gold band (purple, so it never looks like the knight's silver helmet).
    b.lathe([[0.13, 0], [0.12, 0.12], [0.07, 0.24], [0, 0.32]], 8, C('#9b6bff'));
    b.cylinder(0, 0, 0, 0.135, 0.04, gold, 8);
  } else if (type === 'rook') {
    b.cylinder(0, top - 0.03, 0, 0.17, 0.12, C('#b9b2a8'), 8);
    for (let k = 0; k < 4; k++) { const a = (k / 4) * Math.PI * 2 + 0.4; b.box(Math.cos(a) * 0.14, top + 0.12, Math.sin(a) * 0.14, 0.08, 0.07, 0.08, C('#cfc8be')); }
  } else if (type === 'knight') {
    // A knight's helmet with a plume.
    b.sphere(0, top, 0, 0.16, C('#c7ced8'), 8, 1, 0.6, 1);
    b.with(compose([0, top + 0.08, -0.02], 0, 1, -0.4), () => b.box(0, 0.1, 0, 0.06, 0.24, 0.28, red));
    b.box(0, top - 0.02, 0.14, 0.2, 0.03, 0.03, dark);
  }
  void white;
}

/**
 * The hat sits on the head, well bigger than life so it reads from across the
 * board on a phone (weekly check 2026-12-03: at 1.3 the far army's hats were
 * too small to tell a rook from a knight).
 */
export const HAT_SCALE = 1.6;
const hatShift = (b: MeshBuilder, type: string, top: number, ink: string) => {
  b.with(multiply(translation(0, type === 'bishop' ? top - 0.04 : top, 0), scaling(HAT_SCALE)), () => typeHat(b, type, 0, ink));
};

/** A piece's mesh: a turned classic piece, or a skin character wearing its type hat. */
export function pieceMesh(skin: SkinId, type: string, owner: string, d: Detail, seed: number): MeshData {
  const b = new MeshBuilder();
  const look = skinLook(skin, owner);
  const s = TYPE_SCALE[type] ?? 0.85;
  if (type === 'wall') {
    // CARD-10: a scrappy brick wall.
    b.box(0, 0.3, 0, 0.84, 0.6, 0.84, C('#c8553d'));
    for (const y of [0.15, 0.3, 0.45]) b.box(0, y, 0, 0.86, 0.025, 0.86, C('#5a2e1c'));
  } else if (look.base === 'classic') {
    b.with(scaling(1.32), () => classicPiece(b, type, owner, d));
  } else {
    const h = 0.62;
    b.with(scaling(s * 1.45), () => {
      const top = BODIES[look.base as Exclude<BaseSkinId, 'classic'>](kit(b, look.pal, d, seed), h);
      hatShift(b, type, top, look.pal.ink);
    });
  }
  return b.build();
}

function kit(b: MeshBuilder, pal: Palette, d: Detail, seed: number): Kit { return { b, pal, d, seed }; }

/** Costume party: a mystery sack instead of the piece. */
export function mysteryMesh(owner: string): MeshData {
  const b = new MeshBuilder();
  const col = owner === 'p1' ? '#e8e0ff' : '#5b4a8a';
  b.sphere(0, 0.32, 0, 0.3, C(col), 10, 1, 1.1, 1, 7);
  b.cone(0, 0.62, 0, 0.1, 0.12, C(col), 6);
  b.cylinder(0, 0.6, 0, 0.11, 0.04, C('#ffd23f'), 8);
  return b.build();
}
