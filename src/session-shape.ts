// What made a session expensive, from the requests it sent. Pure: usage.ts
// feeds it the priced requests of one Claude Code session.

/** The prompt cache of Claude Code lives five minutes after its last read. */
export const CACHE_TTL_MS = 5 * 60_000;

export interface RequestPoint {
  t: number;
  /** input + cache writes + cache reads: what the request carried. */
  context: number;
  cacheWrite: number;
  cacheRead: number;
  cost: number;
  /** Sent by a subagent. */
  side: boolean;
}
export interface SessionShape {
  /** Requests of the main conversation. */
  requests: number;
  /** Context size below which 90% of the main requests stay. */
  contextP90: number;
  /** Share of the session's cost spent by subagents. */
  sidechainShare: number;
  clears: number;
  compacts: number;
  /** Idle gaps longer than the cache lifetime that made the next request rewrite its context. */
  coldStarts: number;
}

/** Nearest-rank percentile, p in 0..1; 0 for no values. */
export function percentile(values: number[], p: number) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)]!;
}

export function sessionShape(
  points: RequestPoint[],
  marks: { clears: number; compacts: number },
): SessionShape {
  const main = points.filter((p) => !p.side).sort((a, b) => a.t - b.t);
  const total = points.reduce((sum, p) => sum + p.cost, 0);
  const side = points.filter((p) => p.side).reduce((s, p) => s + p.cost, 0);
  let coldStarts = 0;
  for (let i = 1; i < main.length; i++) {
    const p = main[i]!;
    if (p.t - main[i - 1]!.t > CACHE_TTL_MS && p.cacheWrite > p.cacheRead)
      coldStarts++;
  }
  return {
    requests: main.length,
    contextP90: percentile(
      (main.length ? main : points).map((p) => p.context),
      0.9,
    ),
    sidechainShare: total ? side / total : 0,
    clears: marks.clears,
    compacts: marks.compacts,
    coldStarts,
  };
}
