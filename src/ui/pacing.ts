import { useEffect, useRef, useState } from 'react';
import type { Action, GameState, PlayerId } from '../core/types';

/**
 * Bots are always watchable (owner, 2026-11-29). Every move by a bot or an
 * online opponent is shown in steps:
 *   1. pick:  the piece it picked is highlighted,
 *   2. aim:   the square it is going to is marked,
 *   3. play:  the move plays (captures and effects visible),
 * about a second each. A tap or Skip shows the rest at once, and the "Fast
 * bots" setting shortens every step. Your own moves play straight away.
 *
 * The stepping is a small pure state machine so it can be tested without a
 * screen; usePacing runs it on timers.
 */
export type Phase = 'pick' | 'aim';
export interface Pace {
  /** How many actions the board shows (an index into the game's states). */
  shown: number;
  phase: Phase | null;
  /** The last step was a move playing: wait a moment before the next one starts. */
  played: boolean;
}

export interface Timings { pick: number; aim: number; rest: number }
export const NORMAL: Timings = { pick: 1000, aim: 950, rest: 850 };
export const FAST: Timings = { pick: 220, aim: 200, rest: 120 };

/** Who did action k (the player whose piece moved, or who played the card). */
export function actor(states: GameState[], actions: Action[], k: number): PlayerId | null {
  const a = actions[k];
  if (!a) return null;
  if (a.t === 'move') return states[k]?.pieces[a.piece]?.owner ?? null;
  return 'by' in a ? (a.by as PlayerId) : null;
}

/** Does action k get the step-by-step show? Moves by anyone but me. */
export function paced(states: GameState[], actions: Action[], k: number, me: PlayerId): boolean {
  const a = actions[k];
  return !!a && a.t === 'move' && actor(states, actions, k) !== me;
}

/**
 * One step towards showing `target` actions. Returns the next pace and how
 * long the current one should stay on screen first (0 = straight away).
 */
export function stepPace(p: Pace, target: number, needsShow: (k: number) => boolean, t: Timings, elapsed = 0): { next: Pace; wait: number } | null {
  if (p.shown >= target) return null;
  const k = p.shown;
  // After a move plays, let it land before the next one starts (less any time already gone, like a bot thinking).
  const rest = p.played ? Math.max(0, t.rest - elapsed) : 0;
  if (p.phase === null) {
    if (!needsShow(k)) return { next: { shown: k + 1, phase: null, played: true }, wait: rest };
    return { next: { shown: k, phase: 'pick', played: false }, wait: rest };
  }
  if (p.phase === 'pick') return { next: { shown: k, phase: 'aim', played: false }, wait: t.pick };
  return { next: { shown: k + 1, phase: null, played: true }, wait: t.aim };
}

/** The whole show as a list of (pace, time it appears), for tests and for checking timings. */
export function schedule(start: Pace, target: number, needsShow: (k: number) => boolean, t: Timings): { pace: Pace; at: number }[] {
  const out: { pace: Pace; at: number }[] = [];
  let p = start, at = 0;
  for (let i = 0; i < 1000; i++) {
    const s = stepPace(p, target, needsShow, t);
    if (!s) break;
    at += s.wait;
    p = s.next;
    out.push({ pace: p, at });
  }
  return out;
}

/**
 * Runs the show for a game. `actions` grows as moves arrive; when it shrinks
 * (take back, rematch) the board jumps to the end. Returns what to show and
 * a skip function.
 */
export function usePacing(states: GameState[], actions: Action[], me: PlayerId, fast: boolean, enabled: boolean) {
  const [pace, setPace] = useState<Pace>({ shown: actions.length, phase: null, played: false });
  const since = useRef(0);
  const target = actions.length;
  const ref = useRef({ states, actions });
  ref.current = { states, actions };
  // Fewer actions than shown (take back, a new game): no show, jump to the end.
  const cur = pace.shown > target || !enabled ? { shown: target, phase: null, played: false } : pace;
  useEffect(() => {
    if (cur !== pace) { setPace(cur); return; }
    const s = stepPace(cur, target, (k) => paced(ref.current.states, ref.current.actions, k, me), fast ? FAST : NORMAL, performance.now() - since.current);
    if (!s) return;
    const id = setTimeout(() => { since.current = performance.now(); setPace(s.next); }, s.wait);
    return () => clearTimeout(id);
  }, [cur.shown, cur.phase, target, fast, enabled]); // eslint-disable-line react-hooks/exhaustive-deps
  const k = cur.shown;
  const a = cur.phase ? actions[k] : undefined;
  const from = a && a.t === 'move' ? states[k].pieces[a.piece].at : undefined;
  return {
    /** Index into states for the board. */
    shown: cur.shown,
    busy: cur.shown < target,
    phase: cur.phase,
    who: cur.phase ? actor(states, actions, k) : null,
    pick: cur.phase ? from : undefined,
    aim: cur.phase === 'aim' && a && a.t === 'move' ? a.to : undefined,
    skip: () => setPace({ shown: ref.current.actions.length, phase: null, played: false }),
  };
}
