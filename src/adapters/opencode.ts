import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import type { Scope } from "../schema.js";
import {
  JsonAgentAdapter,
  editJsonc,
  invalid,
  parseJsonc,
  portableKeys,
} from "./json-agent.js";

/**
 * OpenCode.
 *
 * - MCP servers: `mcp.servers.<name>` in `opencode.json(c)`: the user file in
 *   `$XDG_CONFIG_HOME/opencode` (default `~/.config/opencode`), the project
 *   file in `.opencode/` or at the project root. Local servers take a command
 *   array and `environment`; remote ones speak streamable HTTP. Entries in the
 *   older layout, directly under `mcp` with `enabled`, are read too.
 * - Skills: `~/.config/opencode/skills` and `.opencode/skills`.
 * - Instructions: managed blocks in `~/.config/opencode/AGENTS.md` and the
 *   project's `AGENTS.md`, the file Codex also reads.
 */

const toEnv = (value: unknown) =>
  typeof value === "string"
    ? value.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, "{env:$1}")
    : value;
const fromEnv = (value: unknown) =>
  typeof value === "string"
    ? value.replace(/\{env:([A-Za-z_][A-Za-z0-9_]*)\}/g, "${$1}")
    : value;
const mapValues = (
  record: unknown,
  map: (value: unknown) => unknown,
): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries((record ?? {}) as Record<string, unknown>).map(([k, v]) => [
      k,
      map(v),
    ]),
  );

/** A portable MCP configuration as an OpenCode `mcp.servers` entry. */
export function toOpenCodeServer(
  config: Record<string, unknown>,
): Record<string, unknown> {
  let out: Record<string, unknown>;
  if (config.type === "sse")
    throw invalid(
      "OpenCode supports stdio and streamable HTTP MCP servers, not SSE",
    );
  if (typeof config.command === "string") {
    out = {
      type: "local",
      command: [
        config.command,
        ...(Array.isArray(config.args) ? config.args : []),
      ],
    };
    if (config.env && Object.keys(config.env).length)
      out.environment = mapValues(config.env, toEnv);
  } else if (typeof config.url === "string") {
    out = { type: "remote", url: config.url };
    if (config.headers && Object.keys(config.headers).length)
      out.headers = mapValues(config.headers, toEnv);
  } else throw invalid("MCP server has neither command nor URL");
  for (const [key, value] of Object.entries(config))
    if (!portableKeys.has(key) && value !== undefined && value !== null)
      out[key] = value;
  return out;
}

/** An OpenCode server entry as a portable configuration. */
export function fromOpenCodeServer(
  entry: Record<string, unknown>,
): Record<string, unknown> {
  const { type, command, environment, url, headers, ...rest } = entry;
  const out: Record<string, unknown> = {};
  if (type === "local" && Array.isArray(command)) {
    out.command = command[0];
    if (command.length > 1) out.args = command.slice(1);
    if (environment) out.env = mapValues(environment, fromEnv);
  } else if (type === "remote") {
    out.type = "http";
    out.url = url;
    if (headers) out.headers = mapValues(headers, fromEnv);
  } else return entry;
  return { ...out, ...rest };
}

/** Set an OpenCode server's own off switch, keeping every other byte. */
export function setOpenCodeDisabled(
  text: string,
  name: string,
  disabled: boolean,
) {
  const doc = parseJsonc(text, "opencode.json");
  const servers = doc.mcp as Record<string, unknown> | undefined;
  const native = (servers?.servers as Record<string, unknown> | undefined)?.[
    name
  ];
  if (native)
    return editJsonc(
      text,
      ["mcp", "servers", name, "disabled"],
      disabled || undefined,
    );
  if (servers?.[name])
    return editJsonc(
      text,
      ["mcp", name, "enabled"],
      disabled ? false : undefined,
    );
  throw new Error(`MCP server not found in OpenCode config: ${name}`);
}

const configNames = ["opencode.json", "opencode.jsonc"];
/** OpenCode reads `opencode.jsonc` over `opencode.json`, and writes `.jsonc` when there is neither. */
const configIn = (dir: string) =>
  configNames
    .map((name) => join(dir, name))
    .filter((path) => existsSync(path))
    .at(-1);

export class OpenCodeAdapter extends JsonAgentAdapter {
  readonly id = "opencode" as const;
  protected readonly serversKey = ["mcp", "servers"];
  /** XDG_CONFIG_HOME moves the user directory, unless a test or `--home` isolates it. */
  configHome() {
    const env = process.env.XDG_CONFIG_HOME;
    return env && resolve(this.context.home) === resolve(homedir())
      ? join(resolve(env), "opencode")
      : join(this.context.home, ".config", "opencode");
  }
  paths() {
    return {
      global: this.configHome(),
      project: join(this.context.root, ".opencode"),
    };
  }
  protected detectPaths() {
    return [
      this.configHome(),
      join(this.context.root, ".opencode"),
      ...configNames.map((name) => join(this.context.root, name)),
    ];
  }
  mcpPath(scope: Scope) {
    if (scope === "global")
      return (
        configIn(this.configHome()) ?? join(this.configHome(), "opencode.jsonc")
      );
    return (
      configIn(join(this.context.root, ".opencode")) ??
      configIn(this.context.root) ??
      join(this.context.root, "opencode.jsonc")
    );
  }
  instructionsPath(scope: Scope) {
    return scope === "global"
      ? join(this.configHome(), "AGENTS.md")
      : join(this.context.root, "AGENTS.md");
  }
  toServer(config: Record<string, unknown>) {
    return toOpenCodeServer(config);
  }
  fromServer(entry: Record<string, unknown>) {
    return fromOpenCodeServer(entry);
  }
  servers(doc: Record<string, unknown>) {
    const mcp = doc.mcp;
    const legacy =
      mcp && typeof mcp === "object" && !Array.isArray(mcp)
        ? Object.entries(mcp as Record<string, unknown>)
            .filter(
              ([name, entry]) =>
                name !== "servers" &&
                name !== "timeout" &&
                !!entry &&
                typeof entry === "object" &&
                "type" in entry,
            )
            .map(([name, entry]) => ({ name, entry, at: ["mcp", name] }))
        : [];
    return [...super.servers(doc), ...legacy];
  }
  /** The project's AGENTS.md text is Codex's to list; OpenCode reads the same file. */
  protected listsOwnText(scope: Scope) {
    return scope === "global";
  }
  enabled(entry: Record<string, unknown>) {
    return entry.disabled !== true && entry.enabled !== false;
  }
}
