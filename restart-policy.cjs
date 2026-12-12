'use strict';
// When the backend of a Server PC dies unexpectedly (crash, out of memory, a killed process), nobody may be at
// the keyboard to notice. Restart it automatically, waiting a little longer after each failure, and give up
// (leaving the error on screen) if it keeps failing so a real fault is never hidden behind endless restarts.
const DELAYS_MS = [3000, 10000, 30000, 60000, 120000];
const WINDOW_MS = 15 * 60 * 1000; // failures older than this no longer count

/**
 * @param {number[]} failureTimes timestamps (ms) of earlier unexpected exits, including this one as the last entry
 * @param {number} now
 * @returns {{ restart: boolean, delayMs: number, attempt: number, recent: number[] }}
 */
function nextRestart(failureTimes, now) {
  const recent = failureTimes.filter((t) => now - t <= WINDOW_MS);
  const attempt = recent.length;
  if (attempt === 0 || attempt > DELAYS_MS.length) return { restart: false, delayMs: 0, attempt, recent };
  return { restart: true, delayMs: DELAYS_MS[attempt - 1], attempt, recent };
}

module.exports = { nextRestart, DELAYS_MS, WINDOW_MS };
