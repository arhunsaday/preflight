import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse } from "jsonc-parser";
import { expect, it } from "vitest";
import { PreflightService } from "../src/service.js";
import { ResourceSchema, type HarnessId } from "../src/schema.js";
import { OpenCodeAdapter } from "../src/adapters/opencode.js";
import { CopilotAdapter } from "../src/adapters/copilot.js";

async function workspace() {
  const root = await mkdtemp(
    join(await realpath(tmpdir()), "preflight-agents-"),
  );
  const home = join(root, "home");
  return { service: new PreflightService({ root, home }), root, home };
}

const portable = {
  command: "npx",
  args: ["-y", "docs-mcp"],
  env: { DOCS_TOKEN: "${DOCS_TOKEN}" },
};
const mcp = (harness: HarnessId) =>
  ResourceSchema.parse({
    id: "mcp:docs",
    type: "mcp",
    name: "docs",
    source: "local:owned",
    scope: "global",
    harnesses: [harness],
    config: portable,
  });

it("writes an OpenCode server into mcp.servers, keeping the user's JSONC", async () => {
  const { service, root, home } = await workspace();
  const path = join(home, ".config", "opencode", "opencode.jsonc");
  await mkdir(join(path, ".."), { recursive: true });
  const user = `{
  // my model
  "model": "anthropic/claude-sonnet-5",
  "mcp": { "servers": { "mine": { "type": "remote", "url": "https://x/mcp" } } },
}
`;
  await writeFile(path, user);
  await service.init();
  await service.create(mcp("opencode"));
  const written = await readFile(path, "utf8");
  expect(written).toContain("// my model");
  expect(parse(written).mcp.servers.docs).toEqual({
    type: "local",
    command: ["npx", "-y", "docs-mcp"],
    environment: { DOCS_TOKEN: "{env:DOCS_TOKEN}" },
  });
  const read = (await new OpenCodeAdapter({ root, home }).read()).resources;
  expect(read.find((r) => r.name === "docs")!.config).toEqual(portable);
  expect(read.find((r) => r.name === "mine")!.config).toEqual({
    type: "http",
    url: "https://x/mcp",
  });
  await service.remove("mcp:docs");
  const after = await readFile(path, "utf8");
  expect(after).toContain("// my model");
  expect(parse(after)).toEqual(parse(user));
});

it("writes a Copilot CLI server into mcp-config.json and reads it back", async () => {
  const { service, root, home } = await workspace();
  await service.init();
  await service.create(mcp("copilot"));
  const path = join(home, ".copilot", "mcp-config.json");
  expect(JSON.parse(await readFile(path, "utf8"))).toEqual({
    mcpServers: { docs: { type: "local", ...portable, tools: ["*"] } },
  });
  const read = (await new CopilotAdapter({ root, home }).read()).resources;
  expect(read.find((r) => r.name === "docs")!.config).toEqual(portable);
  await service.remove("mcp:docs");
  await expect(readFile(path, "utf8")).rejects.toThrow(/ENOENT/);
});
