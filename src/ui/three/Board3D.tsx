import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { inCheck } from '../../core/movegen';
import { hillSquares } from '../../core/modes';
import { baseType, pieceType } from '../../core/pieces';
import type { GameState } from '../../core/types';
import { skinFor } from '../../content/cosmetics';
import { landscapeById } from '../landscapes';
import { FxLayer } from '../effects';
import type { BoardProps } from '../Board';
import { clampOrbit, fitDistance, project, rayAt, viewOf, type Orbit } from './camera';
import { boardLayout, pickSquare, pieceScale, tapHeight, TOP, type P2, type TapPiece } from './layout';
import { clamp, compose, easeInOut, easeOutBack, rgb, rgba, type Mat4, type Vec3 } from './math';
import { MeshBuilder } from './mesh';
import { Renderer, type Draw, type GpuMesh } from './renderer';
import { mysteryMesh, pieceMesh, type Detail } from './theme3d';
import { boardMesh, worldLight, worldMeshes } from './worlds';

/**
 * The 3D board (owner, 2026-11-29: "make the boards and the world as 3d as we
 * can"). Same props as the SVG board, so every screen can use either. It
 * draws only when something changes (a move, the camera, an animation) to
 * save batteries, and uses less detail on phones. If WebGL fails, it shows
 * `fallback` (the SVG board) instead.
 */

export interface Board3DProps extends BoardProps { fallback: ReactNode; onTap?: () => void }

const DEFAULT_PITCH = 0.98;
const MOVE_MS = 460;
const JUMP_MS = 620;
const POP_MS = 420;
const FALL_MS = 900;

interface Anim { from: P2; to: P2; t0: number; ms: number; kind: 'slide' | 'jump' | 'pop' }
interface Fallen { key: string; mesh: string; at: P2; dir: P2; t0: number; rot: number }
interface Bit { at: Vec3; v: Vec3; col: string; t0: number }

function detailLevel(): Detail {
  const small = Math.min(screen.width, screen.height) < 600;
  const slow = (navigator.hardwareConcurrency ?? 8) <= 4;
  return small || slow ? 'low' : 'high';
}

/** Pieces that leap (knights and friends) jump; everything else slides with a little hop. */
function leaps(type: string) {
  const t = pieceType(type);
  return t.moves.every((m) => m.kind === 'leap') && baseType(type) !== 'king' && baseType(type) !== 'pawn';
}

function meshKey(state: GameState, id: number, skins: BoardProps['skins'], disguised: boolean): string {
  const p = state.pieces[id];
  if (disguised) return `mystery|${p.owner}`;
  if (p.type === 'wall') return 'wall';
  return `${skinFor(skins, p.owner, baseType(p.type))}|${baseType(p.type)}|${p.owner}|${p.id % 3}`;
}

export function Board3D(props: Board3DProps) {
  const { state, bottom, selected, targets, lastMove, showCoordinates, landscape, skins, overlays, fx, fallback, onTap } = props;
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const labelsRef = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const detail = useMemo(detailLevel, []);
  const layout = useMemo(() => boardLayout(state, bottom), [state.board, bottom, state.seats]); // eslint-disable-line react-hooks/exhaustive-deps
  const layoutKey = `${state.board.topology ?? 'rect'}|${state.board.width}x${state.board.height}|${bottom}|${state.board.blocked.map((b) => (b ? 1 : 0)).join('')}`;

  // Everything the draw loop needs lives in one ref, so drawing never waits on React.
  const g = useRef({
    r: null as Renderer | null,
    board: null as GpuMesh | null,
    world: null as GpuMesh | null,
    glow: null as GpuMesh | null,
    marks: null as GpuMesh | null,
    tints: null as GpuMesh | null,
    pieces: new Map<string, GpuMesh>(),
    orbit: { yaw: 0, pitch: DEFAULT_PITCH, dist: 14, tx: 0, tz: 0 } as Orbit,
    goal: null as Orbit | null,
    home: { yaw: 0, pitch: DEFAULT_PITCH, dist: 14, tx: 0, tz: 0 } as Orbit,
    moved: false,
    anims: new Map<number, Anim>(),
    fallen: [] as Fallen[],
    bits: [] as Bit[],
    raf: 0,
    vp: null as Mat4 | null,
    prev: null as GameState | null,
    prevLayout: '',
  });
  const latest = useRef(props);
  latest.current = props;

  // ---------- set up WebGL once ----------
  useEffect(() => {
    const canvas = canvasRef.current!;
    try {
      g.current.r = new Renderer(canvas, detail === 'low' ? 512 : 1024);
    } catch (e) {
      console.warn('3D board not available, using the flat board:', e);
      setFailed(true);
      return;
    }
    const lost = (e: Event) => { e.preventDefault(); setFailed(true); };
    canvas.addEventListener('webglcontextlost', lost);
    const ro = new ResizeObserver(() => {
      const r = stageRef.current!.getBoundingClientRect();
      setSize({ w: Math.round(r.width), h: Math.round(r.height) });
    });
    ro.observe(stageRef.current!);
    const st = g.current;
    return () => {
      ro.disconnect();
      canvas.removeEventListener('webglcontextlost', lost);
      cancelAnimationFrame(st.raf);
      st.raf = 0;
      // Not loseContext(): React may mount the same canvas again straight away (StrictMode).
      st.r = null;
      st.pieces.clear();
    };
  }, [detail]);

  const invalidate = () => {
    const st = g.current;
    if (!st.raf) st.raf = requestAnimationFrame(frame);
  };

  // ---------- canvas size and camera fit ----------
  useLayoutEffect(() => {
    const st = g.current, c = canvasRef.current;
    if (!st.r || !c || !size.w || !size.h) return;
    const dpr = Math.min(window.devicePixelRatio || 1, detail === 'low' ? 1.5 : 2);
    c.width = Math.round(size.w * dpr);
    c.height = Math.round(size.h * dpr);
    // Fit the board (with its frame, and room for the far pieces) to the stage. A tall stage
    // (phone) looks down more steeply so the far side stays big enough to read.
    const corners: Vec3[] = layout.outline.flatMap(([x, z]) => [[x * 1.07, 0.05, z * 1.07], [x, 1.1, z]] as Vec3[]);
    const home = { yaw: 0, pitch: size.w / size.h < 1.15 ? 1.1 : DEFAULT_PITCH, dist: 14, tx: 0, tz: 0 };
    home.dist = fitDistance(home, size.w / size.h, corners, 0.98);
    st.home = home;
    if (!st.moved || st.prevLayout !== layoutKey) { st.orbit = { ...home }; st.goal = null; st.moved = false; }
    st.prevLayout = layoutKey;
    invalidate();
  }, [size, layoutKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- static meshes: board and world ----------
  useEffect(() => {
    const st = g.current;
    if (!st.r) return;
    for (const m of [st.board, st.world, st.glow]) if (m) st.r.free(m);
    st.board = st.r.upload(boardMesh(layout, landscape, !!overlays?.walls));
    const w = worldMeshes(layout, landscape, detail);
    st.world = st.r.upload(w.lit);
    st.glow = w.glow ? st.r.upload(w.glow) : null;
    invalidate();
  }, [layoutKey, landscape, !!overlays?.walls, failed]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- marks on the board ----------
  const checked = useMemo(() => {
    const s = new Set<number>();
    for (const p of state.pieces) if (p.at >= 0 && p.type === 'king' && p.owner === state.turn && inCheck(state, p.owner)) s.add(p.at);
    return s;
  }, [state]);
  useEffect(() => {
    const st = g.current;
    if (!st.r) return;
    const land = landscapeById(landscape);
    const tints = new MeshBuilder(), marks = new MeshBuilder();
    const cell = (sq: number) => layout.bySq.get(sq);
    const H = TOP + 0.012;
    const shrink = (poly: P2[], k: number): P2[] => {
      const cx = poly.reduce((s, p) => s + p[0], 0) / poly.length, cz = poly.reduce((s, p) => s + p[1], 0) / poly.length;
      return poly.map(([x, z]) => [cx + (x - cx) * k, cz + (z - cz) * k]);
    };
    const tint = (sq: number, css: string) => { const c = cell(sq); if (c) tints.flat(shrink(c.poly, 0.96), H, rgba(css).slice(0, 3) as Vec3); };
    for (const c of layout.cells) {
      if (c.blocked) continue;
      const sq = c.sq;
      if (checked.has(sq)) tint(sq, '#ff2a2a');
      else if (overlays?.tint?.has(sq) && selected !== sq) tint(sq, overlays.tint.get(sq)!);
      else if (selected === sq || overlays?.pick === sq) tint(sq, '#50aaff');
      else if (lastMove && (lastMove.from === sq || lastMove.to === sq)) tint(sq, land.last);
    }
    if (['koth', 'hill-wars', 'battle-hill'].includes(state.mode)) for (const sq of hillSquares(state)) { const c = cell(sq); if (c) marks.outline(shrink(c.poly, 0.9), H + 0.004, 0.07, rgb('#ffcb2b')); }
    for (const sq of overlays?.glow ?? []) { const c = cell(sq); if (c) marks.outline(shrink(c.poly, 0.94), H + 0.006, 0.09, rgb('#ffe14a')); }
    if (overlays?.aim !== undefined) { const c = cell(overlays.aim); if (c) { marks.outline(shrink(c.poly, 0.98), H + 0.01, 0.11, rgb('#ff4f9a')); marks.ring(c.c[0], H + 0.01, c.c[1], 0.12, 0.2, rgb('#ff4f9a'), 16); } }
    const ps = pieceScale(layout);
    for (const m of targets) {
      const c = cell(m.to);
      if (!c) continue;
      const capture = state.sq[m.to] >= 0 || (!!state.enPassant && state.enPassant.square === m.to && state.pieces[m.piece].type === 'pawn');
      const hot = overlays?.targetColors?.get(m.to);
      const col = rgb(hot ?? (capture ? '#ff4f6a' : '#241f33'));
      if (capture) marks.outline(shrink(c.poly, 0.96), H + 0.008, 0.08, col);
      else marks.disc(c.c[0], H + 0.008, c.c[1], 0.15 * ps, col, 14);
    }
    for (const a of overlays?.arrows ?? []) {
      const f = cell(a.from)?.c, t = cell(a.to)?.c;
      if (!f || !t) continue;
      const col = rgb(a.color ?? '#ff4f9a');
      const dx = t[0] - f[0], dz = t[1] - f[1], len = Math.hypot(dx, dz) || 1, ux = dx / len, uz = dz / len;
      const w = 0.09, ex = t[0] - ux * 0.32, ez = t[1] - uz * 0.32;
      marks.quad([f[0] - uz * w, H + 0.02, f[1] + ux * w], [ex - uz * w, H + 0.02, ez + ux * w], [ex + uz * w, H + 0.02, ez - ux * w], [f[0] + uz * w, H + 0.02, f[1] - ux * w], col);
      marks.tri([ex - uz * 0.22, H + 0.02, ez + ux * 0.22], [t[0] - ux * 0.08, H + 0.02, t[1] - uz * 0.08], [ex + uz * 0.22, H + 0.02, ez - ux * 0.22], col);
    }
    // Fog: puffy clouds that hide the square.
    for (const sq of overlays?.fog ?? []) { const c = cell(sq); if (c) for (let i = 0; i < 3; i++) marks.sphere(c.c[0] + (i - 1) * 0.22, 0.28 + (i % 2) * 0.08, c.c[1] + ((i * 7) % 3 - 1) * 0.12, 0.26, rgb('#eef2f8'), 7, 1, 0.7, 1, sq * 3 + i); }
    for (const m of [st.tints, st.marks]) if (m) st.r.free(m);
    st.tints = tints.vertexCount ? st.r.upload(tints.build()) : null;
    st.marks = marks.vertexCount ? st.r.upload(marks.build()) : null;
    invalidate();
  }, [state, selected, targets, lastMove, overlays, layoutKey, landscape, checked, failed]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- piece animations: what moved, appeared or was knocked out ----------
  useLayoutEffect(() => {
    const st = g.current;
    const prev = st.prev;
    st.prev = state;
    if (!prev || prev === state || st.prevLayout !== layoutKey) { invalidate(); return; }
    const now = performance.now();
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const cell = (sq: number) => layout.bySq.get(sq)?.c;
    for (const p of state.pieces) {
      if (p.at < 0) continue;
      const was = prev.pieces[p.id];
      const to = cell(p.at);
      if (!to) continue;
      if (!was || was.at < 0) st.anims.set(p.id, { from: to, to, t0: now, ms: reduce ? 1 : POP_MS, kind: 'pop' });
      else if (was.at !== p.at) {
        const from = cell(was.at) ?? to;
        st.anims.set(p.id, { from, to, t0: now, ms: reduce ? 1 : leaps(p.type) ? JUMP_MS : MOVE_MS, kind: leaps(p.type) ? 'jump' : 'slide' });
      } else if (was.type !== p.type) st.anims.set(p.id, { from: to, to, t0: now, ms: reduce ? 1 : POP_MS, kind: 'pop' });
    }
    // Knocked over: pieces that were on the board and now are not.
    const mover = lastMove ? cell(lastMove.from) : null;
    for (const was of prev.pieces) {
      if (was.at < 0) continue;
      const nowP = state.pieces[was.id];
      if (nowP && nowP.at >= 0) continue;
      const at = cell(was.at);
      if (!at) continue;
      const dx = mover ? at[0] - mover[0] : 0, dz = mover ? at[1] - mover[1] : 1, l = Math.hypot(dx, dz) || 1;
      const key = meshKey(prev, was.id, skins, !!overlays?.disguise?.has(was.at));
      st.fallen.push({ key: `${was.id}-${now}`, mesh: key, at, dir: [dx / l, dz / l], t0: now + (lastMove?.to === was.at ? MOVE_MS * 0.7 : 0), rot: Math.atan2(dx, dz) });
      if (!reduce) for (let i = 0; i < 14; i++) {
        const a = (i / 14) * Math.PI * 2;
        st.bits.push({ at: [at[0], 0.3, at[1]], v: [Math.cos(a) * (1 + (i % 3) * 0.6), 2.2 + (i % 4) * 0.6, Math.sin(a) * (1 + (i % 3) * 0.6)], col: ['#ff4f9a', '#2f9bff', '#9be04a', '#ffcb2b', '#ffffff'][i % 5], t0: now + MOVE_MS * 0.7 });
      }
    }
    invalidate();
  }, [state]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { invalidate(); }, [skins, overlays, selected, bottom]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- labels drawn over the canvas (badges, counts, coordinates) ----------
  const labels = useMemo(() => {
    const out: { key: string; at: Vec3 | { piece: number; dy: number }; text: string; cls: string }[] = [];
    const c3 = (sq: number, dy = 0.02): Vec3 | null => { const c = layout.bySq.get(sq)?.c; return c ? [c[0], dy, c[1]] : null; };
    if (showCoordinates && layout.shape === 'rect' && state.seats.length === 2) {
      const b = state.board;
      for (let f = 0; f < b.width; f++) {
        const sq = state.seats.find((s) => s.id === bottom)?.forward[1] === -1 ? (b.height - 1) * b.width + f : f;
        const c = layout.bySq.get(sq)?.c;
        if (c) out.push({ key: `f${f}`, at: [c[0], 0.08, layout.hz + 0.22], text: String.fromCharCode(97 + f), cls: 'b3-coord' });
      }
      for (let r = 0; r < b.height; r++) {
        const c = layout.bySq.get(r * b.width + (state.seats.find((s) => s.id === bottom)?.forward[1] === -1 ? b.width - 1 : 0))?.c;
        if (c) out.push({ key: `r${r}`, at: [-layout.hx - 0.22, 0.08, c[1]], text: String(r + 1), cls: 'b3-coord' });
      }
    }
    for (const [sq, e] of overlays?.badges ?? []) { const at = c3(sq, 0.9); if (at) out.push({ key: `b${sq}`, at, text: e, cls: 'b3-badge' }); }
    for (const [sq, k] of overlays?.counts ?? []) { const at = c3(sq, 0.05); if (at) out.push({ key: `c${sq}`, at, text: `⚔${k.att} 🛡${k.def}`, cls: `b3-count ${k.att > k.def ? 'bad' : ''}` }); }
    (overlays?.arrows ?? []).forEach((a, i) => {
      const f = layout.bySq.get(a.from)?.c, t = layout.bySq.get(a.to)?.c;
      if (a.label && f && t) out.push({ key: `a${i}`, at: [(f[0] + t[0]) / 2, 0.1, (f[1] + t[1]) / 2], text: a.label, cls: 'b3-arrow-label' });
    });
    const md = state.modeData ?? {};
    const phoenix = new Set((md.phoenix as number[] | undefined) ?? []);
    const bombs = new Set((md.bombs as number[] | undefined) ?? []);
    const guarded = new Set(((md.bodyguard as { piece: number; until: number }[] | undefined) ?? []).filter((x) => state.ply < x.until).map((x) => x.piece));
    for (const p of state.pieces) {
      if (p.at < 0 || overlays?.fog?.has(p.at)) continue;
      const marks = [pieceType(p.type).card, phoenix.has(p.id) ? '🔥' : '', bombs.has(p.id) ? '🧨' : '', guarded.has(p.id) ? '💂' : '', overlays?.disguise?.has(p.at) ? '❓' : ''].filter(Boolean).join('');
      if (marks) out.push({ key: `p${p.id}`, at: { piece: p.id, dy: 1.05 }, text: marks, cls: 'b3-badge' });
    }
    return out;
  }, [state, overlays, showCoordinates, layoutKey, bottom]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- comic effects (POW!, CHECK!) over the canvas ----------
  const [fxShown, setFxShown] = useState<typeof fx>(null);
  useEffect(() => {
    if (!fx) return;
    setFxShown(fx);
    const t = setTimeout(() => setFxShown(null), 1600);
    return () => clearTimeout(t);
  }, [fx]);

  // ---------- drawing ----------
  function piecePos(id: number, now: number): { x: number; y: number; z: number; s: number; done: boolean } {
    const st = g.current, p = latest.current.state.pieces[id];
    const c = layout.bySq.get(p.at)?.c ?? [0, 0];
    const a = st.anims.get(id);
    if (!a) return { x: c[0], y: 0, z: c[1], s: 1, done: true };
    const t = clamp((now - a.t0) / a.ms, 0, 1);
    if (t >= 1) { st.anims.delete(id); return { x: c[0], y: 0, z: c[1], s: 1, done: true }; }
    if (a.kind === 'pop') return { x: a.to[0], y: (1 - t) * 0.4, z: a.to[1], s: Math.max(0.01, easeOutBack(t)), done: false };
    const e = easeInOut(t);
    const dist = Math.hypot(a.to[0] - a.from[0], a.to[1] - a.from[1]);
    const hop = a.kind === 'jump' ? 0.9 + dist * 0.12 : 0.12 + dist * 0.03;
    return { x: a.from[0] + (a.to[0] - a.from[0]) * e, y: Math.sin(Math.PI * t) * hop, z: a.from[1] + (a.to[1] - a.from[1]) * e, s: 1, done: false };
  }

  function getMesh(key: string, make: () => ReturnType<typeof pieceMesh>): GpuMesh {
    const st = g.current;
    let m = st.pieces.get(key);
    if (!m) { m = st.r!.upload(make()); st.pieces.set(key, m); }
    return m;
  }

  function frame(now: number) {
    const st = g.current;
    st.raf = 0;
    const r = st.r, c = canvasRef.current;
    if (!r || !c || !c.width || !st.board) return;
    const P = latest.current;
    let busy = false;
    // Camera tween (rail buttons and reset).
    if (st.goal) {
      const o = st.orbit, gl = st.goal, k = 0.2;
      let dy = gl.yaw - o.yaw;
      dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      st.orbit = { yaw: o.yaw + dy * k, pitch: o.pitch + (gl.pitch - o.pitch) * k, dist: o.dist + (gl.dist - o.dist) * k, tx: o.tx + (gl.tx - o.tx) * k, tz: o.tz + (gl.tz - o.tz) * k };
      if (Math.abs(dy) + Math.abs(gl.pitch - o.pitch) + Math.abs(gl.dist - o.dist) * 0.05 + Math.abs(gl.tx - o.tx) + Math.abs(gl.tz - o.tz) < 0.002) { st.orbit = { ...gl }; st.goal = null; } else busy = true;
    }
    const w = c.clientWidth || size.w, h = c.clientHeight || size.h;
    const v = viewOf(st.orbit, w / h);
    st.vp = v.vp;
    const draws: Draw[] = [];
    const I = compose([0, 0, 0]);
    if (st.world) draws.push({ mesh: st.world, model: I });
    if (st.glow) draws.push({ mesh: st.glow, model: I, unlit: true });
    draws.push({ mesh: st.board, model: I });
    if (st.tints) draws.push({ mesh: st.tints, model: I, unlit: true, alpha: 0.5, shadow: false });
    if (st.marks) draws.push({ mesh: st.marks, model: I, unlit: true, alpha: 0.92, shadow: false });
    const state = P.state;
    const ps = pieceScale(layout);
    // Armies face each other; characters turn a little towards the camera so faces stay readable.
    const facing: Record<string, number> = {};
    for (const seat of state.seats) {
      const mine = state.pieces.filter((p) => p.owner === seat.id && p.at >= 0).map((p) => layout.bySq.get(p.at)?.c).filter(Boolean) as P2[];
      const ax = mine.reduce((s, q) => s + q[0], 0) / (mine.length || 1), az = mine.reduce((s, q) => s + q[1], 0) / (mine.length || 1);
      const base = Math.atan2(-ax, -az);
      let d = st.orbit.yaw - base;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      facing[seat.id] = base + clamp(d, -1.2, 1.2) * 0.45;
    }
    const piecesAt: TapPiece[] = [];
    for (const p of state.pieces) {
      if (p.at < 0 || P.overlays?.fog?.has(p.at)) continue;
      piecesAt.push({ sq: p.at, h: tapHeight(baseType(p.type)) });
      const disguised = !!P.overlays?.disguise?.has(p.at);
      const key = meshKey(state, p.id, P.skins, disguised);
      const mesh = getMesh(key, () => (disguised ? mysteryMesh(p.owner) : pieceMesh(skinFor(P.skins, p.owner, baseType(p.type)), baseType(p.type), p.owner, detail, (p.id % 3) + 1)));
      const pos = piecePos(p.id, now);
      if (!pos.done) busy = true;
      const lifted = P.selected === p.at || P.overlays?.pick === p.at;
      const wob = P.overlays?.wobble?.has(p.at) || checked.has(p.at);
      if (wob) busy = true;
      const tilt = wob ? Math.sin(now / 90) * 0.12 : 0;
      const bob = lifted ? 0.16 + Math.sin(now / 160) * 0.04 : 0;
      if (lifted) busy = true;
      draws.push({ mesh, model: compose([pos.x, TOP + pos.y + bob, pos.z], p.type === 'wall' ? 0 : facing[p.owner] ?? 0, ps * pos.s, 0, tilt) });
    }
    // Knocked-over pieces tumble, slide away and sink.
    st.fallen = st.fallen.filter((f) => now - f.t0 < FALL_MS);
    for (const f of st.fallen) {
      busy = true;
      const t = clamp((now - f.t0) / FALL_MS, 0, 1);
      if (t <= 0) {
        const mesh = st.pieces.get(f.mesh);
        if (mesh) draws.push({ mesh, model: compose([f.at[0], TOP, f.at[1]], 0, ps) });
        continue;
      }
      const mesh = st.pieces.get(f.mesh);
      if (!mesh) continue;
      const k = easeInOut(Math.min(1, t * 1.6));
      const slide = 0.45 * k;
      const fall = Math.min(1, t * 2.2) * (Math.PI / 2);
      const m = compose([f.at[0] + f.dir[0] * slide, TOP + Math.sin(Math.min(1, t * 2.2) * Math.PI) * 0.25 - Math.max(0, t - 0.6) * 1.2, f.at[1] + f.dir[1] * slide], f.rot, ps, fall);
      draws.push({ mesh, model: m, alpha: t > 0.6 ? 1 - (t - 0.6) / 0.4 : 1, shadow: t < 0.6 });
    }
    // Confetti bits.
    st.bits = st.bits.filter((b) => now - b.t0 < 900);
    if (st.bits.length) {
      busy = true;
      const mb = new MeshBuilder();
      for (const b of st.bits) {
        const t = (now - b.t0) / 1000;
        if (t < 0) continue;
        mb.box(b.at[0] + b.v[0] * t, b.at[1] + b.v[1] * t - 4.5 * t * t, b.at[2] + b.v[2] * t, 0.08, 0.08, 0.08, rgb(b.col));
      }
      if (mb.vertexCount) {
        const tmp = r.upload(mb.build());
        draws.push({ mesh: tmp, model: I, unlit: true });
        queueMicrotask(() => r.free(tmp));
      }
    }
    r.render(draws, v, worldLight(P.landscape), Math.max(layout.hx, layout.hz) + 9);
    // Move the labels to where their squares are now.
    const box = labelsRef.current;
    if (box) {
      for (const el of Array.from(box.children) as HTMLElement[]) {
        const pid = el.dataset.piece, wx = el.dataset.x;
        let at: Vec3;
        if (pid !== undefined) {
          const pp = piecePos(+pid, now);
          at = [pp.x, (+el.dataset.dy! || 1) * ps + pp.y, pp.z];
        } else at = [+wx!, +el.dataset.y!, +el.dataset.z!];
        const q = project(v.vp, w, h, at);
        el.style.transform = `translate(${q.x.toFixed(1)}px, ${q.y.toFixed(1)}px) translate(-50%, -50%)`;
        el.style.visibility = q.behind ? 'hidden' : 'visible';
      }
    }
    expose(piecesAt);
    if (busy) st.raf = requestAnimationFrame(frame);
  }

  // Test and script hooks: square positions on screen, and picking.
  function expose(piecesAt: TapPiece[]) {
    const c = canvasRef.current, st = g.current;
    if (!c || !st.vp) return;
    const w = c.clientWidth, h = c.clientHeight;
    const vp = st.vp;
    (c as unknown as { __board3d: unknown }).__board3d = {
      squares: () => {
        const r = c.getBoundingClientRect();
        return layout.cells.filter((x) => !x.blocked).map((x) => {
          const on = piecesAt.find((p) => p.sq === x.sq);
          const q = project(vp, w, h, [x.c[0], on ? on.h * 0.8 * pieceScale(layout) : 0.01, x.c[1]]);
          return { sq: x.sq, x: r.left + q.x, y: r.top + q.y };
        });
      },
      targets: () => latest.current.targets.length,
      occupied: () => piecesAt.map((p) => p.sq),
      busy: () => ({ moving: st.anims.size, falling: st.fallen.length }),
      targetSquares: () => latest.current.targets.map((m) => m.to),
      pick: (x: number, y: number) => pickSquare(layout, rayAt(vp, w, h, x, y), piecesAt, pieceScale(layout)),
      orbit: () => ({ ...st.orbit }),
      setOrbit: (o: Partial<Orbit>) => { st.orbit = { ...st.orbit, ...o }; st.goal = null; st.moved = true; invalidate(); },
    };
  }

  // ---------- camera control: drag, pinch, wheel, tap ----------
  const ptrs = useRef(new Map<number, { x: number; y: number; x0: number; y0: number; t0: number; button: number }>());
  const gesture = useRef({ moved: 0, pinch: 0, mid: [0, 0] as [number, number] });
  function onPointerDown(e: React.PointerEvent) {
    (e.target as Element).setPointerCapture?.(e.pointerId);
    ptrs.current.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, t0: performance.now(), button: e.button });
    if (ptrs.current.size === 1) gesture.current.moved = 0;
    if (ptrs.current.size === 2) {
      const [a, b] = [...ptrs.current.values()];
      gesture.current.pinch = Math.hypot(a.x - b.x, a.y - b.y);
      gesture.current.mid = [(a.x + b.x) / 2, (a.y + b.y) / 2];
      gesture.current.moved += 100; // two fingers are never a tap
    }
  }
  /** Slide the camera so the board follows the finger. */
  function pan(dx: number, dy: number) {
    const st = g.current, o = st.orbit;
    const k = (o.dist / Math.max(200, size.h)) * 0.9;
    const cos = Math.cos(o.yaw), sin = Math.sin(o.yaw);
    st.orbit = clampOrbit({ ...o, tx: o.tx - cos * dx * k - sin * dy * k, tz: o.tz + sin * dx * k - cos * dy * k }, st.home.dist * 2.2, Math.max(layout.hx, layout.hz));
  }
  function onPointerMove(e: React.PointerEvent) {
    const p = ptrs.current.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    p.x = e.clientX; p.y = e.clientY;
    const st = g.current;
    gesture.current.moved = Math.max(gesture.current.moved, Math.hypot(e.clientX - p.x0, e.clientY - p.y0));
    if (gesture.current.moved < 6) return;
    st.goal = null;
    st.moved = true;
    if (ptrs.current.size >= 2) {
      const [a, b] = [...ptrs.current.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const mid: [number, number] = [(a.x + b.x) / 2, (a.y + b.y) / 2];
      if (gesture.current.pinch > 0) st.orbit = clampOrbit({ ...st.orbit, dist: st.orbit.dist * (gesture.current.pinch / d) }, st.home.dist * 2.2, 99);
      pan(mid[0] - gesture.current.mid[0], mid[1] - gesture.current.mid[1]);
      gesture.current.pinch = d;
      gesture.current.mid = mid;
    } else if (p.button === 2 || e.shiftKey) pan(dx, dy);
    else st.orbit = clampOrbit({ ...st.orbit, yaw: st.orbit.yaw - dx * 0.008, pitch: st.orbit.pitch + dy * 0.006 }, st.home.dist * 2.2, Math.max(layout.hx, layout.hz));
    invalidate();
  }
  function onPointerUp(e: React.PointerEvent) {
    const p = ptrs.current.get(e.pointerId);
    ptrs.current.delete(e.pointerId);
    if (!p || ptrs.current.size > 0) return;
    const quick = performance.now() - p.t0 < 600;
    if (gesture.current.moved < 8 && quick) tap(e.clientX, e.clientY);
  }
  function tap(clientX: number, clientY: number) {
    onTap?.();
    const st = g.current, c = canvasRef.current;
    if (!c || !st.vp || !latest.current.interactive) return;
    const r = c.getBoundingClientRect();
    const piecesAt = latest.current.state.pieces.filter((p) => p.at >= 0 && !latest.current.overlays?.fog?.has(p.at)).map((p) => ({ sq: p.at, h: tapHeight(baseType(p.type)) }));
    const sq = pickSquare(layout, rayAt(st.vp, r.width, r.height, clientX - r.left, clientY - r.top), piecesAt, pieceScale(layout));
    if (sq >= 0) latest.current.onSquare(sq);
  }
  function onWheel(e: React.WheelEvent) {
    const st = g.current;
    st.goal = null;
    st.moved = true;
    st.orbit = clampOrbit({ ...st.orbit, dist: st.orbit.dist * Math.exp(e.deltaY * 0.0012) }, st.home.dist * 2.2, 99);
    invalidate();
  }
  // Stop the page scrolling while you pinch or wheel over the board.
  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const stop = (e: Event) => e.preventDefault();
    c.addEventListener('wheel', stop, { passive: false });
    return () => c.removeEventListener('wheel', stop);
  }, []);

  const turn = (dyaw: number, dpitch: number) => {
    const st = g.current, base = st.goal ?? st.orbit;
    st.goal = clampOrbit({ ...base, yaw: base.yaw + dyaw, pitch: base.pitch + dpitch }, st.home.dist * 2.2, 99);
    st.moved = true;
    invalidate();
  };
  const reset = () => { const st = g.current; st.goal = { ...st.home }; st.moved = false; invalidate(); };

  // Keyboard: arrows turn the camera (the board's own buttons are in the rail).
  function onKey(e: React.KeyboardEvent) {
    const k: Record<string, [number, number]> = { ArrowLeft: [-0.4, 0], ArrowRight: [0.4, 0], ArrowUp: [0, 0.15], ArrowDown: [0, -0.15] };
    if (k[e.key]) { e.preventDefault(); turn(...k[e.key]); }
  }

  if (failed) return <>{fallback}</>;

  // FX positions: where each square is on screen right now, in the FX layer's own units (100 per square).
  const fxScale = (() => {
    const st = g.current;
    if (!st.vp || !size.w) return null;
    const c0 = layout.cells.find((x) => !x.blocked);
    if (!c0) return null;
    const a = project(st.vp, size.w, size.h, [c0.c[0] - 0.5, 0, c0.c[1]]), b = project(st.vp, size.w, size.h, [c0.c[0] + 0.5, 0, c0.c[1]]);
    return Math.max(0.2, Math.hypot(b.x - a.x, b.y - a.y) / 100);
  })();

  return (
    <div className="board3d" data-detail={detail}>
      <div className="board3d-stage" ref={stageRef}>
        <canvas
          ref={canvasRef} className="board3d-canvas" role="img" aria-label="3D chess board. Drag to turn it, pinch to zoom." tabIndex={0}
          onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}
          onWheel={onWheel} onContextMenu={(e) => e.preventDefault()} onKeyDown={onKey}
        />
        <div className="b3-labels" ref={labelsRef} aria-hidden="true">
          {labels.map((l) => (Array.isArray(l.at)
            ? <span key={l.key} className={l.cls} data-x={l.at[0]} data-y={l.at[1]} data-z={l.at[2]}>{l.text}</span>
            : <span key={l.key} className={l.cls} data-piece={l.at.piece} data-dy={l.at.dy}>{l.text}</span>))}
        </div>
        {fxShown && fxScale && g.current.vp && (
          <svg className="b3-fx" viewBox={`0 0 ${size.w / fxScale} ${size.h / fxScale}`} aria-hidden="true">
            <FxLayer key={fxShown.ply} ev={fxShown} width={size.w / fxScale} height={size.h / fxScale} pos={(sq) => {
              const c = layout.bySq.get(sq)?.c ?? [0, 0];
              const q = project(g.current.vp!, size.w, size.h, [c[0], 0.4, c[1]]);
              return { x: q.x / fxScale - 50, y: q.y / fxScale - 50 };
            }} />
          </svg>
        )}
      </div>
      <div className="b3-rail" role="toolbar" aria-label="Turn the board">
        <button className="b3-btn" onClick={() => turn(-Math.PI / 4, 0)} aria-label="Turn left" title="Turn left">⟲</button>
        <button className="b3-btn" onClick={() => turn(0, 0.2)} aria-label="Look from higher" title="Tilt up">⤒</button>
        <button className="b3-btn" onClick={reset} aria-label="Reset the view" title="Reset the view">🎯</button>
        <button className="b3-btn" onClick={() => turn(0, -0.2)} aria-label="Look from lower" title="Tilt down">⤓</button>
        <button className="b3-btn" onClick={() => turn(Math.PI / 4, 0)} aria-label="Turn right" title="Turn right">⟳</button>
      </div>
    </div>
  );
}
