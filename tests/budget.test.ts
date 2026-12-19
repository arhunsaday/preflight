import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import {
  budgetPeriod,
  budgetReport,
  budgetStatus,
  reportCsv,
  reportMarkdown,
} from "../src/budget.js";
import { execute } from "../src/commands.js";
import { readUsage } from "../src/usage.js";

const now = new Date("2026-11-04T18:00:00");
const at = (day: string, time = "10:00:00") =>
  new Date(`${day}T${time}`).toISOString();

// Per message: 1000 input, 100 output, 9000 cache read (plus cacheWrite).
// Opus 5.5 (4/20/0.2 per MTok): $0.0078. Sonnet 5.5 (2/10/0.1): $0.0039.
// 1000 five-minute cache writes cost 1.25x input: $0.005 on Opus, $0.0025 on Sonnet.
let counter = 0;
const message = (o: {
  cwd: string;
  timestamp: string;
  model?: string;
  cacheWrite?: number;
}) => {
  const n = ++counter;
  return JSON.stringify({
    type: "assistant",
    sessionId: "secret-session-id",
    requestId: `r${n}`,
    cwd: o.cwd,
    timestamp: o.timestamp,
    message: {
      id: `m${n}`,
      model: o.model ?? "claude-opus-5-5",
      content: [],
      usage: {
        input_tokens: 1000,
        output_tokens: 100,
        cache_read_input_tokens: 9000,
        cache_creation_input_tokens: o.cacheWrite ?? 0,
        cache_creation: {
          ephemeral_5m_input_tokens: o.cacheWrite ?? 0,
          ephemeral_1h_input_tokens: 0,
        },
      },
    },
  });
};

async function fixture(lines: (a: string, b: string) => string[]) {
  const root = await mkdtemp(
    join(await realpath(tmpdir()), "preflight-budget-"),
  );
  const home = join(root, "home");
  const a = join(root, "repo-a");
  const b = join(root, "repo-b");
  for (const dir of [a, b]) await mkdir(join(dir, ".git"), { recursive: true });
  const dir = join(home, ".claude", "projects", "p");
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "s.jsonl"), lines(a, b).join("\n"));
  return { root, home, a, b };
}

async function plan(home: string, monthlyUsd: number, resetDay = 1) {
  await mkdir(join(home, ".preflight"), { recursive: true });
  await writeFile(
    join(home, ".preflight", "budget.json"),
    JSON.stringify({ plan: "Gold", monthlyUsd, resetDay }),
  );
}

// Oct 31 is outside the November period.
const spend = (a: string, b: string) => [
  message({ cwd: a, timestamp: at("2026-10-31") }),
  message({ cwd: a, timestamp: at("2026-11-01") }),
  message({ cwd: a, timestamp: at("2026-11-01", "11:00:00") }),
  message({
    cwd: b,
    timestamp: at("2026-11-04", "08:00:00"),
    model: "claude-sonnet-5-5",
  }),
];

it("computes budget periods from the reset day", () => {
  expect(budgetPeriod(now, 1)).toEqual({
    start: "2026-11-01",
    end: "2026-11-30",
    daysElapsed: 4,
    daysLeft: 27,
    days: 30,
  });
  // Reset day after today: the period started last month.
  expect(budgetPeriod(now, 15)).toEqual({
    start: "2026-10-15",
    end: "2026-11-14",
    daysElapsed: 21,
    daysLeft: 11,
    days: 31,
  });
  // On the reset day itself a new period begins.
  expect(budgetPeriod(new Date("2026-11-15T09:00:00"), 15)).toMatchObject({
    start: "2026-11-15",
    end: "2026-12-14",
    daysElapsed: 1,
    daysLeft: 30,
  });
  // Year rollover, both ways.
  expect(budgetPeriod(new Date("2027-01-10T12:00:00"), 20)).toMatchObject({
    start: "2026-12-20",
    end: "2027-01-19",
    days: 31,
  });
  expect(budgetPeriod(new Date("2026-12-31T12:00:00"), 1)).toMatchObject({
    start: "2026-12-01",
    end: "2026-12-31",
    daysLeft: 1,
  });
  // Month lengths.
  expect(budgetPeriod(new Date("2026-02-10T12:00:00"), 1).days).toBe(28);
  expect(budgetPeriod(new Date("2028-02-10T12:00:00"), 1).days).toBe(29);
  // Earlier periods are complete.
  expect(budgetPeriod(now, 1, 1)).toEqual({
    start: "2026-10-01",
    end: "2026-10-31",
    daysElapsed: 31,
    daysLeft: 0,
    days: 31,
  });
  expect(budgetPeriod(new Date("2027-01-10T12:00:00"), 20, 1)).toMatchObject({
    start: "2026-11-20",
    end: "2026-12-19",
  });
});

it("reports spend, projection and allowance for the current period", async () => {
  const { home } = await fixture((a, b) => [
    ...spend(a, b),
    // A model without a price.
    message({
      cwd: b,
      timestamp: at("2026-11-04", "09:00:00"),
      model: "gpt-6.1-sol",
    }),
  ]);
  await plan(home, 0.1);
  const status = await budgetStatus(home, now);
  const spent = 2 * 0.0078 + 0.0039;
  expect(status.period.start).toBe("2026-11-01");
  expect(status.spentUsd).toBeCloseTo(spent, 10);
  expect(status.todayUsd).toBeCloseTo(0.0039, 10);
  expect(status.remainingUsd).toBeCloseTo(0.1 - spent, 10);
  expect(status.usedShare).toBeCloseTo(spent / 0.1, 10);
  expect(status.dailyAllowanceUsd).toBeCloseTo((0.1 - spent) / 27, 10);
  expect(status.projectedUsd).toBeCloseTo((spent / 4) * 30, 10);
  expect(status.overBudget).toBe(false);
  expect(status.projectedOverBudget).toBe(true);
  expect(status.byModel.map((m) => m.model)).toEqual([
    "claude-opus-5-5",
    "claude-sonnet-5-5",
    "gpt-6.1-sol",
  ]);
  // The unpriced model is called out, not counted as free.
  expect(status.costEstimate.complete).toBe(false);
  expect(status.costEstimate.unpricedModels).toEqual(["gpt-6.1-sol"]);
  expect(status.byModel[2]).toMatchObject({ usd: 0, unpricedTokens: 10100 });
});

it("gives no allowance once the cap is spent", async () => {
  const { home } = await fixture(spend);
  await plan(home, 0.01);
  const status = await budgetStatus(home, now);
  expect(status.overBudget).toBe(true);
  expect(status.remainingUsd).toBeLessThan(0);
  expect(status.dailyAllowanceUsd).toBe(0);
});

it("sets the plan with a dry run, then reads it back through the CLI", async () => {
  const { root, home } = await fixture((a) => [
    message({ cwd: a, timestamp: new Date().toISOString() }),
  ]);
  const context = { root, home };
  await expect(execute(["budget"], context)).rejects.toThrow(/budget set/);
  const preview = await execute(
    ["--dry-run", "budget", "set", "--monthly", "180", "--plan", "Gold"],
    context,
  );
  expect(preview).toMatchObject({ dryRun: true, plan: { monthlyUsd: 180 } });
  await expect(execute(["budget"], context)).rejects.toThrow(/budget set/);
  await execute(
    ["budget", "set", "--monthly", "180", "--plan", "Gold", "--reset-day", "1"],
    context,
  );
  expect(
    JSON.parse(await readFile(join(home, ".preflight", "budget.json"), "utf8")),
  ).toEqual({
    plan: "Gold",
    monthlyUsd: 180,
    resetDay: 1,
  });
  const status = (await execute(["budget"], context)) as {
    plan: { plan: string };
    spentUsd: number;
    todayUsd: number;
  };
  expect(status.plan.plan).toBe("Gold");
  expect(status.spentUsd).toBeCloseTo(0.0078, 10);
  expect(status.todayUsd).toBeCloseTo(0.0078, 10);
  await expect(
    execute(
      ["budget", "set", "--monthly", "180", "--reset-day", "31"],
      context,
    ),
  ).rejects.toThrow();
});

it("reprices an opus to sonnet what-if from the real token categories", async () => {
  const { home, a } = await fixture((a, b) => [
    // Cache writes are priced on their own tier: $0.0128 on Opus, $0.0064 on Sonnet.
    message({ cwd: a, timestamp: at("2026-11-01"), cacheWrite: 1000 }),
    message({ cwd: a, timestamp: at("2026-11-02") }),
    message({ cwd: b, timestamp: at("2026-11-03") }),
    message({
      cwd: b,
      timestamp: at("2026-11-04"),
      model: "claude-sonnet-5-5",
    }),
  ]);
  const rules = [{ from: "claude-opus", to: "claude-sonnet-5-5" }];
  const all = (await readUsage({ home, now, whatIf: { rules } })).whatIf!;
  expect(all.actualUsd).toBeCloseTo(0.0128 + 0.0078 + 0.0078 + 0.0039, 10);
  expect(all.whatIfUsd).toBeCloseTo(0.0064 + 0.0039 + 0.0039 + 0.0039, 10);
  expect(all.savedUsd).toBeCloseTo(0.0142, 10);
  expect(all.savedShare).toBeCloseTo(0.0142 / 0.0323, 10);
  expect(all.byModel).toEqual([
    {
      model: "claude-opus-5-5",
      actualUsd: expect.closeTo(0.0284, 10),
      whatIfUsd: expect.closeTo(0.0142, 10),
      messages: 3,
    },
    {
      model: "claude-sonnet-5-5",
      actualUsd: expect.closeTo(0.0039, 10),
      whatIfUsd: expect.closeTo(0.0039, 10),
      messages: 1,
    },
  ]);
  expect(all.note).toMatch(/same token counts/);

  const kept = (
    await readUsage({ home, now, whatIf: { rules, keepProjects: [a] } })
  ).whatIf!;
  // Only repo-b's Opus message is repriced: $0.0078 -> $0.0039.
  expect(kept.whatIfUsd).toBeCloseTo(0.0323 - 0.0039, 10);
  expect(kept.savedUsd).toBeCloseTo(0.0039, 10);
  expect(kept.keptProjects).toEqual([a]);

  // The first matching rule wins; a rule that matches nothing saves nothing.
  const none = (
    await readUsage({
      home,
      now,
      whatIf: { rules: [{ from: "claude-haiku", to: "claude-sonnet-5-5" }] },
    })
  ).whatIf!;
  expect(none.savedUsd).toBe(0);

  await expect(
    readUsage({
      home,
      now,
      whatIf: { rules: [{ from: "claude-opus", to: "claude-nope-9" }] },
    }),
  ).rejects.toThrow(/claude-nope-9/);
});

it("serves usage --what-if and --keep-project through the CLI", async () => {
  const { root, home, a } = await fixture((a, b) => [
    message({ cwd: a, timestamp: at("2026-11-01") }),
    message({ cwd: b, timestamp: at("2026-11-02") }),
  ]);
  const context = { root, home };
  const run = (...args: string[]) =>
    execute(
      ["usage", "--what-if", "claude-opus=claude-sonnet-5-5", ...args],
      context,
    ) as Promise<{
      whatIf: { savedUsd: number };
    }>;
  expect((await run()).whatIf.savedUsd).toBeCloseTo(2 * 0.0039, 10);
  expect((await run("--keep-project", a)).whatIf.savedUsd).toBeCloseTo(
    0.0039,
    10,
  );
  expect(await execute(["usage"], context)).not.toHaveProperty("whatIf");
  await expect(
    execute(["usage", "--what-if", "claude-opus"], context),
  ).rejects.toThrow(/<from>=<to>/);
  await expect(
    execute(["usage", "--what-if", "claude-opus=claude-nope-9"], context),
  ).rejects.toThrow(/claude-nope-9/);
  await expect(
    execute(["usage", "--keep-project", a], context),
  ).rejects.toThrow(/--what-if/);
});

it("exports markdown and csv reports, anonymizing projects", async () => {
  const { root, home, a } = await fixture(spend);
  await plan(home, 100);
  const anonymous = await budgetReport(home, now, {
    months: 2,
    anonymize: true,
  });
  expect(anonymous.periods.map((p) => [p.start, p.spentUsd])).toEqual([
    ["2026-10-01", expect.closeTo(0.0078, 10)],
    ["2026-11-01", expect.closeTo(2 * 0.0078 + 0.0039, 10)],
  ]);
  expect(anonymous.periods[1]!.ratio).toBeCloseTo(
    (2 * 0.0078 + 0.0039) / 100,
    10,
  );
  // The costlier project comes first.
  expect(anonymous.current.byProject.map((p) => [p.project, p.usd])).toEqual([
    ["project-1", expect.closeTo(2 * 0.0078, 10)],
    ["project-2", expect.closeTo(0.0039, 10)],
  ]);
  const md = reportMarkdown(anonymous);
  const csv = reportCsv(anonymous);
  for (const text of [md, csv]) {
    expect(text).not.toContain(root);
    expect(text).not.toContain("secret-session-id");
    expect(text).toContain("project-1");
  }
  expect(md).toContain("| 2026-11-01 to 2026-11-30 | $0.02 | $100.00 | 0% |");
  expect(md).toContain("## Current period by project");

  const rows = csv
    .trimEnd()
    .split("\n")
    .map((l) => l.split(","));
  expect(rows[0]).toEqual(["period", "kind", "key", "usd", "tokens"]);
  expect(rows.every((r) => r.length === 5)).toBe(true);
  expect(rows.slice(1).map((r) => r.slice(0, 3).join(" "))).toEqual([
    "2026-10-01 spent 2026-10-31",
    "2026-10-01 cap 2026-10-31",
    "2026-11-01 spent 2026-11-30",
    "2026-11-01 cap 2026-11-30",
    "2026-11-01 day 2026-11-01",
    "2026-11-01 day 2026-11-04",
    "2026-11-01 model claude-opus-5-5",
    "2026-11-01 model claude-sonnet-5-5",
    "2026-11-01 project project-1",
    "2026-11-01 project project-2",
  ]);

  const named = await budgetReport(home, now, { months: 1 });
  expect(named.current.byProject[0]!.project).toBe(a);
});

it("writes the report to a file with budget report --out", async () => {
  const { root, home } = await fixture(spend);
  await plan(home, 100);
  const context = { root, home };
  const printed = (await execute(
    ["budget", "report", "--format", "csv", "--anonymize"],
    context,
  )) as {
    content: string;
  };
  expect(printed.content.split("\n")[0]).toBe("period,kind,key,usd,tokens");
  expect(printed.content).not.toContain(root);
  const out = join(root, "out", "report.md");
  await execute(["budget", "report", "--anonymize", "--out", out], context);
  const written = await readFile(out, "utf8");
  expect(written).toContain("# Usage against budget");
  expect(written).not.toContain(root);
  await expect(
    execute(["budget", "report", "--months", "0"], context),
  ).rejects.toThrow();
});
