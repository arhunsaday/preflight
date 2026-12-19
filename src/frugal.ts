import { join } from "node:path";
import { createAdapters, type Context } from "./adapters.js";
import { opusClass, searchAgent, wasUsed } from "./analysis.js";
import { SONNET } from "./cost.js";
import type { Resource } from "./schema.js";
import { jsonOut, planToggle, record } from "./toggle.js";
import { applyFiles, readText, type FileChange } from "./transaction.js";
import { readUsage } from "./usage.js";

/**
 * The frugal profile: Sonnet as the default model, cheaper models for
 * subagents that pin none, and unused MCP servers off. It edits Claude Code's
 * own files, so it is a profile of settings rather than of resources, and it
 * runs as one reversible transaction. Auto-compaction is left alone: no
 * settings key for it is documented, and Preflight does not write keys it
 * cannot verify.
 */
export const FRUGAL_DAYS = 30;
const OPUS_CLASS_RULES = ["claude-opus", "claude-fable", "claude-mythos"].map(
  (from) => ({ from, to: SONNET }),
);

/** Add `model: <model>` as the last frontmatter line; null without frontmatter. */
export function setAgentModel(text: string, model: string): string | null {
  const open = /^---[ \t]*(\r\n|\n)/.exec(text);
  if (!open) return null;
  const eol = open[1]!;
  const close = new RegExp(`(^|${eol})---[ \\t]*(${eol}|$)`).exec(
    text.slice(open[0].length - eol.length),
  );
  if (!close) return null;
  const at = open[0].length - eol.length + close.index + close[1]!.length;
  return `${text.slice(0, at)}model: ${model}${eol}${text.slice(at)}`;
}

const pathOf = (r: Resource) =>
  r.source.startsWith("file://") ? r.source.slice("file://".length) : "";

export async function frugal(
  context: Context,
  options: { dryRun: boolean; days?: number; now?: Date },
) {
  const days = options.days ?? FRUGAL_DAYS;
  const resources: Resource[] = [];
  for (const adapter of createAdapters(context))
    if (adapter.id === "claude-code")
      resources.push(
        ...(await adapter.read().catch(() => ({ resources: [] }))).resources,
      );
  const usage = await readUsage({
    home: context.home,
    agent: "claude-code",
    since: `${days}d`,
    whatIf: { rules: OPUS_CLASS_RULES },
    ...(options.now ? { now: options.now } : {}),
  });

  const files: FileChange[] = [];
  const notes: string[] = [];

  const settingsPath = join(context.home, ".claude", "settings.json");
  const settingsBefore = await readText(settingsPath);
  const settings = settingsBefore ? record(JSON.parse(settingsBefore)) : {};
  const model =
    typeof settings.model === "string" && settings.model.trim()
      ? settings.model
      : null;
  let modelChange: { from: string | null; to: string } | null = null;
  if (model === null || opusClass(model)) {
    modelChange = { from: model, to: "sonnet" };
    files.push({
      path: settingsPath,
      before: settingsBefore,
      after: jsonOut({ ...settings, model: "sonnet" }, settingsBefore ?? ""),
    });
  }

  const agents: { name: string; path: string; model: string }[] = [];
  for (const r of resources) {
    if (r.type !== "subagent" || !r.enabled) continue;
    if (typeof r.config.model === "string" && r.config.model.trim()) continue;
    const path = pathOf(r);
    const before = path ? await readText(path) : null;
    if (before === null) continue;
    const pick = searchAgent.test(`${r.name} ${r.description}`)
      ? "haiku"
      : "sonnet";
    const after = setAgentModel(before, pick);
    if (after === null) {
      notes.push(`${r.name}: no frontmatter in ${path}; left as it is.`);
      continue;
    }
    files.push({ path, before, after });
    agents.push({ name: r.name, path, model: pick });
  }

  // Without transcripts there is no evidence that a server is unused.
  const unused = usage.sessions
    ? resources.filter(
        (r) => r.type === "mcp" && r.enabled && !wasUsed(r, usage.invocations),
      )
    : [];
  if (!usage.sessions)
    notes.push("No Claude Code transcripts: MCP servers were left on.");
  let mcp: string[] = [];
  if (unused.length) {
    const plan = await planToggle(
      context,
      unused.map((r) => r.id),
      false,
    );
    files.push(...plan.files);
    mcp = plan.items.map((i) => i.name);
  }

  const result = await applyFiles(context.root, files, {
    actor: process.env.USER ?? "local",
    source: "apply frugal",
    dryRun: options.dryRun,
  });
  const saved = usage.whatIf?.savedUsd ?? 0;
  return {
    profile: "frugal",
    dryRun: options.dryRun,
    model: modelChange,
    subagents: agents,
    mcpDisabled: mcp,
    projectedSaving: {
      usdPerMonth: Math.round(((saved * 30) / days) * 100) / 100,
      windowDays: days,
      actualUsd: usage.whatIf?.actualUsd ?? 0,
      whatIfUsd: usage.whatIf?.whatIfUsd ?? 0,
      basis: `Your last ${days} days of Claude Code usage with Opus-class models repriced as ${SONNET} at list price. Cheaper subagents and fewer MCP tool definitions add to it and are not counted.`,
    },
    files: result.files,
    notes,
    ...(options.dryRun
      ? {
          next: files.length
            ? "Run preflight apply --profile frugal to write these changes."
            : undefined,
        }
      : {}),
  };
}
