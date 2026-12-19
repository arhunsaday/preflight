import { mkdir, mkdtemp, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { costReport } from "../src/reflect-cost.js";
import { costLessons, formatReflect, reflect } from "../src/reflect.js";
import {
  CACHE_TTL_MS,
  percentile,
  sessionShape,
  type RequestPoint,
  type SessionShape,
} from "../src/session-shape.js";
import type { SessionUsage } from "../src/usage.js";

const point = (o: Partial<RequestPoint> & { t: number }): RequestPoint => ({
  context: 1000,
  cacheWrite: 0,
  cacheRead: 1000,
  cost: 1,
  side: false,
  ...o,
});

it("takes percentiles by nearest rank", () => {
  expect(percentile([], 0.9)).toBe(0);
  expect(percentile([5, 1, 3, 2, 4, 10, 9, 8, 7, 6], 0.9)).toBe(9);
  expect(percentile([7], 0.75)).toBe(7);
});

it("counts only gaps past the cache lifetime that rebuilt the context", () => {
  const m = 60_000;
  const shape = sessionShape(
    [
      point({ t: 0 }),
      // 10 minutes later and the context is written again: cold.
      point({ t: 10 * m, cacheWrite: 5000, cacheRead: 100 }),
      // 10 minutes later but still read from the cache (1h cache): not cold.
      point({ t: 20 * m, cacheWrite: 10, cacheRead: 5000 }),
      // A short gap with a rewrite is not an idle break.
      point({ t: 21 * m, cacheWrite: 5000, cacheRead: 100 }),
      point({ t: 21 * m + CACHE_TTL_MS, cacheWrite: 5000, cacheRead: 100 }),
    ],
    { clears: 0, compacts: 0 },
  );
  expect(shape.coldStarts).toBe(1);
});

it("splits subagent cost and sizes the context at p90 of the main requests", () => {
  const main = Array.from({ length: 10 }, (_, i) =>
    point({ t: i, context: (i + 1) * 1000, cost: 1 }),
  );
  const shape = sessionShape(
    [...main, point({ t: 11, context: 900_000, cost: 10, side: true })],
    { clears: 2, compacts: 1 },
  );
  expect(shape).toMatchObject({
    requests: 10,
    contextP90: 9000,
    clears: 2,
    compacts: 1,
  });
  expect(shape.sidechainShare).toBeCloseTo(10 / 20);
});

const shape = (o: Partial<SessionShape>): SessionShape => ({
  requests: 10,
  contextP90: 50_000,
  sidechainShare: 0,
  clears: 0,
  compacts: 0,
  coldStarts: 0,
  ...o,
});
const session = (id: string, cost: number, s?: SessionShape): SessionUsage =>
  ({
    session: id,
    agent: "claude-code",
    project: "/work/repo",
    model: "claude-opus-5",
    first: "2026-11-01",
    last: "2026-11-02",
    cost,
    tokens: 1,
    ...(s ? { shape: s } : {}),
  }) as SessionUsage;

it("ranks by cost, shares the total and derives thresholds from the data", () => {
  const sessions = [
    ...Array.from({ length: 8 }, (_, i) => session(`calm-${i}`, 1, shape({}))),
    session("big", 100, shape({ contextP90: 400_000, requests: 300 })),
    session("cleared", 50, shape({ contextP90: 400_000, clears: 1 })),
  ];
  const report = costReport(sessions, 2);
  expect(report.sessions.map((s) => s.session)).toEqual(["big", "cleared"]);
  expect(report.totalUsd).toBe(158);
  expect(report.topShare).toBeCloseTo(150 / 158);
  expect(report.thresholds.contextP90).toBe(50_000);
  expect(report.thresholds.requests).toBe(10);
  const [big, cleared] = report.sessions;
  expect(big!.reasons.join(" ")).toContain("never cleared or compacted");
  expect(big!.reasons.join(" ")).toContain("300 requests");
  expect(cleared!.reasons.join(" ")).not.toContain("never cleared");
  expect(cleared!.reasons[0]).toContain("400k");
});

it("gives no reason to a session near the user's own norm", () => {
  const sessions = Array.from({ length: 5 }, (_, i) =>
    session(`s${i}`, 5 - i, shape({})),
  );
  expect(costReport(sessions).sessions.every((s) => !s.reasons.length)).toBe(
    true,
  );
});

it("drafts a lesson only with two costly sessions as evidence", async () => {
  const mk = (n: number) =>
    costReport([
      ...Array.from({ length: 8 }, (_, i) =>
        session(`calm-${i}`, 1, shape({})),
      ),
      ...Array.from({ length: n }, (_, i) =>
        session(`big-${i}`, 100, shape({ contextP90: 400_000 })),
      ),
    ]);
  const places = { reflect: "unused", global: "unused" } as never;
  const agents = new Set(["claude-code" as const]);
  await expect(costLessons(mk(1), places, agents)).resolves.toEqual([]);
  const [draft] = await costLessons(mk(2), places, agents);
  expect(draft!.kind).toBe("costly-context");
  expect(draft!.rule).toContain("50k tokens");
  expect(draft!.sessions).toEqual(["big-0", "big-1"]);
});

it("reads cost shape from transcripts and reports it", async () => {
  const root = await mkdtemp(
    join(await realpath(tmpdir()), "preflight-reflect-cost-"),
  );
  const home = join(root, "home");
  const project = join(root, "repo");
  await mkdir(join(project, ".git"), { recursive: true });
  const dir = join(home, ".claude", "projects", "p");
  await mkdir(dir, { recursive: true });
  const base = new Date();
  base.setDate(base.getDate() - 1);
  base.setHours(9, 0, 0, 0);
  const at = (minutes: number) =>
    new Date(base.getTime() + minutes * 60_000).toISOString();
  let n = 0;
  const reply = (
    id: string,
    minutes: number,
    o: { write?: number; read?: number; side?: boolean } = {},
  ) =>
    JSON.stringify({
      type: "assistant",
      sessionId: id,
      requestId: `r${n}`,
      cwd: project,
      timestamp: at(minutes),
      isSidechain: o.side ?? false,
      message: {
        id: `m${n++}`,
        model: "claude-opus-5",
        content: [],
        usage: {
          input_tokens: 10,
          output_tokens: 100,
          cache_creation_input_tokens: o.write ?? 0,
          cache_read_input_tokens: o.read ?? 50_000,
        },
      },
    });
  const user = (id: string, minutes: number, text: string) =>
    JSON.stringify({
      type: "user",
      sessionId: id,
      cwd: project,
      timestamp: at(minutes),
      message: { content: text },
    });
  const lines = [
    // Expensive: idle gap that rebuilds, a subagent, and a /clear.
    reply("pricey", 0),
    reply("pricey", 1),
    reply("pricey", 30, { write: 200_000, read: 0 }),
    reply("pricey", 31, { side: true }),
    user("pricey", 32, "<command-name>/clear</command-name>"),
    JSON.stringify({
      type: "system",
      subtype: "compact_boundary",
      sessionId: "pricey",
      cwd: project,
      timestamp: at(33),
    }),
    reply("cheap", 0, { read: 100 }),
  ];
  await writeFile(join(dir, "s.jsonl"), lines.join("\n") + "\n");
  const report = await reflect(
    { root: project, home },
    { project, write: false },
  );
  const [top, second] = report.cost.sessions;
  expect(top).toMatchObject({
    session: "pricey",
    model: "claude-opus-5",
    requests: 3,
    clears: 1,
    compacts: 1,
    coldStarts: 1,
  });
  expect(top!.sidechainShare).toBeGreaterThan(0);
  expect(second!.session).toBe("cheap");
  expect(report.cost.topShare).toBe(1);
  expect(formatReflect(report)).toContain("Costliest sessions");
});
