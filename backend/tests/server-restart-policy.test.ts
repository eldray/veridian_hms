import { describe, expect, it } from 'vitest';
// @ts-expect-error plain CommonJS helper shared with the Electron shell
import { nextRestart, DELAYS_MS, WINDOW_MS } from '../../restart-policy.cjs';

describe('Server PC backend auto-restart policy', () => {
  it('restarts after the first crash with a short pause', () => {
    const r = nextRestart([1000], 1000);
    expect(r).toMatchObject({ restart: true, attempt: 1, delayMs: DELAYS_MS[0] });
  });

  it('waits longer after each repeated crash', () => {
    const t = [0, 1000, 2000];
    expect(nextRestart(t, 2000)).toMatchObject({ restart: true, attempt: 3, delayMs: DELAYS_MS[2] });
  });

  it('gives up after the allowed attempts so a real fault stays visible', () => {
    const t = Array.from({ length: DELAYS_MS.length + 1 }, (_, i) => i * 1000);
    expect(nextRestart(t, t[t.length - 1]).restart).toBe(false);
  });

  it('forgets old failures once they are outside the window', () => {
    const old = [0, 1000, 2000, 3000, 4000];
    const now = WINDOW_MS + 10000;
    const r = nextRestart([...old, now], now);
    expect(r).toMatchObject({ restart: true, attempt: 1 });
    expect(r.recent).toEqual([now]);
  });
});
