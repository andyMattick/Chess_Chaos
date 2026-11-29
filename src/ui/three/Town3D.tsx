import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { DISTRICTS, GATE_STEP, type Place } from '../../content/world';
import type { SkinId } from '../../content/cosmetics';
import type { Tile, World } from '../../systems/world';
import { PlaceIcon } from '../icons';
import { FOV, project, viewOf, type Orbit } from './camera';
import { clamp, compose, type Mat4, type Vec3 } from './math';
import { Renderer, type Draw, type GpuMesh } from './renderer';
import { pieceMesh, type Detail } from './theme3d';
import { pickTile, placeHeight, townMesh } from './townMesh';
import { worldLight } from './worlds';

/**
 * The walkable town in 3D (owner, 2026-11-29). WorldMap keeps all the
 * walking rules (routes, the joystick, the "Go in" card); this only draws
 * the town and turns taps into tiles. The camera follows you; drag to turn
 * it, pinch or wheel to zoom. Draws only when something moves.
 */
export interface Town3DProps {
  world: World;
  places: Place[];
  hero: Tile;
  walking: boolean;
  skin: SkinId;
  badges: Record<string, string>;
  /** The place you are at or walking to (its name stays shown). */
  focus: string | null;
  onTapTile: (t: Tile) => void;
  /** Quarter turns of the camera (0 = looking north), so the joystick can turn with it. */
  onQuarter: (q: number) => void;
  fallback: ReactNode;
}

const STEP_MS = 150;
const HOME = { yaw: 0, pitch: 1.05, dist: 12, tx: 0, tz: 0 };

/** How far back the camera sits: about 7 tiles across and 7 deep on a phone, more on a tablet. */
function homeDist(w: number, h: number): number {
  const small = Math.min(w, h) < 500;
  const across = small ? 7.5 : 11, deep = small ? 7 : 9;
  const k = 2 * Math.tan(FOV / 2);
  return clamp(Math.max(across / (k * (w / h)), deep / k), 9, 30);
}

function detailLevel(): Detail {
  return Math.min(screen.width, screen.height) < 600 || (navigator.hardwareConcurrency ?? 8) <= 4 ? 'low' : 'high';
}

export function Town3D(props: Town3DProps) {
  const { world, places, hero, skin, badges, focus, fallback } = props;
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const labelsRef = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const detail = useMemo(detailLevel, []);
  const g = useRef({
    r: null as Renderer | null,
    town: null as GpuMesh | null,
    heroMesh: null as GpuMesh | null,
    heroSkin: '' as string,
    orbit: { ...HOME } as Orbit,
    from: { x: hero.x + 0.5, z: hero.y + 0.5 },
    to: { x: hero.x + 0.5, z: hero.y + 0.5 },
    t0: 0,
    yaw: Math.PI,
    cam: { x: hero.x + 0.5, z: hero.y + 0.5 },
    raf: 0,
    vp: null as Mat4 | null,
    quarter: 0,
  });
  const latest = useRef(props);
  latest.current = props;

  useEffect(() => {
    const canvas = canvasRef.current!;
    try { g.current.r = new Renderer(canvas, detail === 'low' ? 1024 : 2048); }
    catch (e) { console.warn('3D town not available, using the flat map:', e); setFailed(true); return; }
    const ro = new ResizeObserver(() => { const el = stageRef.current; if (!el) return; const r = el.getBoundingClientRect(); setSize({ w: Math.round(r.width), h: Math.round(r.height) }); });
    ro.observe(stageRef.current!);
    const lost = (e: Event) => { e.preventDefault(); setFailed(true); };
    canvas.addEventListener('webglcontextlost', lost);
    const st = g.current;
    return () => { ro.disconnect(); canvas.removeEventListener('webglcontextlost', lost); cancelAnimationFrame(st.raf); st.raf = 0; st.r = null; st.heroMesh = null; st.heroSkin = ''; };
  }, [detail]);

  const invalidate = () => { const st = g.current; if (!st.raf) st.raf = requestAnimationFrame(frame); };

  useLayoutEffect(() => {
    const c = canvasRef.current, st = g.current;
    if (!c || !st.r || !size.w) return;
    const dpr = Math.min(window.devicePixelRatio || 1, detail === 'low' ? 1.5 : 2);
    c.width = Math.round(size.w * dpr); c.height = Math.round(size.h * dpr);
    st.orbit.dist = homeDist(size.w, size.h);
    invalidate();
  }, [size]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const st = g.current;
    if (!st.r) return;
    if (st.town) st.r.free(st.town);
    st.town = st.r.upload(townMesh(world, places, detail));
    invalidate();
  }, [world, places, failed]); // eslint-disable-line react-hooks/exhaustive-deps

  // Walking: slide from the last tile to the new one, facing the way you go.
  useLayoutEffect(() => {
    const st = g.current;
    const now = performance.now();
    const cur = heroAt(now);
    st.from = cur;
    st.to = { x: hero.x + 0.5, z: hero.y + 0.5 };
    const dx = st.to.x - cur.x, dz = st.to.z - cur.z;
    if (Math.abs(dx) + Math.abs(dz) > 0.01) st.yaw = Math.atan2(dx, dz);
    st.t0 = now;
    invalidate();
  }, [hero.x, hero.y]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { invalidate(); }, [badges, focus, skin]); // eslint-disable-line react-hooks/exhaustive-deps

  function heroAt(now: number) {
    const st = g.current;
    const t = clamp((now - st.t0) / STEP_MS, 0, 1);
    return { x: st.from.x + (st.to.x - st.from.x) * t, z: st.from.z + (st.to.z - st.from.z) * t, t };
  }

  function frame(now: number) {
    const st = g.current;
    st.raf = 0;
    const r = st.r, c = canvasRef.current;
    if (!r || !c || !c.width || !st.town) return;
    const P = latest.current;
    let busy = false;
    if (st.heroSkin !== P.skin || !st.heroMesh) {
      if (st.heroMesh) r.free(st.heroMesh);
      st.heroMesh = r.upload(pieceMesh(P.skin, 'king', 'p1', detail, 7));
      st.heroSkin = P.skin;
    }
    const h = heroAt(now);
    if (h.t < 1 || P.walking) busy = true;
    // The camera eases after you.
    st.cam.x += (h.x - st.cam.x) * 0.25;
    st.cam.z += (h.z - st.cam.z) * 0.25;
    if (Math.abs(h.x - st.cam.x) + Math.abs(h.z - st.cam.z) > 0.005) busy = true;
    const w = c.clientWidth, hh = c.clientHeight;
    const v = viewOf({ ...st.orbit, tx: st.cam.x, tz: st.cam.z - 0.6 }, w / hh);
    st.vp = v.vp;
    const draws: Draw[] = [{ mesh: st.town, model: compose([0, 0, 0]) }];
    const bob = P.walking || h.t < 1 ? Math.abs(Math.sin(now / 90)) * 0.08 : 0;
    draws.push({ mesh: st.heroMesh, model: compose([h.x, bob, h.z], st.yaw, 0.85) });
    r.render(draws, v, { ...worldLight('meadow'), fogNear: st.orbit.dist + 8, fogFar: st.orbit.dist + 30 }, 13, [st.cam.x, 0, st.cam.z]);
    // Labels follow their houses.
    const box = labelsRef.current;
    if (box) for (const el of Array.from(box.children) as HTMLElement[]) {
      const at: Vec3 = [+el.dataset.x!, +el.dataset.y!, +el.dataset.z!];
      const q = project(v.vp, w, hh, at);
      const far = Math.hypot(at[0] - h.x, at[2] - h.z);
      // Only what is near you gets a name, so the screen stays calm (owner: "it's very crowded").
      const keep = el.dataset.always === '1' || far < (+el.dataset.near! || (w < 600 ? 4.2 : 6));
      el.style.transform = `translate(${q.x.toFixed(1)}px, ${q.y.toFixed(1)}px) translate(-50%, -100%)`;
      el.style.visibility = q.behind || !keep || q.x < -60 || q.y < -20 || q.x > w + 60 || q.y > hh + 40 ? 'hidden' : 'visible';
    }
    (c as unknown as { __town3d: unknown }).__town3d = {
      project: (x: number, y: number, z: number) => { const rr = c.getBoundingClientRect(); const q = project(v.vp, w, hh, [x, y, z]); return { x: rr.left + q.x, y: rr.top + q.y }; },
      setOrbit: (o: Partial<Orbit>) => { st.orbit = { ...st.orbit, ...o }; invalidate(); },
    };
    const quarter = ((Math.round(st.orbit.yaw / (Math.PI / 2)) % 4) + 4) % 4;
    if (quarter !== st.quarter) { st.quarter = quarter; P.onQuarter(quarter); }
    if (busy) st.raf = requestAnimationFrame(frame);
  }

  // Drag to turn, pinch or wheel to zoom, tap to walk.
  const ptrs = useRef(new Map<number, { x: number; y: number; x0: number; y0: number; t0: number }>());
  const gest = useRef({ moved: 0, pinch: 0 });
  function down(e: React.PointerEvent) {
    (e.target as Element).setPointerCapture?.(e.pointerId);
    ptrs.current.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, t0: performance.now() });
    if (ptrs.current.size === 1) gest.current.moved = 0;
    if (ptrs.current.size === 2) { const [a, b] = [...ptrs.current.values()]; gest.current.pinch = Math.hypot(a.x - b.x, a.y - b.y); gest.current.moved = 99; }
  }
  function move(e: React.PointerEvent) {
    const p = ptrs.current.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    p.x = e.clientX; p.y = e.clientY;
    gest.current.moved = Math.max(gest.current.moved, Math.hypot(e.clientX - p.x0, e.clientY - p.y0));
    if (gest.current.moved < 8) return;
    const st = g.current;
    if (ptrs.current.size >= 2) {
      const [a, b] = [...ptrs.current.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (gest.current.pinch) st.orbit.dist = clamp(st.orbit.dist * (gest.current.pinch / d), 6, 36);
      gest.current.pinch = d;
    } else {
      st.orbit.yaw -= dx * 0.008;
      st.orbit.pitch = clamp(st.orbit.pitch + dy * 0.006, 0.45, 1.4);
    }
    invalidate();
  }
  function up(e: React.PointerEvent) {
    const p = ptrs.current.get(e.pointerId);
    ptrs.current.delete(e.pointerId);
    if (!p || ptrs.current.size) return;
    if (gest.current.moved < 8 && performance.now() - p.t0 < 600) {
      const c = canvasRef.current!, st = g.current;
      if (!st.vp) return;
      const r = c.getBoundingClientRect();
      const t = pickTile(st.vp, r.width, r.height, e.clientX - r.left, e.clientY - r.top, latest.current.places);
      if (t) latest.current.onTapTile(t);
    }
  }
  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const wheel = (e: WheelEvent) => { e.preventDefault(); g.current.orbit.dist = clamp(g.current.orbit.dist * Math.exp(e.deltaY * 0.0012), 6, 36); invalidate(); };
    c.addEventListener('wheel', wheel, { passive: false });
    return () => c.removeEventListener('wheel', wheel);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const reset = () => { const st = g.current; st.orbit = { ...HOME, dist: homeDist(size.w, size.h) }; invalidate(); };

  // Labels: house names (near you, or the one you are going to), their icons and badges, and the names of the parts of town on their gates.
  const labels = useMemo(() => {
    const out: { key: string; at: Vec3; node: ReactNode; cls: string; always?: boolean; near?: number }[] = [];
    for (const p of places) {
      const top = placeHeight(p) + 0.25;
      out.push({ key: p.id, at: [p.x + p.w / 2, top, p.y + p.h / 2], cls: `t3-name ${focus === p.id ? 'on' : ''}`, always: focus === p.id, node: <><PlaceIcon id={p.id} emoji={p.emoji} className="t3-icon" /><span>{p.name}</span>{badges[p.id] && <b className="t3-badge">{badges[p.id]}</b>}</> });
    }
    for (const d of DISTRICTS) {
      if (!places.some((p) => p.district === d.id)) continue;
      const g0 = d.gates[0];
      const [dx, dy] = GATE_STEP[g0.side];
      out.push({ key: `d-${d.id}`, at: [g0.x + 0.5 + dx * 0.5, 0.9, g0.y + 0.5 + dy * 0.5], cls: 't3-district', always: true, node: d.name });
    }
    return out;
  }, [places, badges, focus, world]);

  if (failed) return <>{fallback}</>;
  return (
    <div className="town3d" ref={stageRef}>
      <canvas
        ref={canvasRef} className="town3d-canvas" role="img" aria-label="Map of the World of C.H.A.O.S. in 3D. Tap a place to walk there, drag to turn."
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onContextMenu={(e) => e.preventDefault()}
      />
      <div className="t3-labels" ref={labelsRef} aria-hidden="true">
        {labels.map((l) => <div key={l.key} className={l.cls} data-x={l.at[0]} data-y={l.at[1]} data-z={l.at[2]} data-always={l.always ? '1' : '0'} data-near={l.near ?? ''}>{l.node}</div>)}
      </div>
      <button className="b3-btn t3-reset" onClick={reset} aria-label="Reset the view" title="Reset the view">🎯</button>
    </div>
  );
}
