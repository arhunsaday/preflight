import type { BudgetStatus } from "../src/budget.js";

/** The part of the monthly budget the menu bar and the status bar show. */
export interface BudgetGauge {
  plan?: string;
  monthlyUsd: number;
  spentUsd: number;
  usedShare: number;
  projectedUsd: number;
  /** First day of the budget period; a new period resets the alerts. */
  periodStart: string;
  periodEnd: string;
  overBudget: boolean;
}
export type BudgetAlertLevel = 80 | 100;
export interface BudgetAlertState {
  period: string;
  level: BudgetAlertLevel;
}

export const gaugeFrom = (s: BudgetStatus): BudgetGauge => ({
  ...(s.plan.plan ? { plan: s.plan.plan } : {}),
  monthlyUsd: s.plan.monthlyUsd,
  spentUsd: s.spentUsd,
  usedShare: s.usedShare,
  projectedUsd: s.projectedUsd,
  periodStart: s.period.start,
  periodEnd: s.period.end,
  overBudget: s.overBudget,
});

const usd = (v: number) =>
  v >= 1000
    ? `$${(v / 1000).toFixed(v >= 10000 ? 0 : 1)}k`
    : `$${Math.round(v)}`;

/** Compact label such as "$3.8k / $180". */
export const gaugeLabel = (g: BudgetGauge) =>
  `${usd(g.spentUsd)} / ${usd(g.monthlyUsd)}`;

/**
 * The alert to send now: 80 or 100 once spend crosses it, at most once for
 * each level in a period.
 */
export function alertLevel(
  g: BudgetGauge,
  notified: BudgetAlertState | undefined,
): BudgetAlertLevel | null {
  const level: BudgetAlertLevel | null =
    g.usedShare >= 1 ? 100 : g.usedShare >= 0.8 ? 80 : null;
  const done = notified?.period === g.periodStart ? notified.level : 0;
  return level && level > done ? level : null;
}

export const alertText = (g: BudgetGauge, level: BudgetAlertLevel) => ({
  title:
    level === 100
      ? "Preflight: budget reached"
      : "Preflight: 80% of the budget used",
  body: `${gaugeLabel(g)} spent this period (${Math.round(g.usedShare * 100)}%). Projected ${usd(g.projectedUsd)} by ${g.periodEnd}.`,
});
