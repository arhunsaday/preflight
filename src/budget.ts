// Monthly budget: a plan cap against the spend read from local transcripts of
// every agent on the machine. Nothing is sent anywhere.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { localDay, readUsage, type Tokens, type UsageReport } from "./usage.js";

export const BudgetPlanSchema = z.object({
  plan: z.string().min(1).optional(),
  monthlyUsd: z.number().positive(),
  resetDay: z.number().int().min(1).max(28).default(1),
});
export type BudgetPlan = z.infer<typeof BudgetPlanSchema>;

export const budgetPath = (home: string) =>
  join(home, ".preflight", "budget.json");

export async function readBudgetPlan(home: string): Promise<BudgetPlan> {
  let text: string;
  try {
    text = await readFile(budgetPath(home), "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT")
      throw new Error(
        "No budget plan. Run `preflight budget set --monthly <usd>` first.",
      );
    throw e;
  }
  return BudgetPlanSchema.parse(JSON.parse(text));
}

export interface BudgetPeriod {
  /** First and last local day, inclusive (YYYY-MM-DD). */
  start: string;
  end: string;
  /** Days from the start up to today, today included. */
  daysElapsed: number;
  /** Days from today to the end, today included. */
  daysLeft: number;
  days: number;
}

const utcDay = (y: number, m: number, d: number) =>
  new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);
const dayIndex = (day: string) => Date.parse(`${day}T00:00:00Z`) / 864e5;

/**
 * The period of a plan that resets on `resetDay` (1-28), `back` periods before
 * the one containing `now`. Past periods count as fully elapsed.
 */
export function budgetPeriod(
  now: Date,
  resetDay: number,
  back = 0,
): BudgetPeriod {
  // Before the reset day, the current period started last month.
  const month = now.getMonth() - (now.getDate() < resetDay ? 1 : 0) - back;
  const start = utcDay(now.getFullYear(), month, resetDay);
  const next = utcDay(now.getFullYear(), month + 1, resetDay);
  const days = dayIndex(next) - dayIndex(start);
  const elapsed = back ? days : dayIndex(localDay(now)) - dayIndex(start) + 1;
  return {
    start,
    end: utcDay(now.getFullYear(), month + 1, resetDay - 1),
    daysElapsed: elapsed,
    daysLeft: days - elapsed + (back ? 0 : 1),
    days,
  };
}

interface CostRow {
  usd: number;
  tokens: number;
  unpricedTokens: number;
  messages: number;
}
const costRow = (s: Tokens): CostRow => ({
  usd: s.cost,
  tokens: s.tokens,
  unpricedTokens: s.unpricedTokens,
  messages: s.messages,
});
const byUsd = <T extends { usd: number }>(rows: T[]) =>
  rows.sort((a, b) => b.usd - a.usd);

export interface BudgetStatus {
  plan: BudgetPlan;
  period: BudgetPeriod;
  spentUsd: number;
  remainingUsd: number;
  usedShare: number;
  todayUsd: number;
  /** Remaining budget per day left, today included; 0 once over budget. */
  dailyAllowanceUsd: number;
  projectedUsd: number;
  projectedShare: number;
  overBudget: boolean;
  projectedOverBudget: boolean;
  byAgent: (CostRow & { agent: string })[];
  byModel: (CostRow & { model: string })[];
  costEstimate: UsageReport["costEstimate"];
}

const window = (period: BudgetPeriod, now: Date) => ({
  now,
  agent: "all" as const,
  since: period.start,
  until: localDay(now),
  sessionLimit: 0,
});

export async function budgetStatus(
  home: string,
  now = new Date(),
): Promise<BudgetStatus> {
  const plan = await readBudgetPlan(home);
  const period = budgetPeriod(now, plan.resetDay);
  const usage = await readUsage({ ...window(period, now), home });
  const spent = usage.totals.cost;
  const remaining = plan.monthlyUsd - spent;
  const projected = (spent / period.daysElapsed) * period.days;
  return {
    plan,
    period,
    spentUsd: spent,
    remainingUsd: remaining,
    usedShare: spent / plan.monthlyUsd,
    todayUsd: usage.byDay.find((d) => d.day === localDay(now))?.cost ?? 0,
    dailyAllowanceUsd: Math.max(0, remaining) / period.daysLeft,
    projectedUsd: projected,
    projectedShare: projected / plan.monthlyUsd,
    overBudget: spent > plan.monthlyUsd,
    projectedOverBudget: projected > plan.monthlyUsd,
    byAgent: byUsd(
      usage.byAgent.map((a) => ({ agent: a.agent, ...costRow(a) })),
    ),
    byModel: byUsd(
      usage.byModel.map((m) => ({ model: m.model, ...costRow(m) })),
    ),
    costEstimate: usage.costEstimate,
  };
}

export interface BudgetReport {
  plan: BudgetPlan;
  anonymized: boolean;
  generated: string;
  periods: {
    start: string;
    end: string;
    spentUsd: number;
    capUsd: number;
    ratio: number;
    tokens: number;
  }[];
  current: {
    byDay: { day: string; usd: number; tokens: number }[];
    byModel: { model: string; usd: number; tokens: number }[];
    byProject: { project: string; usd: number; tokens: number }[];
  };
  costEstimate: UsageReport["costEstimate"];
}

/** Spend against the cap for the last `months` periods, newest last. */
export async function budgetReport(
  home: string,
  now = new Date(),
  options: { months?: number; anonymize?: boolean } = {},
): Promise<BudgetReport> {
  const { months = 3, anonymize = false } = options;
  const plan = await readBudgetPlan(home);
  const periods = Array.from({ length: months }, (_, i) =>
    budgetPeriod(now, plan.resetDay, months - 1 - i),
  );
  const current = periods.at(-1)!;
  const [all, usage] = await Promise.all([
    readUsage({
      ...window(periods[0]!, now),
      home,
    }),
    readUsage({ ...window(current, now), home }),
  ]);
  const projectNames = new Map(
    byUsd(usage.byProject.map((p) => ({ usd: p.cost, p }))).map((r, i) => [
      r.p.project,
      anonymize ? `project-${i + 1}` : r.p.project,
    ]),
  );
  return {
    plan,
    anonymized: anonymize,
    generated: localDay(now),
    periods: periods.map((p) => {
      const days = all.byDay.filter((d) => d.day >= p.start && d.day <= p.end);
      const spent = days.reduce((sum, d) => sum + d.cost, 0);
      return {
        start: p.start,
        end: p.end,
        spentUsd: spent,
        capUsd: plan.monthlyUsd,
        ratio: spent / plan.monthlyUsd,
        tokens: days.reduce((sum, d) => sum + d.tokens, 0),
      };
    }),
    current: {
      byDay: usage.byDay.map((d) => ({
        day: d.day,
        usd: d.cost,
        tokens: d.tokens,
      })),
      byModel: byUsd(
        usage.byModel.map((m) => ({
          model: m.model,
          usd: m.cost,
          tokens: m.tokens,
        })),
      ),
      byProject: byUsd(
        usage.byProject.map((p) => ({
          project: projectNames.get(p.project)!,
          usd: p.cost,
          tokens: p.tokens,
        })),
      ),
    },
    costEstimate: usage.costEstimate,
  };
}

const usd = (v: number) => `$${v.toFixed(2)}`;
const mdRow = (cells: string[]) =>
  `| ${cells.map((c) => c.replaceAll("|", "\\|")).join(" | ")} |`;
const mdTable = (head: string[], rows: string[][]) =>
  [
    mdRow(head),
    mdRow(head.map(() => "---")),
    ...(rows.length ? rows.map(mdRow) : [mdRow(head.map(() => "-"))]),
  ].join("\n");

export function reportMarkdown(r: BudgetReport): string {
  const c = r.current;
  return [
    `# Usage against budget`,
    "",
    `${r.plan.plan ?? "Plan"}: ${usd(r.plan.monthlyUsd)} a month, resets on day ${r.plan.resetDay}. Generated ${r.generated}.`,
    "",
    `Costs are list-price estimates from local transcripts (${r.costEstimate.prices.source}, retrieved ${r.costEstimate.prices.retrieved}).` +
      (r.costEstimate.complete
        ? ""
        : ` Unpriced models are not counted: ${r.costEstimate.unpricedModels.join(", ")}.`),
    "",
    "## Periods",
    "",
    mdTable(
      ["Period", "Spent", "Cap", "Used", "Tokens"],
      r.periods.map((p) => [
        `${p.start} to ${p.end}`,
        usd(p.spentUsd),
        usd(p.capUsd),
        `${Math.round(p.ratio * 100)}%`,
        String(p.tokens),
      ]),
    ),
    "",
    "## Current period by day",
    "",
    mdTable(
      ["Day", "USD", "Tokens"],
      c.byDay.map((d) => [d.day, usd(d.usd), String(d.tokens)]),
    ),
    "",
    "## Current period by model",
    "",
    mdTable(
      ["Model", "USD", "Tokens"],
      c.byModel.map((m) => [m.model, usd(m.usd), String(m.tokens)]),
    ),
    "",
    "## Current period by project",
    "",
    mdTable(
      ["Project", "USD", "Tokens"],
      c.byProject.map((p) => [p.project, usd(p.usd), String(p.tokens)]),
    ),
    "",
  ].join("\n");
}

const csvCell = (v: string | number) =>
  /[",\n]/.test(String(v)) ? `"${String(v).replaceAll('"', '""')}"` : String(v);

/** One flat table: period (its start day), kind, key, usd, tokens. */
export function reportCsv(r: BudgetReport): string {
  const current = r.periods.at(-1)!.start;
  const rows: (string | number)[][] = [
    ["period", "kind", "key", "usd", "tokens"],
    ...r.periods.flatMap((p) => [
      [p.start, "spent", p.end, p.spentUsd, p.tokens],
      [p.start, "cap", p.end, p.capUsd, ""],
    ]),
    ...r.current.byDay.map((d) => [current, "day", d.day, d.usd, d.tokens]),
    ...r.current.byModel.map((m) => [
      current,
      "model",
      m.model,
      m.usd,
      m.tokens,
    ]),
    ...r.current.byProject.map((p) => [
      current,
      "project",
      p.project,
      p.usd,
      p.tokens,
    ]),
  ];
  return rows.map((row) => row.map(csvCell).join(",")).join("\n") + "\n";
}
