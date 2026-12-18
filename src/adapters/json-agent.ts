import { lstat, readdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { applyEdits, modify, parse, type ParseError } from "jsonc-parser";
import { z } from "zod";
import {
  ResourceSchema,
  type HarnessId,
  type Resource,
  type ResourceType,
  type Scope,
} from "../schema.js";
import { applyFiles, readText, type FileChange } from "../transaction.js";
import { managedBlocks, setManagedBlock, unmanagedText } from "../agents-md.js";
import {
  adoptedIn,
  emptyDirectoryTree,
  frontmatter,
  object,
  slug,
  type Context,
  type HarnessAdapter,
  type HarnessPaths,
  type HarnessState,
} from "./common.js";
import { canonical, jsonGet, jsonPart, mdPart } from "./parts.js";

/**
 * An agent that keeps MCP servers in a JSON (or JSONC) file, skills in a
 * `skills` folder and instructions in a Markdown file: OpenCode and GitHub
 * Copilot CLI. Preflight edits only its own server entries (comments and
 * formatting around them are kept) and its own marker-delimited instruction
 * blocks.
 */

/** Keys of a portable (Claude-style) MCP configuration that a dialect maps. */
export const portableKeys = new Set([
  "type",
  "url",
  "headers",
  "command",
  "args",
  "env",
  "adoptedBy",
  "adoptedPath",
]);

export const invalid = (message: string) =>
  new Error(`Invalid resource: ${message}`);

/** A JSON or JSONC document as an object; a syntax error is reported, not guessed. */
export function parseJsonc(text: string, path: string) {
  if (!text.trim()) return {};
  const errors: ParseError[] = [];
  const value: unknown = parse(text, errors, { allowTrailingComma: true });
  if (errors.length) throw new Error(`${path}: invalid JSON`);
  return object(value);
}

/** Set (or, with `undefined`, remove) one value and keep every other byte. */
export function editJsonc(text: string, path: string[], value: unknown) {
  const base = text.trim() ? text : "{}\n";
  return applyEdits(
    base,
    modify(base, path, value, {
      formattingOptions: { insertSpaces: true, tabSize: 2, eol: "\n" },
    }),
  );
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

async function exists(path: string) {
  try {
    await lstat(path);
    return true;
  } catch {
    return false;
  }
}
async function names(path: string) {
  try {
    return await readdir(path);
  } catch (e) {
    if (
      (e as NodeJS.ErrnoException).code === "ENOENT" ||
      (e as NodeJS.ErrnoException).code === "ENOTDIR"
    )
      return [];
    throw e;
  }
}

export abstract class JsonAgentAdapter implements HarnessAdapter {
  abstract readonly id: HarnessId;
  readonly capabilities: ResourceType[] = ["skill", "mcp", "instructions"];
  private parts = new Map<string, string>();
  constructor(readonly context: Context) {}
  /** Global and project folders; skills live in `<folder>/skills`. */
  abstract paths(): HarnessPaths;
  /** Paths whose presence means the agent is set up here. */
  protected abstract detectPaths(): string[];
  abstract mcpPath(scope: Scope): string;
  abstract instructionsPath(scope: Scope): string;
  /** Where new server entries go in the MCP file. */
  protected abstract readonly serversKey: string[];
  /** A portable MCP configuration in this agent's dialect. */
  abstract toServer(config: Record<string, unknown>): Record<string, unknown>;
  /** An entry of this agent's MCP file as a portable configuration. */
  abstract fromServer(entry: Record<string, unknown>): Record<string, unknown>;
  /** The servers a parsed MCP file declares, with the path of each entry. */
  servers(doc: Record<string, unknown>) {
    const block = jsonGet(doc, this.serversKey);
    return Object.entries(isObject(block) ? block : {}).map(
      ([name, entry]) => ({ name, entry, at: [...this.serversKey, name] }),
    );
  }
  enabled(entry: Record<string, unknown>) {
    return entry.disabled !== true;
  }
  /** Whether the person's own text in an instructions file is listed here. */
  protected listsOwnText(_scope: Scope) {
    return true;
  }

  sharedFiles() {
    return (["global", "project"] as const).flatMap((s) => [
      this.mcpPath(s),
      this.instructionsPath(s),
    ]);
  }
  lockPart(path: string) {
    return this.parts.get(resolve(path));
  }
  async detect() {
    for (const path of this.detectPaths()) if (await exists(path)) return true;
    return false;
  }
  target(resource: Resource): { path: string; key?: string; section?: string } {
    if (!this.capabilities.includes(resource.type))
      throw new Error(`${this.id} does not support ${resource.type}`);
    switch (resource.type) {
      case "skill":
        return {
          path: join(
            this.paths()[resource.scope],
            adoptedIn(resource, this.id) ??
              join("skills", slug(resource.id), "SKILL.md"),
          ),
        };
      case "mcp":
        return {
          path: this.mcpPath(resource.scope),
          section: this.serversKey.join("."),
          key: resource.name,
        };
      default:
        return {
          path: this.instructionsPath(resource.scope),
          section: "agents-md",
          key: resource.id,
        };
    }
  }
  async plan(desired: Resource[], previous: Resource[]) {
    const relevant = (r: Resource) =>
      r.harnesses.includes(this.id) &&
      r.enabled &&
      this.capabilities.includes(r.type);
    const wanted = desired.filter(relevant);
    const old = previous.filter(relevant);
    const targets = new Set<string>();
    for (const resource of wanted) {
      if (resource.type === "mcp" && resource.config.unsupportedReason)
        throw invalid(String(resource.config.unsupportedReason));
      const target = this.target(resource);
      const key = target.path + "#" + (target.key ?? "");
      if (targets.has(key)) throw new Error(`Target collision: ${key}`);
      targets.add(key);
    }
    const files = new Map<string, FileChange>();
    const obtain = async (path: string) => {
      let file = files.get(path);
      if (!file) {
        const before = await readText(path);
        file = { path, before, after: before };
        files.set(path, file);
      }
      return file;
    };
    // A server that stays managed is updated in place rather than removed
    // and added again, so its entry keeps its position and formatting.
    const where = (r: Resource) => {
      const target = this.target(r);
      return target.path + "#" + (target.key ?? "");
    };
    const kept = new Set(wanted.filter((r) => r.type === "mcp").map(where));
    const owned = new Set(old.filter((r) => r.type === "mcp").map(where));
    for (const resource of [
      ...old.filter((r) => r.type !== "mcp" || !kept.has(where(r))),
      ...wanted,
    ]) {
      const removing = !wanted.includes(resource);
      const target = this.target(resource);
      const file = await obtain(target.path);
      if (resource.type === "skill") {
        if (!removing && !resource.content?.trim())
          throw invalid(
            `inspect and materialize skill content before applying ${resource.id}`,
          );
        file.after = removing ? null : resource.content!;
        for (const asset of z
          .array(z.object({ path: z.string(), contents: z.string() }))
          .parse(resource.config.files ?? [])) {
          if (asset.path === "SKILL.md") continue;
          if (
            !asset.path ||
            asset.path.startsWith("/") ||
            asset.path.includes("\\") ||
            asset.path.includes(":") ||
            asset.path
              .split("/")
              .some((part) => part === ".." || part === "." || !part)
          )
            throw new Error("Invalid resource asset path");
          const extra = await obtain(join(dirname(target.path), asset.path));
          extra.after = removing ? null : asset.contents;
        }
      } else if (resource.type === "mcp") {
        const text = file.after ?? "";
        const doc = parseJsonc(text, target.path);
        const found = this.servers(doc).find((s) => s.name === resource.name);
        if (removing) {
          if (found) {
            let next = editJsonc(text, found.at, undefined);
            // Drop the containers the last entry leaves empty.
            for (let i = found.at.length - 1; i > 0; i--) {
              const parent = found.at.slice(0, i);
              const value = jsonGet(parseJsonc(next, target.path), parent);
              if (!isObject(value) || Object.keys(value).length) break;
              next = editJsonc(next, parent, undefined);
            }
            file.after = next;
          }
        } else {
          const value = this.toServer(resource.config);
          if (found) {
            const same =
              isObject(found.entry) &&
              canonical(this.fromServer(found.entry)) ===
                canonical(this.fromServer(value));
            if (owned.has(where(resource))) {
              if (!same) file.after = editJsonc(text, found.at, value);
            } else if (!(resource.config.adoptedBy === this.id && same))
              throw new Error(`Refusing unmanaged entry: ${resource.name}`);
            continue;
          }
          file.after = editJsonc(
            text,
            [...this.serversKey, resource.name],
            value,
          );
        }
        // A file left as a bare `{}` goes; one with comments stays.
        if (file.after !== null && /^\{\s*\}$/.test(file.after.trim()))
          file.after = null;
      } else {
        if (!removing && !resource.content?.trim())
          throw invalid(`instructions ${resource.id} have no content`);
        file.after = setManagedBlock(
          file.after,
          resource.id,
          removing ? null : resource.content!,
        );
      }
    }
    // Shared files are digested by the parts Preflight owns, so the person's
    // own servers and text are not drift.
    this.parts.clear();
    for (const scope of ["global", "project"] as const) {
      const mine = wanted.filter((r) => r.scope === scope);
      const config = this.mcpPath(scope);
      if (files.has(config))
        this.parts.set(
          resolve(config),
          jsonPart(
            mine
              .filter((r) => r.type === "mcp")
              .map((r) => [...this.serversKey, r.name]),
          ),
        );
      const instructions = this.instructionsPath(scope);
      if (files.has(instructions))
        this.parts.set(
          resolve(instructions),
          mdPart(
            mine.filter((r) => r.type === "instructions").map((r) => r.id),
          ),
        );
    }
    return [...files.values()];
  }
  async write(plan: { files: FileChange[]; dryRun?: boolean }) {
    return applyFiles(this.context.root, plan.files, {
      actor: process.env.USER ?? "local",
      dryRun: plan.dryRun ?? false,
    });
  }
  async read(): Promise<HarnessState> {
    const resources: Resource[] = [];
    const issues: string[] = [];
    for (const scope of ["global", "project"] as const) {
      if (scope === "project" && this.context.globalOnly) continue;
      const skills = join(this.paths()[scope], "skills");
      for (const name of await names(skills)) {
        if (name.startsWith(".")) continue;
        const path = join(skills, name, "SKILL.md");
        try {
          const content = await readText(path);
          if (content === null) {
            if (await emptyDirectoryTree(dirname(path)).catch(() => false))
              continue;
            issues.push(`Broken or missing resource: ${path}`);
            continue;
          }
          const meta = frontmatter(content);
          resources.push(
            ResourceSchema.parse({
              id: `skill:${this.id}:${scope}:${name.replace(/[^a-z0-9._-]/gi, "-")}`,
              type: "skill",
              name: typeof meta.name === "string" ? meta.name : name,
              description:
                typeof meta.description === "string" ? meta.description : "",
              source: `file://${path}`,
              scope,
              harnesses: [this.id],
              content,
              config: meta,
            }),
          );
        } catch (e) {
          issues.push(`${path}: ${String(e)}`);
        }
      }
      const mcpPath = this.mcpPath(scope);
      const raw = await readText(mcpPath);
      if (raw !== null) {
        let doc: Record<string, unknown> | null = null;
        try {
          doc = parseJsonc(raw, mcpPath);
        } catch (e) {
          issues.push(String(e).replace(/^Error: /, ""));
        }
        for (const { name, entry } of doc ? this.servers(doc) : []) {
          if (!isObject(entry)) {
            issues.push(`${mcpPath}: MCP server ${name} is not an object`);
            continue;
          }
          resources.push(
            ResourceSchema.parse({
              id: `mcp:${this.id}:${scope}:${slug(name)}`,
              type: "mcp",
              name,
              source: `file://${mcpPath}`,
              scope,
              harnesses: [this.id],
              enabled: this.enabled(entry),
              config: this.fromServer(entry),
            }),
          );
        }
      }
      const path = this.instructionsPath(scope);
      const text = await readText(path);
      if (text !== null)
        try {
          for (const block of managedBlocks(text))
            resources.push(
              ResourceSchema.parse({
                id: `instructions:${this.id}:${scope}:${block.id.replace(/[^a-z0-9._-]/gi, "-")}`,
                type: "instructions",
                name: block.id,
                source: `file://${path}`,
                scope,
                harnesses: [this.id],
                content: block.content,
                config: { block: block.id },
              }),
            );
          const own = unmanagedText(text);
          if (own.trim() && this.listsOwnText(scope))
            resources.push(
              ResourceSchema.parse({
                id: `instructions:${this.id}:${scope}:own`,
                type: "instructions",
                name: path.slice(path.lastIndexOf("/") + 1),
                source: `file://${path}`,
                scope,
                harnesses: [this.id],
                content: own,
                config: { block: "" },
              }),
            );
        } catch (e) {
          issues.push(`${path}: ${String(e)}`);
        }
    }
    return { resources, issues };
  }
}
