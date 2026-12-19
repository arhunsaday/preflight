// The most expensive sessions of a window and the likely reason of each.
// Every threshold is a percentile of the user's own sessions in the window.
import { CACHE_TTL_MS, percentile } from "./session-shape.js";
import type { SessionUsage, UsageAgent } from "./usage.js";

export interface CostlySession {
  session: string;
  agent: UsageAgent;
  project: string;
  model: string;
  day: string;
  cost: number;
  /** Share of the window's total cost. */
  share: number;
  requests: number;
  contextP90: number;
  sidechainShare: number;
  clears: number;
  compacts: number;
  coldStarts: number;
  reasons: string[];
}
export interface CostThresholds {
  contextP90: number;
  requests: number;
  sidechainShare: number;
  coldStarts: number;
}
export interface CostReport {
  totalUsd: number;
  topUsd: number;
  /** Share of the total taken by the listed sessions. */
  topShare: number;
  /** The 75th percentile of the window's sessions, per signal. */
  thresholds: CostThresholds;
  sessions: CostlySession[];
}

const compact = (n: number) =>
  n >= 1e6
    ? `${(n / 1e6).toFixed(1)}M`
    : n >= 1e3
      ? `${Math.round(n / 1e3)}k`
      : String(n);
const percent = (v: number) => `${Math.round(v * 100)}%`;

export function costReport(sessions: SessionUsage[], top = 10): CostReport {
  const shaped = sessions.flatMap((s) => (s.shape ? [s.shape] : []));
  const p75 = (pick: (s: (typeof shaped)[number]) => number, only = false) =>
    percentile(shaped.filter((s) => !only || pick(s) > 0).map(pick), 0.75);
  const thresholds: CostThresholds = {
    contextP90: p75((s) => s.contextP90),
    requests: p75((s) => s.requests),
    sidechainShare: p75((s) => s.sidechainShare, true),
    coldStarts: Math.max(
      1,
      p75((s) => s.coldStarts, true),
    ),
  };
  const totalUsd = sessions.reduce((sum, s) => sum + s.cost, 0);
  const listed = [...sessions].sort((a, b) => b.cost - a.cost).slice(0, top);
  const topUsd = listed.reduce((sum, s) => sum + s.cost, 0);
  return {
    totalUsd,
    topUsd,
    topShare: totalUsd ? topUsd / totalUsd : 0,
    thresholds,
    sessions: listed.map((s) => {
      const shape = s.shape;
      const reasons: string[] = [];
      if (shape) {
        const unmanaged = shape.clears + shape.compacts === 0;
        if (shape.contextP90 > thresholds.contextP90)
          reasons.push(
            `context at ${compact(shape.contextP90)} tokens for 90% of its requests (your 75th percentile: ${compact(thresholds.contextP90)})${unmanaged ? ", never cleared or compacted" : ""}`,
          );
        if (shape.requests > thresholds.requests)
          reasons.push(
            `${shape.requests} requests in one session (your 75th percentile: ${thresholds.requests})${unmanaged && shape.contextP90 <= thresholds.contextP90 ? ", never cleared or compacted" : ""}`,
          );
        if (
          shape.sidechainShare > 0 &&
          shape.sidechainShare > thresholds.sidechainShare
        )
          reasons.push(
            `${percent(shape.sidechainShare)} of its cost in subagents (your 75th percentile: ${percent(thresholds.sidechainShare)})`,
          );
        if (shape.coldStarts >= thresholds.coldStarts)
          reasons.push(
            `${shape.coldStarts} idle gap${shape.coldStarts === 1 ? "" : "s"} over ${CACHE_TTL_MS / 60_000} minutes rebuilt the prompt cache`,
          );
      }
      return {
        session: s.session,
        agent: s.agent,
        project: s.project,
        model: s.model,
        day: s.last,
        cost: s.cost,
        share: totalUsd ? s.cost / totalUsd : 0,
        requests: shape?.requests ?? 0,
        contextP90: shape?.contextP90 ?? 0,
        sidechainShare: shape?.sidechainShare ?? 0,
        clears: shape?.clears ?? 0,
        compacts: shape?.compacts ?? 0,
        coldStarts: shape?.coldStarts ?? 0,
        reasons,
      };
    }),
  };
}
