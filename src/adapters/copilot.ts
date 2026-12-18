import { homedir } from "node:os";
import { join, resolve } from "node:path";
import type { Scope } from "../schema.js";
import { JsonAgentAdapter, invalid, portableKeys } from "./json-agent.js";

/**
 * GitHub Copilot CLI.
 *
 * - MCP servers: `mcpServers` in `$COPILOT_HOME/mcp-config.json` (default
 *   `~/.copilot`) and, for a project, `.github/mcp.json`. The project's
 *   `.mcp.json`, which Copilot also reads, belongs to Claude Code here.
 * - Skills: `~/.copilot/skills` and `.github/skills`.
 * - Instructions: managed blocks in `~/.copilot/copilot-instructions.md` and
 *   `.github/copilot-instructions.md`.
 */

/** A portable MCP configuration as a Copilot CLI `mcpServers` entry. */
export function toCopilotServer(
  config: Record<string, unknown>,
): Record<string, unknown> {
  let out: Record<string, unknown>;
  if (typeof config.command === "string") {
    out = {
      type: config.type === "stdio" ? "stdio" : "local",
      command: config.command,
    };
    if (Array.isArray(config.args)) out.args = config.args;
    if (config.env) out.env = config.env;
  } else if (typeof config.url === "string") {
    out = { type: config.type === "sse" ? "sse" : "http", url: config.url };
    if (config.headers) out.headers = config.headers;
  } else throw invalid("MCP server has neither command nor URL");
  for (const [key, value] of Object.entries(config))
    if (!portableKeys.has(key) && value !== undefined && value !== null)
      out[key] = value;
  out.tools ??= ["*"];
  return out;
}

/** A Copilot CLI server entry as a portable configuration. */
export function fromCopilotServer(
  entry: Record<string, unknown>,
): Record<string, unknown> {
  const out = { ...entry };
  // Copilot calls a stdio server "local", and no tool list means every tool.
  if (out.type === "local") delete out.type;
  if (
    out.tools === undefined ||
    (Array.isArray(out.tools) && out.tools.length === 1 && out.tools[0] === "*")
  )
    delete out.tools;
  return out;
}

export class CopilotAdapter extends JsonAgentAdapter {
  readonly id = "copilot" as const;
  protected readonly serversKey = ["mcpServers"];
  /** COPILOT_HOME moves the user directory, unless a test or `--home` isolates it. */
  copilotHome() {
    const env = process.env.COPILOT_HOME;
    return env && resolve(this.context.home) === resolve(homedir())
      ? resolve(env)
      : join(this.context.home, ".copilot");
  }
  paths() {
    return {
      global: this.copilotHome(),
      project: join(this.context.root, ".github"),
    };
  }
  // `.github` alone is any GitHub repository, not a sign of Copilot.
  protected detectPaths() {
    return [
      this.copilotHome(),
      this.mcpPath("project"),
      this.instructionsPath("project"),
      join(this.context.root, ".github", "skills"),
    ];
  }
  mcpPath(scope: Scope) {
    return scope === "global"
      ? join(this.copilotHome(), "mcp-config.json")
      : join(this.context.root, ".github", "mcp.json");
  }
  instructionsPath(scope: Scope) {
    return join(this.paths()[scope], "copilot-instructions.md");
  }
  toServer(config: Record<string, unknown>) {
    return toCopilotServer(config);
  }
  fromServer(entry: Record<string, unknown>) {
    return fromCopilotServer(entry);
  }
}
