import { join } from "node:path";
import type { Context } from "./adapters.js";
import { findingCatalog, opusClass, type Finding } from "./analysis.js";
import type { InstructionFile } from "./instructions.js";
import type { DoctorThresholds } from "./schema.js";
import { readText } from "./transaction.js";
import { priceFor, priceUsage, type UsageReport } from "./usage.js";

/**
 * What always-loaded context costs per token: the requests per month seen in
 * the window, and the cache-read list price of the models that served them.
 */
export interface CostBasis {
  requestsPerMonth: number;
  /** USD per token, weighted by each priced model's messages. */
  cacheReadPerToken: number;
  /** The Claude Code usage the basis and the model repricing come from. */
  report: UsageReport;
  days: number;
}

/** Messages of unpriced models are left out: their price is unknown, not zero. */
export function costBasis(report: UsageReport, days: number): CostBasis | null {
  const priced = report.byModel.filter((m) => priceFor(m.model));
  const messages = priced.reduce((t, m) => t + m.messages, 0);
  if (!messages) return null;
  const perMillion = priced.reduce(
    (t, m) => t + m.messages * priceFor(m.model)!.cacheRead,
    0,
  );
  return {
    requestsPerMonth: (messages * 30) / days,
    cacheReadPerToken: perMillion / messages / 1e6,
    report,
    days,
  };
}

const cents = (usd: number) => Math.round(usd * 100) / 100;
/** `$12.34`, or `$1234` from a hundred dollars. */
export const formatUsd = (usd: number) =>
  usd >= 100 ? `$${Math.round(usd)}` : `$${usd.toFixed(2)}`;

/** usdPerMonth = tokens x requestsPerMonth x cacheReadPerToken. */
export const monthlyCost = (
  basis: Pick<CostBasis, "requestsPerMonth" | "cacheReadPerToken">,
  tokens: number,
) =>
  cents(tokens * basis.requestsPerMonth * basis.cacheReadPerToken);

export const SONNET = "claude-sonnet-5-5";
/**
 * What the observed Opus-class spend would have saved if it had run on Sonnet
 * 5.5 at list price. Models without a price are left out.
 */
export function sonnetSaving(basis: CostBasis): number | undefined {
  let saved = 0;
  for (const m of basis.report.byModel) {
    if (!opusClass(m.model) || !priceFor(m.model)) continue;
    const alternative = priceUsage(
      {
        input_tokens: m.input,
        output_tokens: m.output,
        cache_creation_input_tokens: m.cacheWrite,
        cache_read_input_tokens: m.cacheRead,
      },
      SONNET,
      m.messages,
    );
    saved += m.cost - alternative.cost;
  }
  const monthly = cents((saved * 30) / basis.days);
  return monthly > 0 ? monthly : undefined;
}

const settingsFiles = (context: Context) => [
  ...(context.globalOnly
    ? []
    : [
        join(context.root, ".claude", "settings.local.json"),
        join(context.root, ".claude", "settings.json"),
      ]),
  join(context.home, ".claude", "settings.local.json"),
  join(context.home, ".claude", "settings.json"),
];

/** The default model that wins in Claude Code's settings, when it is Opus-class or higher. */
export async function defaultModelFinding(
  context: Context,
  basis: CostBasis | null,
): Promise<Finding[]> {
  for (const path of settingsFiles(context)) {
    const text = await readText(path).catch(() => null);
    if (text === null) continue;
    let model: unknown;
    try {
      model = (JSON.parse(text) as { model?: unknown }).model;
    } catch {
      continue;
    }
    if (typeof model !== "string" || !model.trim()) continue;
    if (!opusClass(model)) return [];
    const saving = basis ? sonnetSaving(basis) : undefined;
    return [
      {
        code: "default-model-expensive",
        severity: "warning",
        message: `${path}: the default model is ${model}.`,
        explanation: findingCatalog["default-model-expensive"]!.explanation,
        fix: `Set "model": "sonnet" in ${path}; use /model for the task that needs ${model}.`,
        path,
        ...(saving !== undefined ? { usdPerMonth: saving } : {}),
      },
    ];
  }
  return [];
}

/**
 * Add `usdPerMonth` and a phrase in the message to the findings whose tokens
 * are always loaded. Findings whose tokens or usage are unknown stay without
 * a figure.
 */
export function priceFindings(
  findings: Finding[],
  basis: CostBasis | null,
  files: InstructionFile[],
  thresholds: Pick<DoctorThresholds, "instructionsMaxTokens">,
) {
  if (!basis) return;
  for (const f of findings) {
    if (f.usdPerMonth !== undefined) continue;
    let tokens: number | undefined;
    if (f.code === "unused-context" || f.code === "skill-manual-candidate")
      tokens = f.tokens;
    else if (f.code === "claude-md-long") {
      // Only Claude Code's own usage is priced; Codex tokens are not.
      const file = files.find((x) => x.path === f.path);
      if (file?.agent === "claude-code")
        tokens = file.totalTokens - thresholds.instructionsMaxTokens;
    }
    if (!tokens || tokens <= 0) continue;
    const usd = monthlyCost(basis, tokens);
    if (usd <= 0) continue;
    f.usdPerMonth = usd;
  }
  for (const f of findings)
    if (f.usdPerMonth !== undefined && !f.message.includes("/month"))
      f.message += ` About ${formatUsd(f.usdPerMonth)}/month at ${f.code === "default-model-expensive" ? "list prices" : "cache-read prices"}.`;
}

/** Sum of the figures, or null when no finding has one. */
export function recoverableUsd(findings: Finding[]) {
  const priced = findings.filter((f) => f.usdPerMonth !== undefined);
  return priced.length
    ? cents(priced.reduce((t, f) => t + f.usdPerMonth!, 0))
    : null;
}

/**
 * Price the unused-MCP findings of servers whose tool definitions were
 * measured by connecting to them (`doctor --connect`). Tool schemas are not
 * readable from files, so a server that was not connected stays unpriced.
 */
export function priceMeasuredMcp(
  findings: Finding[],
  toolTokens: Map<string, number>,
  basis: Pick<CostBasis, "requestsPerMonth" | "cacheReadPerToken"> | null,
  nameOf: (resourceId: string) => string | undefined,
) {
  for (const f of findings) {
    if (f.code !== "unused-context" || !f.message.startsWith("MCP server "))
      continue;
    const tokens = toolTokens.get(nameOf(f.resourceId ?? "") ?? "");
    if (!tokens) continue;
    f.tokens = tokens;
    f.message = f.message.replace(
      " Tool definitions are not measured locally.",
      ` Its tool definitions measure about ${tokens} tokens.`,
    );
    if (!basis) continue;
    const usd = monthlyCost(basis, tokens);
    if (usd <= 0) continue;
    f.usdPerMonth = usd;
    f.message += ` About ${formatUsd(usd)}/month at cache-read prices.`;
  }
}
