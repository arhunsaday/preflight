import { mkdir, mkdtemp, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { runArena, type ArenaReport } from "../src/bench-arena.js";
import {
  compareRuns,
  dollarMetrics,
  runBench,
  transcriptMetrics,
  type BenchResult,
} from "../src/bench.js";
import { execute } from "../src/commands.js";
import { runCommand } from "../src/operations.js";
import { defaultConfig } from "../src/schema.js";

type R = BenchResult["results"][number];
const task = (run: number, over: Partial<R> = {}): R => ({
  id: "t",
  passed: true,
  verified: true,
  durationMs: 1000,
  tokens: 100,
  interventions: 0,
  run,
  exitCode: 0,
  limiter: null,
  costUsd: 1,
  ...over,
});
const tmp = async () =>
  mkdtemp(join(await realpath(tmpdir()), "preflight-bench-cost-"));

const transcript = (model: string) =>
  JSON.stringify({
    type: "assistant",
    sessionId: "s1",
    requestId: "r1",
    cwd: "/work",
    timestamp: new Date().toISOString(),
    message: {
      id: "m1",
      model,
      content: [],
      usage: {
        input_tokens: 1_000_000,
        output_tokens: 100_000,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0,
      },
    },
  });
async function homeWith(model: string) {
  const home = await tmp();
  const dir = join(home, ".claude", "projects", "-work");
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "s1.jsonl"), transcript(model));
  return home;
}

it("reads tokens, cost and model from an isolated home's transcripts", async () => {
  // Sonnet 5.5: $2 in and $10 out per MTok.
  expect(await transcriptMetrics(await homeWith("claude-sonnet-5-5"))).toEqual({
    tokens: 1_100_000,
    costUsd: 3,
    model: "claude-sonnet-5-5",
  });
});
it("keeps null when the home has no transcript or a model has no price", async () => {
  expect(await transcriptMetrics(await tmp())).toBeNull();
  expect(
    (await transcriptMetrics(await homeWith("mystery-model")))!.costUsd,
  ).toBeNull();
});

it("computes successes per dollar and cost per success, null on partial costs", () => {
  const out = dollarMetrics([
    task(1, { costUsd: 1 }),
    task(2, { costUsd: 3, passed: false }),
  ]);
  expect(out.costUsd).toBe(4);
  expect(out.successPerUsd).toBeCloseTo(1 / 4);
  expect(out.costPerSuccessUsd).toBe(4);
  expect(dollarMetrics([task(1), task(2, { costUsd: null })])).toEqual({
    costUsd: null,
    successPerUsd: null,
    costPerSuccessUsd: null,
  });
  expect(
    dollarMetrics([task(1, { passed: false, costUsd: 2 })]).costPerSuccessUsd,
  ).toBeNull();
});

const run = (name: string, cost: number): BenchResult => ({
  name,
  configDigest: name,
  taskDigest: "d",
  revision: "r",
  results: [task(1, { costUsd: cost })],
});
it("reports each variant's dollars in compare", () => {
  const out = compareRuns(run("a", 2), run("b", 1));
  expect(out.left.successPerUsd).toBeCloseTo(0.5);
  expect(out.right.successPerUsd).toBeCloseTo(1);
  expect(out.right.costPerSuccessUsd).toBe(1);
});

it("reports successes per dollar per arena side", async () => {
  const root = await tmp();
  const tasks = join(root, "tasks.json");
  await writeFile(
    tasks,
    JSON.stringify({
      version: 1,
      repo: root,
      revision: "a".repeat(40),
      tasks: [
        { id: "t", run: { command: "true" }, verify: { command: "true" } },
      ],
    }),
  );
  const report = (await runArena(
    root,
    tasks,
    { label: "cheap", config: defaultConfig() },
    { label: "dear", config: defaultConfig() },
    false,
    {
      runs: 3,
      settings: { model: "m" },
      runner: async (s, n) => [task(n, { costUsd: s === "left" ? 0.5 : 2 })],
    },
  )) as ArenaReport;
  expect(report.left.successPerUsd).toBeCloseTo(2); // 3 passes for $1.50
  expect(report.left.costPerSuccessUsd).toBeCloseTo(0.5);
  expect(report.right.successPerUsd).toBeCloseTo(0.5); // 3 passes for $6
  expect(report.right.costPerSuccessUsd).toBeCloseTo(2);
});

it("fills a bench task's tokens and cost from the transcripts the agent left in its home", async () => {
  const root = await tmp();
  const repo = join(root, "repo");
  await mkdir(repo);
  await runCommand({ command: "git", args: ["init"] }, repo);
  await writeFile(join(repo, "fixture.txt"), "pinned");
  await runCommand({ command: "git", args: ["add", "."] }, repo);
  await runCommand(
    {
      command: "git",
      args: [
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.com",
        "commit",
        "-m",
        "fixture",
      ],
    },
    repo,
  );
  const revision = (
    await runCommand({ command: "git", args: ["rev-parse", "HEAD"] }, repo)
  ).stdout.trim();
  // The task plays the agent: it writes a transcript under its own HOME.
  const script = `
    const fs = require("fs"), path = require("path");
    const dir = path.join(process.env.HOME, ".claude", "projects", "-work");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "s.jsonl"), ${JSON.stringify(transcript("claude-sonnet-5-5"))});`;
  const quiet = `require("fs").writeFileSync("x.txt","no transcript")`;
  const set = (id: string, code: string) => ({
    id,
    run: { command: process.execPath, args: ["-e", code] },
    verify: { command: "true" },
  });
  const tasks = join(root, "tasks.json");
  await writeFile(
    tasks,
    JSON.stringify({
      version: 1,
      repo,
      revision,
      tasks: [set("agent", script), set("silent", quiet)],
    }),
  );
  const config = join(root, "preflight.config.json");
  await writeFile(config, JSON.stringify(defaultConfig()));
  const out = (await runBench(root, "cost", config, tasks)) as BenchResult & {
    costUsd: number | null;
    successPerUsd: number | null;
  };
  const [agent, silent] = out.results;
  expect(agent).toMatchObject({
    passed: true,
    tokens: 1_100_000,
    costUsd: 3,
    model: "claude-sonnet-5-5",
  });
  expect(silent).toMatchObject({ tokens: null, costUsd: null, model: null });
  // One task has no cost, so the variant's dollar figures stay unknown.
  expect(out.costUsd).toBeNull();
  expect(out.successPerUsd).toBeNull();
}, 30_000);

it("renders dollars in the text output of bench compare", async () => {
  const root = await tmp();
  await mkdir(join(root, ".preflight", "bench"), { recursive: true });
  for (const [n, cost] of [
    ["a", 2],
    ["b", 1],
  ] as const)
    await writeFile(
      join(root, ".preflight", "bench", `${n}.json`),
      JSON.stringify(run(n, cost)),
    );
  const { renderText } = await import("../src/render-text.js");
  const result = await execute(["bench", "compare", "a", "b"], {
    root,
    home: root,
  });
  const text = renderText(["bench", "compare"], result);
  expect(text).toMatch(/successes per \$/);
  expect(text).toMatch(/\$2\.00/);
  expect(text).toMatch(/1\.00/);
});
