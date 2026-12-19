import { expect, it } from "vitest";
import { mkdir, mkdtemp, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { formatDoctor } from "../src/doctor.js";
import { PreflightService } from "../src/service.js";

async function fixture() {
  const base = await mkdtemp(join(await realpath(tmpdir()), "preflight-cost-"));
  const root = join(base, "project"),
    home = join(base, "home");
  await mkdir(root, { recursive: true });
  const write = async (path: string, text: string) => {
    await mkdir(join(path, ".."), { recursive: true });
    await writeFile(path, text);
  };
  // One assistant message per row, without ids, so each row counts once.
  const messages = (
    model: string,
    count: number,
    usage: Record<string, number>,
  ) =>
    Array.from({ length: count }, (_, i) => ({
      type: "assistant",
      sessionId: "s",
      cwd: root,
      timestamp: new Date(Date.now() - (i + 1) * 60000).toISOString(),
      message: { model, content: [], usage },
    }));
  const transcript = (rows: object[]) =>
    write(
      join(home, ".claude", "projects", "p", "session.jsonl"),
      rows.map((r) => JSON.stringify(r)).join("\n") + "\n",
    );
  return { root, home, context: { root, home }, write, messages, transcript };
}
const big = "a".repeat(80000) + "\n"; // 20000 tokens, one line
const long = (findings: { code: string }[]) =>
  findings.find((f) => f.code === "claude-md-long") as
    { usdPerMonth?: number; message: string } | undefined;

it("prices an oversized instructions file with the message-weighted cache-read price", async () => {
  const f = await fixture();
  await f.write(join(f.root, "CLAUDE.md"), big);
  const use = {
    input_tokens: 10,
    output_tokens: 10,
    cache_read_input_tokens: 100,
  };
  await f.transcript([
    ...f.messages("claude-sonnet-5-5", 50, use),
    ...f.messages("claude-opus-5", 50, use),
    // No price: left out of both the request count and the weighted price.
    ...f.messages("mystery-model", 20, use),
  ]);
  const report = await new PreflightService(f.context).doctorReport();
  // 15000 tokens above the 5000 limit x 100 requests in a 30 day window
  // x (50 x $0.10 + 50 x $0.50) / 100 per million tokens = $0.45.
  const finding = long(report.findings)!;
  expect(finding.usdPerMonth).toBe(0.45);
  expect(finding.message).toContain("About $0.45/month at cache-read prices.");
  expect(report.facts.recoverableUsdPerMonth).toBe(0.45);
  expect(formatDoctor(report.findings)).toContain(
    "Recoverable: about $0.45/month",
  );
});

it("scales the request count of a shorter window to 30 days", async () => {
  const f = await fixture();
  await f.write(join(f.root, "CLAUDE.md"), big);
  await f.transcript(
    f.messages("claude-sonnet-5-5", 100, {
      input_tokens: 1,
      cache_read_input_tokens: 1,
    }),
  );
  const report = await new PreflightService(f.context).doctorReport({
    days: 10,
  });
  // 100 messages in 10 days = 300 a month: 15000 x 300 x $0.10 / 1e6 = $0.45.
  expect(long(report.findings)!.usdPerMonth).toBe(0.45);
});

it("prices the saving of moving an Opus-class default model to Sonnet 5.5", async () => {
  const f = await fixture();
  await f.write(
    join(f.home, ".claude", "settings.json"),
    JSON.stringify({ model: "opus" }),
  );
  await f.transcript(
    f.messages("claude-opus-5", 20, {
      input_tokens: 1000,
      output_tokens: 2000,
      cache_read_input_tokens: 100000,
    }),
  );
  const report = await new PreflightService(f.context).doctorReport();
  const finding = report.findings.find(
    (x) => x.code === "default-model-expensive",
  )!;
  // Per message: Opus 5 $0.105, Sonnet 5.5 $0.032; 20 messages x $0.073 = $1.46.
  expect(finding.usdPerMonth).toBe(1.46);
  expect(finding.message).toContain("$1.46/month");
  expect(finding.path).toBe(join(f.home, ".claude", "settings.json"));
});

it("reports the model that wins by precedence, and nothing for a cheap one", async () => {
  const f = await fixture();
  await f.write(
    join(f.home, ".claude", "settings.json"),
    JSON.stringify({ model: "opus" }),
  );
  await f.write(
    join(f.root, ".claude", "settings.local.json"),
    JSON.stringify({ model: "sonnet" }),
  );
  expect(
    (await new PreflightService(f.context).doctor()).some(
      (x) => x.code === "default-model-expensive",
    ),
  ).toBe(false);
});

it("lists subagents pinned to an Opus-class model without a figure", async () => {
  const f = await fixture();
  await f.write(
    join(f.home, ".claude", "agents", "reviewer.md"),
    "---\nname: reviewer\ndescription: Review code\nmodel: opus\n---\nReview.\n",
  );
  await f.write(
    join(f.home, ".claude", "agents", "scout.md"),
    "---\nname: scout\ndescription: Search\nmodel: haiku\n---\nFind.\n",
  );
  await f.transcript(
    f.messages("claude-opus-5", 5, {
      input_tokens: 10,
      cache_read_input_tokens: 10,
    }),
  );
  const finding = (await new PreflightService(f.context).doctor()).find(
    (x) => x.code === "agent-model-expensive",
  )!;
  expect(finding.message).toContain("reviewer (opus)");
  expect(finding.message).not.toContain("scout");
  expect(finding.usdPerMonth).toBeUndefined();
});

it("prices the listing tokens of a rarely used skill and leaves an unused MCP server without a figure", async () => {
  const f = await fixture();
  // "hog\n" + 79996 characters = 20000 tokens listed on every session.
  await f.write(
    join(f.home, ".claude", "skills", "hog", "SKILL.md"),
    `---\nname: hog\ndescription: ${"d".repeat(79996)}\n---\nBody\n`,
  );
  await f.write(
    join(f.home, ".claude.json"),
    JSON.stringify({ mcpServers: { idle: { command: "npx" } } }),
  );
  await f.transcript(
    f.messages("claude-sonnet-5-5", 100, {
      input_tokens: 1,
      cache_read_input_tokens: 1,
    }),
  );
  const findings = await new PreflightService(f.context).doctor();
  const skill = findings.find(
    (x) => x.code === "skill-manual-candidate" && x.message.includes("hog"),
  )!;
  const expected = Math.round(skill.tokens! * 100 * 0.1e-6 * 100) / 100;
  expect(skill.tokens).toBeGreaterThan(19000);
  expect(skill.usdPerMonth).toBe(expected);
  expect(expected).toBeGreaterThan(0);
  const mcp = findings.find(
    (x) => x.code === "unused-context" && x.message.includes("idle"),
  )!;
  expect(mcp.tokens).toBeUndefined();
  expect(mcp.usdPerMonth).toBeUndefined();
});

it("gives no figure without usage", async () => {
  const f = await fixture();
  await f.write(join(f.root, "CLAUDE.md"), big);
  await f.write(
    join(f.home, ".claude", "settings.json"),
    JSON.stringify({ model: "opus" }),
  );
  const report = await new PreflightService(f.context).doctorReport();
  expect(long(report.findings)!.usdPerMonth).toBeUndefined();
  expect(long(report.findings)!.message).not.toContain("$");
  expect(
    report.findings.find((x) => x.code === "default-model-expensive")!
      .usdPerMonth,
  ).toBeUndefined();
  expect(report.facts.recoverableUsdPerMonth).toBeNull();
  expect(formatDoctor(report.findings)).not.toContain("Recoverable");
});

it("gives no figure when the only usage is Codex or an unpriced model", async () => {
  const f = await fixture();
  await f.write(join(f.root, "CLAUDE.md"), big);
  const now = new Date().toISOString();
  await f.write(
    join(f.home, ".codex", "sessions", "2026", "12", "19", "rollout-1.jsonl"),
    [
      {
        timestamp: now,
        type: "session_meta",
        payload: { id: "c1", timestamp: now, cwd: f.root },
      },
      {
        timestamp: now,
        type: "turn_context",
        payload: { model: "gpt-6.1-sol" },
      },
      {
        timestamp: now,
        type: "event_msg",
        payload: {
          type: "token_count",
          info: {
            total_token_usage: {
              input_tokens: 5000,
              cached_input_tokens: 4000,
              output_tokens: 100,
              total_tokens: 5100,
            },
          },
        },
      },
    ]
      .map((r) => JSON.stringify(r))
      .join("\n"),
  );
  await f.transcript(
    f.messages("mystery-model", 30, {
      input_tokens: 10,
      cache_read_input_tokens: 10,
    }),
  );
  const report = await new PreflightService(f.context).doctorReport();
  expect(long(report.findings)).toBeDefined();
  expect(long(report.findings)!.usdPerMonth).toBeUndefined();
  expect(report.facts.recoverableUsdPerMonth).toBeNull();
});
