import { expect, it } from "vitest";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { recommend } from "../src/recommend.js";
import type { Resource } from "../src/schema.js";

const skill = (name: string, tags: string[]): Resource => ({
  id: `skill:${name}`,
  type: "skill",
  name,
  description: `${name} skill`,
  source: "file:///x",
  scope: "project",
  harnesses: ["claude-code"],
  enabled: true,
  config: {},
  content: `---\nname: ${name}\ndescription: ${name} skill\n---\nBody\n`,
  tags,
});

it("recommends manual skills and MCP servers for the detected stack", async () => {
  const root = await mkdtemp(join(tmpdir(), "preflight-recommend-"));
  await mkdir(join(root, "apps", "web"), { recursive: true });
  await writeFile(
    join(root, "apps", "web", "package.json"),
    JSON.stringify({ dependencies: { next: "15", react: "19" } }),
  );
  await writeFile(join(root, "main.tf"), "");
  const result = await recommend(
    root,
    [skill("react-patterns", ["react"]), skill("go-style", ["go"])],
    [skill("playwright", [])].map((r) => ({ ...r, type: "mcp" as const })),
  );
  expect(result.stacks.map((s) => s.id)).toEqual([
    "react",
    "next",
    "terraform",
  ]);
  const names = result.recommended.map((r) => r.name);
  expect(names).toContain("react-patterns");
  expect(names).not.toContain("go-style");
  expect(names).not.toContain("playwright");
  const picked = result.resources.find((r) => r.name === "react-patterns")!;
  expect(picked.config["disable-model-invocation"]).toBe(true);
  expect(picked.content).toContain("disable-model-invocation: true");
});
