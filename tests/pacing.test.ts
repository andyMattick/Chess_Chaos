import { describe, expect, it } from 'vitest';
import { fromFEN, legalActions, play } from '../src/core';
import type { Action, GameState } from '../src/core/types';
import { FAST, NORMAL, actor, paced, schedule, stepPace } from '../src/ui/pacing';

/**
 * Bots are always watchable (owner, 2026-11-29): every bot or online
 * opponent move shows the piece it picked, then where it goes, then plays,
 * about a second per step. Your own moves play straight away.
 */
function game(sans: string[]): { states: GameState[]; actions: Action[] } {
  let s = fromFEN('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
  const states = [s], actions: Action[] = [];
  for (const to of sans) {
    // Pick the first legal move to that square (enough for a test game).
    const m = legalActions(s).find((a) => a.t === 'move' && a.to === sqIndex(to))!;
    actions.push(m);
    s = play(s, m);
    states.push(s);
  }
  return { states, actions };
}
const sqIndex = (n: string) => (n.charCodeAt(0) - 97) + (Number(n[1]) - 1) * 8;

describe('watchable bot moves', () => {
  const { states, actions } = game(['e4', 'e5', 'f3', 'c6']); // White e2-e4, Black e7-e5, White Ng1-f3, Black Nb8-c6
  const me = 'p1';
  const needs = (k: number) => paced(states, actions, k, me);

  it('shows only the other side\'s moves step by step', () => {
    expect(actions.map((_, k) => actor(states, actions, k))).toEqual(['p1', 'p2', 'p1', 'p2']);
    expect(actions.map((_, k) => needs(k))).toEqual([false, true, false, true]);
  });

  it('a bot move: pick, then aim, then play, about a second per step', () => {
    // I played e4; the bot answers e5.
    const steps = schedule({ shown: 1, phase: null, played: false }, 2, needs, NORMAL);
    expect(steps.map((s) => s.pace.phase ?? 'play')).toEqual(['pick', 'aim', 'play']);
    expect(steps.map((s) => s.pace.shown)).toEqual([1, 1, 2]);
    expect(steps[0].at).toBe(0); // the piece lights up at once
    const gaps = [steps[1].at - steps[0].at, steps[2].at - steps[1].at];
    for (const g of gaps) { expect(g).toBeGreaterThanOrEqual(800); expect(g).toBeLessThanOrEqual(1200); }
  });

  it('my own move plays straight away', () => {
    const steps = schedule({ shown: 0, phase: null, played: false }, 1, needs, NORMAL);
    expect(steps).toEqual([{ pace: { shown: 1, phase: null, played: true }, at: 0 }]);
  });

  it('two moves arriving together are shown one after the other, with a pause between', () => {
    // Online: my move and their answer arrive at once (reconnecting).
    const steps = schedule({ shown: 2, phase: null, played: false }, 4, needs, NORMAL);
    expect(steps.map((s) => `${s.pace.shown}:${s.pace.phase ?? 'play'}`)).toEqual(['3:play', '3:pick', '3:aim', '4:play']);
    const pickAt = steps[1].at, firstAt = steps[0].at;
    expect(pickAt - firstAt).toBeGreaterThanOrEqual(800); // after my move lands, a pause before the bot's piece lights up
  });

  it('Fast bots shortens every step', () => {
    const fast = schedule({ shown: 1, phase: null, played: false }, 2, needs, FAST);
    const normal = schedule({ shown: 1, phase: null, played: false }, 2, needs, NORMAL);
    expect(fast[fast.length - 1].at).toBeLessThan(normal[normal.length - 1].at / 3);
    expect(fast.map((s) => s.pace.phase ?? 'play')).toEqual(['pick', 'aim', 'play']);
  });

  it('nothing to do when everything is shown', () => {
    expect(stepPace({ shown: 4, phase: null, played: true }, 4, needs, NORMAL)).toBeNull();
  });

  it('time a bot spent thinking counts towards the pause after my move', () => {
    const s = stepPace({ shown: 1, phase: null, played: true }, 2, needs, NORMAL, 2000)!;
    expect(s.wait).toBe(0);
    expect(s.next.phase).toBe('pick');
  });

  it('cards and other actions by the bot do not wait', () => {
    const acts: Action[] = [{ t: 'resign', by: 'p2' }];
    expect(paced([states[0]], acts, 0, me)).toBe(false);
  });
});
