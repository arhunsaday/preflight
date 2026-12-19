import { mkdir, mkdtemp, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import {
  alertLevel,
  gaugeLabel,
  type BudgetGauge,
} from "../desktop/budget-gauge.js";
import { DesktopController } from "../desktop/main/controller.js";
import { execute } from "../src/commands.js";

const gauge = (o: Partial<BudgetGauge>): BudgetGauge => ({
  monthlyUsd: 180,
  spentUsd: 0,
  usedShare: 0,
  projectedUsd: 0,
  periodStart: "2026-11-01",
  periodEnd: "2026-11-30",
  overBudget: false,
  ...o,
});

it("labels spend and plan compactly", () => {
  expect(gaugeLabel(gauge({ spentUsd: 3812.4 }))).toBe("$3.8k / $180");
  expect(gaugeLabel(gauge({ spentUsd: 42.6, monthlyUsd: 200 }))).toBe(
    "$43 / $200",
  );
  expect(gaugeLabel(gauge({ spentUsd: 12_300, monthlyUsd: 1000 }))).toBe(
    "$12k / $1.0k",
  );
});

it("alerts once for each level in a period", () => {
  const at = (usedShare: number, period = "2026-11-01") =>
    gauge({ usedShare, periodStart: period });
  expect(alertLevel(at(0.79), undefined)).toBeNull();
  expect(alertLevel(at(0.8), undefined)).toBe(80);
  expect(alertLevel(at(0.95), { period: "2026-11-01", level: 80 })).toBeNull();
  expect(alertLevel(at(1), { period: "2026-11-01", level: 80 })).toBe(100);
  expect(alertLevel(at(3), undefined)).toBe(100);
  expect(alertLevel(at(3), { period: "2026-11-01", level: 100 })).toBeNull();
  // A new period starts again from the first level.
  expect(
    alertLevel(at(0.85, "2026-12-01"), { period: "2026-11-01", level: 100 }),
  ).toBe(80);
});

// Two Opus 5.5 messages of 1000 input, 100 output and 9000 cache read cost
// $0.0156 together.
async function setup(plan?: number) {
  const root = await mkdtemp(
    join(await realpath(tmpdir()), "preflight-gauge-"),
  );
  const home = join(root, "home");
  const project = join(root, "repo");
  await mkdir(join(project, ".git"), { recursive: true });
  const dir = join(home, ".claude", "projects", "p");
  await mkdir(dir, { recursive: true });
  const line = (n: number) =>
    JSON.stringify({
      type: "assistant",
      sessionId: "s",
      requestId: `r${n}`,
      cwd: project,
      timestamp: new Date().toISOString(),
      message: {
        id: `m${n}`,
        model: "claude-opus-5-5",
        content: [],
        usage: {
          input_tokens: 1000,
          output_tokens: 100,
          cache_read_input_tokens: 9000,
        },
      },
    });
  await writeFile(join(dir, "s.jsonl"), [line(1), line(2)].join("\n"));
  const setPlan = async (monthlyUsd: number) => {
    await mkdir(join(home, ".preflight"), { recursive: true });
    await writeFile(
      join(home, ".preflight", "budget.json"),
      JSON.stringify({ monthlyUsd }),
    );
  };
  if (plan) await setPlan(plan);
  const controller = () =>
    new DesktopController(join(root, "state.json"), home, (args, context) =>
      execute(args, context),
    );
  const first = controller();
  await first.load();
  return { first, controller, setPlan };
}

it("reads the gauge and alerts once at 80% and once at 100%", async () => {
  const { first, controller, setPlan } = await setup();
  expect(await first.budget()).toBeNull();

  await setPlan(0.0185);
  const warned = await first.budget();
  expect(warned!.gauge.usedShare).toBeCloseTo(0.0156 / 0.0185, 3);
  expect(warned!.alert).toBe(80);
  expect((await first.budget())!.alert).toBeNull();

  // The alert survives a restart.
  const restarted = controller();
  await restarted.load();
  expect((await restarted.budget())!.alert).toBeNull();

  await setPlan(0.01);
  expect((await restarted.budget())!.alert).toBe(100);
  expect((await restarted.budget())!.alert).toBeNull();
});

it("shows nothing when transcripts are not read", async () => {
  const { first } = await setup(0.0185);
  await first.setPreferences({ readTranscripts: false });
  expect(await first.budget()).toBeNull();
});

it("does not alert while another operation holds the lock", async () => {
  const { first: controller } = await setup(0.0185);
  let release!: () => void;
  const held = (
    controller as unknown as {
      exclusive: (fn: () => Promise<void>) => Promise<void>;
    }
  ).exclusive(() => new Promise<void>((r) => (release = r)));
  expect((await controller.budget())!.alert).toBeNull();
  release();
  await held;
  expect((await controller.budget())!.alert).toBe(80);
});
