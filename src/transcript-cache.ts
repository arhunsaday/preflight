// Claude Code transcripts are large (gigabytes), and almost all of it is
// message text that usage and the doctor never read. Each transcript is read
// once into slim records that keep only the fields those readers use, and the
// records are cached under ~/.preflight/cache/transcripts, keyed by the
// file's path, size and modification time. A changed file is read again.
import { createReadStream } from "node:fs";
import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { createInterface } from "node:readline";
import { join } from "node:path";

/** Bump when `slim` keeps different fields, so old caches are read again. */
const VERSION = 1;

export type TranscriptRecord = Record<string, unknown>;
export interface Transcript {
  /** Non-empty lines. */
  lines: number;
  /** Lines that are not JSON. */
  invalid: number;
  /** JSON lines that are not objects. */
  odd: number;
  records: TranscriptRecord[];
}

/** A tool result refused by a permission rule, the user or a hook. */
export const guardResult =
  /^(Permission for this action was denied|Permission to use .+ has been denied|The user doesn't want to proceed|<tool_use_error>Blocked:|\w+:\S+ hook error)/;
const tags =
  /<command-name>[\s\S]*?<\/command-name>|<user-prompt-submit-hook>[\s\S]*?<\/user-prompt-submit-hook>/g;

/** Message text without the prose: a guard prefix and the tags readers match. */
const reduce = (value: string) => {
  const head = guardResult.exec(value)?.[0] ?? "";
  const found = value.match(tags);
  return found ? [head, ...found].join("\n") : head;
};

export const transcriptText = (value: unknown): string =>
  typeof value === "string"
    ? value
    : Array.isArray(value)
      ? value.map(transcriptText).join("\n")
      : value && typeof value === "object"
        ? transcriptText(
            (value as Record<string, unknown>).text ??
              (value as Record<string, unknown>).content ??
              "",
          )
        : "";

const pick = (from: Record<string, unknown>, keys: string[]) => {
  const out: Record<string, unknown> = {};
  for (const key of keys) if (from[key] !== undefined) out[key] = from[key];
  return out;
};

const slimContent = (value: unknown): unknown =>
  typeof value === "string"
    ? reduce(value)
    : Array.isArray(value)
      ? value.map((item) =>
          item && typeof item === "object"
            ? {
                ...pick(item as Record<string, unknown>, ["type"]),
                ...(typeof (item as { text?: unknown }).text === "string"
                  ? { text: reduce((item as { text: string }).text) }
                  : {}),
              }
            : item,
        )
      : undefined;

function slimBlock(block: unknown): unknown {
  if (!block || typeof block !== "object") return block;
  const b = block as Record<string, unknown>;
  const out = pick(b, ["type", "name", "id", "is_error"]);
  if (b.input && typeof b.input === "object")
    out.input = pick(b.input as Record<string, unknown>, [
      "skill",
      "subagent_type",
      "file_path",
    ]);
  if (typeof b.text === "string") out.text = reduce(b.text);
  if (b.content !== undefined) out.content = slimContent(b.content);
  return out;
}

/** The fields usage and the doctor read from one transcript line. */
export function slim(row: Record<string, unknown>): TranscriptRecord {
  const out = pick(row, [
    "type",
    "subtype",
    "isMeta",
    "isSidechain",
    "sessionId",
    "timestamp",
    "cwd",
    "requestId",
    "preventedContinuation",
  ]);
  for (const key of ["failedHookErrorIndexes", "hookErrors"])
    if (Array.isArray(row[key]))
      out[key] = new Array((row[key] as unknown[]).length).fill(0);
  const attachment =
    row.attachment && typeof row.attachment === "object"
      ? (row.attachment as Record<string, unknown>)
      : undefined;
  if (attachment)
    out.attachment = pick(attachment, [
      "type",
      "filename",
      "hookEvent",
      "hookEventName",
      "hookName",
    ]);
  // UserPromptSubmit output is compared, never shown: keep its digest.
  const event = [
    row.hookEvent,
    row.hookEventName,
    attachment?.hookEvent,
    attachment?.hookEventName,
    attachment?.hookName,
  ].find((v) => typeof v === "string") as string | undefined;
  if (event && /UserPromptSubmit/.test(event))
    out.promptHookDigest = createHash("sha1")
      .update(transcriptText(attachment?.content ?? row.content ?? attachment ?? ""))
      .digest("hex");
  const message =
    row.message && typeof row.message === "object"
      ? (row.message as Record<string, unknown>)
      : undefined;
  if (message) {
    const m = pick(message, ["id", "model", "usage"]);
    if (typeof message.content === "string") m.content = reduce(message.content);
    else if (Array.isArray(message.content))
      m.content = message.content.map(slimBlock);
    out.message = m;
  }
  return out;
}

async function parse(path: string): Promise<Transcript> {
  const result: Transcript = { lines: 0, invalid: 0, odd: 0, records: [] };
  const lines = createInterface({
    input: createReadStream(path),
    crlfDelay: Infinity,
  });
  for await (const line of lines) {
    if (!line.trim()) continue;
    result.lines++;
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      result.invalid++;
      continue;
    }
    if (value && typeof value === "object" && !Array.isArray(value))
      result.records.push(slim(value as Record<string, unknown>));
    else result.odd++;
  }
  return result;
}

/**
 * The slim records of one transcript, from the cache in `cacheDir` when the
 * file has not changed. Without `cacheDir` the file is always read.
 */
export async function readTranscript(
  path: string,
  cacheDir?: string,
): Promise<Transcript> {
  if (!cacheDir) return parse(path);
  const { size, mtimeMs } = await stat(path);
  const entry = join(
    cacheDir,
    `${createHash("sha1").update(path).digest("hex")}.json`,
  );
  try {
    const cached = JSON.parse(await readFile(entry, "utf8")) as {
      version: number;
      size: number;
      mtimeMs: number;
      transcript: Transcript;
    };
    if (
      cached.version === VERSION &&
      cached.size === size &&
      cached.mtimeMs === mtimeMs
    )
      return cached.transcript;
  } catch {
    /* no entry yet, or an unreadable one: read the transcript */
  }
  const transcript = await parse(path);
  try {
    await mkdir(cacheDir, { recursive: true });
    const temporary = `${entry}.${process.pid}.tmp`;
    await writeFile(
      temporary,
      JSON.stringify({ version: VERSION, size, mtimeMs, transcript }),
    );
    await rename(temporary, entry);
  } catch {
    /* a cache that cannot be written only costs speed */
  }
  return transcript;
}

export const transcriptCacheDir = (home: string) =>
  join(home, ".preflight", "cache", "transcripts");
