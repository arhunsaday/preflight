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
import { execute } from "../src/commands.js";
import { setAgentModel } from "../src/frugal.js";

const message = (id: string, model: string, tools: string[] = []) =>
  JSON.stringify({
    type: "assistant",
    sessionId: "s1",
    requestId: `r-${id}`,
    cwd: "/work/repo",
    timestamp: new Date(Date.now() - 86_400_000).toISOString(),
    message: {
      id,
      model,
      content: tools.map((name, i) => ({
        type: "tool_use",
        id: `${id}-${i}`,
        name,
        input: {},
      })),
      usage: {
        input_tokens: 1_000_000,
        output_tokens: 100_000,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0,
      },
    },
  });

async function fixture(transcripts = true) {
  const root = await realpath(
    await mkdtemp(join(await realpath(tmpdir()), "preflight-frugal-")),
  );
  const home = join(root, "home");
  const project = join(root, "project");
  await mkdir(join(home, ".claude", "agents"), { recursive: true });
  await mkdir(project, { recursive: true });
  await writeFile(
    join(home, ".claude", "settings.json"),
    JSON.stringify({ model: "opus", theme: "dark" }, null, 2) + "\n",
  );
  await writeFile(
    join(home, ".claude", "agents", "builder.md"),
    "---\nname: builder\ndescription: Implements features\n---\nBuild it.\n",
  );
  await writeFile(
    join(home, ".claude", "agents", "scout.md"),
    "---\nname: scout\ndescription: Search the codebase\n---\nFind it.\n",
  );
  await writeFile(
    join(home, ".claude", "agents", "pinned.md"),
    "---\nname: pinned\ndescription: Keeps its model\nmodel: opus\n---\nBody.\n",
  );
  await writeFile(
    join(home, ".claude.json"),
    JSON.stringify({
      mcpServers: {
        used: { command: "node", args: ["used.js"] },
        idle: { command: "node", args: ["idle.js"] },
      },
    }),
  );
  if (transcripts) {
    const dir = join(home, ".claude", "projects", "-work-repo");
    await mkdir(dir, { recursive: true });
    await writeFile(
      join(dir, "s1.jsonl"),
      [
        message("m1", "claude-opus-5-5-20261001", ["mcp__used__ping"]),
        message("m2", "claude-opus-5-5-20261001"),
      ].join("\n"),
    );
  }
  return { root, home, project };
}
const read = (path: string) => readFile(path, "utf8");

it("previews the diff and a saving priced from real usage, without writing", async () => {
  const { home, project } = await fixture();
  const out = (await execute(["--dry-run", "apply", "--profile", "frugal"], {
    root: project,
    home,
  })) as {
    dryRun: boolean;
    model: { from: string; to: string };
    subagents: { name: string; model: string }[];
    mcpDisabled: string[];
    projectedSaving: { usdPerMonth: number; actualUsd: number };
    files: { path: string }[];
  };
  expect(out.dryRun).toBe(true);
  expect(out.model).toEqual({ from: "opus", to: "sonnet" });
  expect(out.subagents).toEqual([
    expect.objectContaining({ name: "builder", model: "sonnet" }),
    expect.objectContaining({ name: "scout", model: "haiku" }),
  ]);
  expect(out.mcpDisabled).toEqual(["idle"]);
  // Two Opus 5.5 messages: $6 each at list price, $3 each on Sonnet 5.5.
  expect(out.projectedSaving.actualUsd).toBeCloseTo(12);
  expect(out.projectedSaving.usdPerMonth).toBeCloseTo(6);
  expect(out.files.length).toBe(5);
  expect(
    JSON.parse(await read(join(home, ".claude", "settings.json"))),
  ).toEqual({ model: "opus", theme: "dark" });
  expect(await read(join(home, ".claude", "agents", "builder.md"))).not.toMatch(
    /model:/,
  );
});

it("applies the profile and rollback restores every file", async () => {
  const { home, project } = await fixture();
  const claude = join(home, ".claude");
  const before = {
    settings: await read(join(claude, "settings.json")),
    json: await read(join(home, ".claude.json")),
    builder: await read(join(claude, "agents", "builder.md")),
  };
  await execute(["apply", "--profile", "frugal"], { root: project, home });
  expect(JSON.parse(await read(join(claude, "settings.json")))).toEqual({
    model: "sonnet",
    theme: "dark",
  });
  expect(await read(join(claude, "agents", "builder.md"))).toBe(
    "---\nname: builder\ndescription: Implements features\nmodel: sonnet\n---\nBuild it.\n",
  );
  expect(await read(join(claude, "agents", "scout.md"))).toMatch(
    /^model: haiku$/m,
  );
  expect(await read(join(claude, "agents", "pinned.md"))).toMatch(
    /^model: opus$/m,
  );
  const servers = JSON.parse(await read(join(home, ".claude.json"))).mcpServers;
  expect(Object.keys(servers)).toEqual(["used"]);

  await execute(["rollback"], { root: project, home });
  expect(await read(join(claude, "settings.json"))).toBe(before.settings);
  expect(await read(join(home, ".claude.json"))).toBe(before.json);
  expect(await read(join(claude, "agents", "builder.md"))).toBe(before.builder);
});

it("leaves MCP servers on when there are no transcripts to prove they are idle", async () => {
  const { home, project } = await fixture(false);
  const out = (await execute(["--dry-run", "apply", "--profile", "frugal"], {
    root: project,
    home,
  })) as {
    mcpDisabled: string[];
    notes: string[];
    projectedSaving: { usdPerMonth: number };
  };
  expect(out.mcpDisabled).toEqual([]);
  expect(out.notes.join(" ")).toMatch(/No Claude Code transcripts/);
  expect(out.projectedSaving.usdPerMonth).toBe(0);
});

it("does nothing when the setup is already frugal", async () => {
  const { home, project } = await fixture(false);
  await writeFile(
    join(home, ".claude", "settings.json"),
    JSON.stringify({ model: "sonnet" }),
  );
  for (const n of ["builder", "scout"])
    await writeFile(
      join(home, ".claude", "agents", `${n}.md`),
      `---\nname: ${n}\nmodel: haiku\n---\n`,
    );
  const out = (await execute(["apply", "--profile", "frugal"], {
    root: project,
    home,
  })) as { files: unknown[]; model: unknown };
  expect(out.files).toEqual([]);
  expect(out.model).toBeNull();
});

it("inserts a model line into frontmatter only", () => {
  expect(setAgentModel("---\nname: a\n---\nbody\n", "haiku")).toBe(
    "---\nname: a\nmodel: haiku\n---\nbody\n",
  );
  expect(setAgentModel("---\r\nname: a\r\n---\r\nx", "sonnet")).toBe(
    "---\r\nname: a\r\nmodel: sonnet\r\n---\r\nx",
  );
  expect(setAgentModel("no frontmatter", "sonnet")).toBeNull();
});
