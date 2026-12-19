import { expect, it } from "vitest";
import { mkdir, mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execute } from "../src/commands.js";
import { priceMeasuredMcp } from "../src/cost.js";
import { commandExists } from "../src/mcp-footprint.js";
import { verifyResource } from "../src/verify.js";
import type { Finding } from "../src/analysis.js";
import { ResourceSchema } from "../src/schema.js";

async function fixture() {
  const base = await mkdtemp(join(await realpath(tmpdir()), "preflight-mcpfix-"));
  const root = join(base, "project"),
    home = join(base, "home"),
    other = join(base, "other");
  for (const d of [root, home, other, join(home, ".claude", "projects", "p")])
    await mkdir(d, { recursive: true });
  const json = async (path: string) => JSON.parse(await readFile(path, "utf8"));
  const state = join(home, ".claude.json");
  await writeFile(
    state,
    JSON.stringify(
      {
        mcpServers: {
          grafana: { command: "npx", args: ["grafana-mcp"] },
          docs: { command: "docs-mcp" },
        },
        projects: { [root]: { allowedTools: [] } },
      },
      null,
      2,
    ) + "\n",
  );
  return { base, root, home, other, state, json, context: { root, home } };
}

it("previews, moves and rolls back a user-scope server into the project .mcp.json", async () => {
  const f = await fixture();
  await writeFile(
    join(f.other, ".mcp.json"),
    JSON.stringify({ mcpServers: { keep: { command: "keep" } } }),
  );
  const args = ["mcp", "move-to-project", "grafana", "--project", f.other];
  const preview = (await execute([...args], f.context)) as { dryRun: boolean };
  expect(preview.dryRun).toBe(true);
  expect(Object.keys((await f.json(f.state)).mcpServers)).toEqual(["grafana", "docs"]);

  await execute([...args, "--apply"], f.context);
  expect(Object.keys((await f.json(f.state)).mcpServers)).toEqual(["docs"]);
  expect((await f.json(join(f.other, ".mcp.json"))).mcpServers).toEqual({
    keep: { command: "keep" },
    grafana: { command: "npx", args: ["grafana-mcp"] },
  });
  // The other keys of ~/.claude.json are untouched.
  expect((await f.json(f.state)).projects).toEqual({ [f.root]: { allowedTools: [] } });

  await execute(["rollback"], f.context);
  expect(Object.keys((await f.json(f.state)).mcpServers)).toEqual(["grafana", "docs"]);
  expect((await f.json(join(f.other, ".mcp.json"))).mcpServers).toEqual({
    keep: { command: "keep" },
  });
});

it("creates .mcp.json and refuses unknown servers, duplicates and missing folders", async () => {
  const f = await fixture();
  await execute(["mcp", "move-to-project", "docs", "--project", f.other, "--apply"], f.context);
  expect((await f.json(join(f.other, ".mcp.json"))).mcpServers.docs).toEqual({ command: "docs-mcp" });
  await expect(
    execute(["mcp", "move-to-project", "nope", "--project", f.other, "--apply"], f.context),
  ).rejects.toThrow(/not a user-scope MCP server/);
  await writeFile(join(f.root, ".mcp.json"), JSON.stringify({ mcpServers: { grafana: {} } }));
  await expect(
    execute(["mcp", "move-to-project", "grafana", "--project", f.root, "--apply"], f.context),
  ).rejects.toThrow(/already exists/);
  await expect(
    execute(["mcp", "move-to-project", "grafana", "--project", join(f.base, "gone"), "--apply"], f.context),
  ).rejects.toThrow(/Project folder not found/);
  // Nothing was half-written.
  expect(Object.keys((await f.json(f.state)).mcpServers)).toEqual(["grafana"]);
});

it("disables a server for one project reversibly", async () => {
  const f = await fixture();
  const args = ["mcp", "disable", "docs", "--project", f.root];
  const preview = (await execute(["--dry-run", ...args, "--apply"], f.context)) as { dryRun: boolean };
  expect(preview.dryRun).toBe(true);
  expect((await f.json(f.state)).projects[f.root].disabledMcpServers).toBeUndefined();

  await execute([...args, "--apply"], f.context);
  const after = await f.json(f.state);
  expect(after.projects[f.root]).toEqual({ allowedTools: [], disabledMcpServers: ["docs"] });
  expect(after.mcpServers.docs).toBeDefined();
  await expect(execute([...args, "--apply"], f.context)).rejects.toThrow(/already disabled/);
  await expect(
    execute(["mcp", "disable", "ghost", "--project", f.root, "--apply"], f.context),
  ).rejects.toThrow(/not an MCP server/);

  await execute(["rollback"], f.context);
  expect((await f.json(f.state)).projects[f.root]).toEqual({ allowedTools: [] });
});

it("doctor reports a server whose command is missing and names the fix", async () => {
  const f = await fixture();
  await writeFile(
    f.state,
    JSON.stringify({
      mcpServers: {
        broken: { command: "preflight-no-such-binary" },
        fine: { command: process.execPath },
        remote: { type: "http", url: "https://example.com/mcp" },
      },
    }),
  );
  const findings = (await execute(["doctor", "--no-transcripts"], f.context)) as Finding[];
  const missing = findings.filter((x) => x.code === "mcp-command-missing");
  expect(missing).toHaveLength(1);
  expect(missing[0]!.message).toContain("preflight-no-such-binary");
  expect(missing[0]!.command).toEqual(["mcp", "disable", "broken", "--project", f.root, "--apply"]);
  expect(missing[0]!.fix).toContain("preflight mcp disable broken --project");

  // The command the finding carries repairs it.
  await execute(missing[0]!.command!, f.context);
  const state = await f.json(f.state);
  expect(state.projects[f.root].disabledMcpServers).toEqual(["broken"]);
});

it("finds commands on PATH, by absolute path and relative to the project", async () => {
  const f = await fixture();
  const bin = join(f.base, "bin");
  await mkdir(bin);
  await writeFile(join(bin, "tool"), "#!/bin/sh\n", { mode: 0o755 });
  await writeFile(join(bin, "plain"), "x", { mode: 0o644 });
  expect(await commandExists("tool", f.root, bin, "linux")).toBe(true);
  expect(await commandExists("plain", f.root, bin, "linux")).toBe(false);
  expect(await commandExists("missing", f.root, bin, "linux")).toBe(false);
  expect(await commandExists(join(bin, "tool"), f.root, "", "linux")).toBe(true);
  expect(await commandExists("../bin/tool", join(f.base, "project"), "", "linux")).toBe(true);
});

it("the single-project finding carries the command that moves the server", async () => {
  const f = await fixture();
  const at = (m: number) => new Date(Date.now() - m * 60000).toISOString();
  await writeFile(
    join(f.home, ".claude", "projects", "p", "s.jsonl"),
    [
      {
        type: "assistant",
        sessionId: "s",
        cwd: f.other,
        timestamp: at(5),
        message: {
          model: "claude-sonnet-5-5",
          content: [{ type: "tool_use", id: "t1", name: "mcp__grafana__query", input: {} }],
          usage: { input_tokens: 1, output_tokens: 1 },
        },
      },
    ]
      .map((r) => JSON.stringify(r))
      .join("\n") + "\n",
  );
  const findings = (await execute(["doctor"], f.context)) as Finding[];
  const single = findings.find((x) => x.code === "mcp-global-single-project")!;
  expect(single.command).toEqual(["mcp", "move-to-project", "grafana", "--project", f.other, "--apply"]);
  await execute(single.command!, f.context);
  expect((await f.json(join(f.other, ".mcp.json"))).mcpServers.grafana).toBeDefined();
});

const unused = (name: string): Finding => ({
  code: "unused-context",
  severity: "warning",
  message: `MCP server ${name} was not used in the last 30 days (3 sessions). Tool definitions are not measured locally.`,
  resourceId: `mcp:${name}`,
});

it("prices an unused MCP server only from measured tool definitions", () => {
  const findings = [unused("grafana"), unused("idle")];
  // 1000 tokens x 100 requests x $0.0000001 per token = $0.01.
  priceMeasuredMcp(
    findings,
    new Map([["grafana", 1000]]),
    { requestsPerMonth: 100, cacheReadPerToken: 1e-6 },
    (id) => id.replace("mcp:", ""),
  );
  expect(findings[0]!.tokens).toBe(1000);
  expect(findings[0]!.usdPerMonth).toBe(0.1);
  expect(findings[0]!.message).toContain("measure about 1000 tokens");
  expect(findings[0]!.message).toContain("About $0.10/month");
  expect(findings[1]!.usdPerMonth).toBeUndefined();
  expect(findings[1]!.message).toContain("not measured locally");
});

it("measures the tool definitions of a connected server", async () => {
  const f = await fixture();
  const script = join(f.base, "server.cjs");
  await writeFile(
    script,
    `let t='';process.stdin.on('data',c=>{t+=c;let i;while((i=t.indexOf('\\n'))!==-1){const l=t.slice(0,i);t=t.slice(i+1);if(!l)continue;const q=JSON.parse(l);if(q.id===undefined)continue;const result=q.method==='initialize'?{protocolVersion:'2024-11-05',capabilities:{tools:{}},serverInfo:{name:'t',version:'1'}}:{tools:[{name:'search',description:'${"d".repeat(400)}',inputSchema:{type:'object',properties:{}}}]};process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:q.id,result})+'\\n');}});`,
  );
  const resource = ResourceSchema.parse({
    id: "mcp:probe",
    name: "probe",
    type: "mcp",
    scope: "project",
    enabled: true,
    harnesses: ["claude-code"],
    source: "test",
    tags: [],
    description: "",
    config: { command: process.execPath, args: [script] },
  });
  const result = await verifyResource(resource, true);
  expect(result.connected).toBe(true);
  expect((result as { toolTokens: number }).toolTokens).toBeGreaterThan(100);
}, 15000);
