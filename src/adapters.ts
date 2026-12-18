import { lstat, readdir } from "node:fs/promises";
import { join, dirname, resolve } from "node:path";
import { z } from "zod";
import {
  ResourceSchema,
  type Resource,
  type HarnessId,
  type ResourceType,
  type Scope,
} from "./schema.js";
import {
  adoptedIn,
  emptyDirectoryTree,
  frontmatter,
  object,
  slug,
  type Context,
  type HarnessAdapter,
  type HarnessState,
} from "./adapters/common.js";
import { CodexAdapter } from "./adapters/codex.js";
import { OpenCodeAdapter } from "./adapters/opencode.js";
import { CopilotAdapter } from "./adapters/copilot.js";
import { managedBlocks, setManagedBlock } from "./agents-md.js";
import { mdPart } from "./adapters/parts.js";
export {
  digest,
  frontmatter,
  safeRelative,
  type Context,
  type HarnessAdapter,
  type HarnessNote,
  type HarnessPaths,
  type HarnessState,
} from "./adapters/common.js";
import {
  readText,
  jsonText,
  applyFiles,
  type FileChange,
} from "./transaction.js";
/** The extraKnownMarketplaces entry a plugin resource names, if any. */
export function pluginMarketplace(resource: Resource) {
  const parsed = z
    .object({
      name: z.string().regex(/^[a-z0-9][a-z0-9._-]*$/i),
      source: z.union([
        z
          .object({
            source: z.literal("github"),
            repo: z.string().regex(/^[\w.-]+\/[\w.-]+$/),
            ref: z.string().optional(),
          })
          .strict(),
        z
          .object({ source: z.literal("directory"), path: z.string().min(1) })
          .strict(),
        z
          .object({
            source: z.literal("git"),
            url: z.string().url(),
            ref: z.string().optional(),
          })
          .strict(),
      ]),
    })
    .strict()
    .safeParse(resource.config.marketplace);
  if (!parsed.success) return undefined;
  if (resource.name.split("@")[1] !== parsed.data.name)
    throw new Error(
      "Invalid resource: plugin marketplace differs from name@marketplace",
    );
  return parsed.data;
}
class FileAdapter implements HarnessAdapter {
  capabilities: ResourceType[];
  constructor(
    readonly id: HarnessId,
    readonly context: Context,
  ) {
    this.capabilities =
      id === "claude-code"
        ? [
            "skill",
            "mcp",
            "subagent",
            "hook",
            "command",
            "statusline",
            "plugin",
            "instructions",
          ]
        : ["skill", "mcp", "command", "instructions"];
  }
  private parts = new Map<string, string>();
  /** CLAUDE.md is the user's file too: Preflight edits only its own blocks. */
  instructionsPath(scope: Scope) {
    return scope === "global"
      ? join(this.paths().global, "CLAUDE.md")
      : join(this.context.root, "CLAUDE.md");
  }
  sharedFiles() {
    return this.id === "claude-code"
      ? (["global", "project"] as const).map((s) => this.instructionsPath(s))
      : [];
  }
  lockPart(path: string) {
    return this.parts.get(resolve(path));
  }
  paths() {
    return {
      global: join(
        this.context.home,
        this.id === "claude-code" ? ".claude" : ".cursor",
      ),
      project: join(
        this.context.root,
        this.id === "claude-code" ? ".claude" : ".cursor",
      ),
    };
  }
  async detect() {
    return (
      await Promise.all(
        Object.values(this.paths()).map(async (p) => {
          try {
            await lstat(p);
            return true;
          } catch {
            return false;
          }
        }),
      )
    ).some(Boolean);
  }
  base(scope: Scope) {
    return this.paths()[scope];
  }
  target(resource: Resource): { path: string; key?: string; section?: string } {
    if (!this.capabilities.includes(resource.type))
      throw new Error(`${this.id} does not support ${resource.type}`);
    const base = this.base(resource.scope);
    const name = slug(resource.id);
    // An adopted resource keeps the file it was found in; Preflight manages it where
    // it already lives rather than moving the user's layout.
    const adopted = adoptedIn(resource, this.id);
    switch (resource.type) {
      case "skill":
        return {
          path: adopted
            ? join(base, adopted)
            : join(base, "skills", name, "SKILL.md"),
        };
      case "subagent":
        return {
          path: adopted
            ? join(base, adopted)
            : join(base, "agents", `${name}.md`),
        };
      case "command":
        return {
          path: adopted
            ? join(base, adopted)
            : join(base, "commands", `${name}.md`),
        };
      case "mcp":
        return {
          path:
            this.id === "cursor"
              ? join(base, "mcp.json")
              : resource.scope === "global"
                ? join(this.context.home, ".claude.json")
                : join(this.context.root, ".mcp.json"),
          section: "mcpServers",
          key: resource.name,
        };
      case "hook":
        return {
          path: join(base, "settings.json"),
          section: "hooks",
          key: String(resource.config.event ?? "PreToolUse"),
        };
      case "plugin":
        if (!/^[a-z0-9][a-z0-9._-]*@[a-z0-9][a-z0-9._-]*$/i.test(resource.name))
          throw new Error(
            "Invalid resource: plugin name must be name@marketplace",
          );
        return {
          path: join(base, "settings.json"),
          section: "enabledPlugins",
          key: resource.name,
        };
      case "instructions":
        if (this.id === "cursor") {
          if (resource.scope === "global")
            throw new Error(
              "Invalid resource: Cursor keeps user rules in its settings, not in a file; use project scope",
            );
          return { path: join(base, "rules", `${name}.mdc`) };
        }
        return {
          path: this.instructionsPath(resource.scope),
          section: "claude-md",
          key: resource.id,
        };
      case "statusline":
        return { path: join(base, "settings.json"), key: "statusLine" };
      default:
        throw new Error(`${this.id} does not support ${resource.type}`);
    }
  }
  async plan(desired: Resource[], previous: Resource[]) {
    const files = new Map<string, FileChange>();
    const relevant = (r: Resource) =>
      r.harnesses.includes(this.id) &&
      (r.enabled || r.type === "plugin") &&
      this.capabilities.includes(r.type);
    const wanted = desired.filter(relevant),
      old = previous.filter(relevant);
    const targets = new Set<string>();
    for (const resource of wanted) {
      if (resource.type === "mcp" && resource.config.unsupportedReason)
        throw new Error(
          `Invalid resource: ${String(resource.config.unsupportedReason)}`,
        );
      const target = this.target(resource);
      const key = target.path + "#" + (target.key ?? "");
      if (
        resource.type !== "hook" &&
        target.section !== "claude-md" &&
        targets.has(key)
      )
        throw new Error(`Target collision: ${key}`);
      targets.add(key);
    }
    const obtain = async (path: string) => {
      let file = files.get(path);
      if (!file) {
        const before = await readText(path);
        file = { path, before, after: before };
        files.set(path, file);
      }
      return file;
    };
    // A hook or status line can carry its own script; Preflight writes it next to
    // the settings that point at it, and removes it again on rollback.
    const materialize = async (resource: Resource, removing: boolean) => {
      if (!removing && !resource.content)
        throw new Error(
          `Invalid resource: ${resource.type} script has no content`,
        );
      const path = join(
        this.base(resource.scope),
        resource.type === "hook" ? "hooks" : "statusline",
        slug(resource.id) + ".sh",
      );
      const script = await obtain(path);
      script.after = removing ? null : resource.content!;
      return `bash '${path.replaceAll("'", "'\"'\"'")}'`;
    };
    for (const resource of [...old, ...wanted]) {
      const removing = !wanted.includes(resource);
      const target = this.target(resource);
      const file = await obtain(target.path);
      if (resource.type === "instructions") {
        if (!removing && !resource.content?.trim())
          throw new Error(
            `Invalid resource: instructions ${resource.id} have no content`,
          );
        if (target.section === "claude-md")
          file.after = setManagedBlock(
            file.after,
            resource.id,
            removing ? null : resource.content!,
          );
        else
          file.after = removing
            ? null
            : `---\ndescription: ${JSON.stringify(resource.description || resource.name)}\nalwaysApply: true\n---\n${resource.content!.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "")}`;
        continue;
      }
      if (!target.key) {
        if (!removing && resource.type === "skill" && !resource.content?.trim())
          throw new Error(
            `Invalid resource: inspect and materialize skill content before applying ${resource.id}`,
          );
        file.after = removing
          ? null
          : (resource.content ?? jsonText(resource.config));
        if (resource.type === "skill")
          for (const asset of z
            .array(z.object({ path: z.string(), contents: z.string() }))
            .parse(resource.config.files ?? [])) {
            if (asset.path === "SKILL.md") continue;
            if (
              !asset.path ||
              asset.path.startsWith("/") ||
              asset.path.includes("\\") ||
              asset.path
                .split("/")
                .some((part) => part === ".." || part === "." || !part) ||
              asset.path.includes(":")
            )
              throw new Error("Invalid resource asset path");
            const extra = await obtain(join(dirname(target.path), asset.path));
            extra.after = removing ? null : asset.contents;
          }
        continue;
      }
      const doc = object(JSON.parse(file.after ?? "{}"));
      const block = target.section ? object(doc[target.section] ?? {}) : doc;
      if (resource.type === "hook") {
        const current = block[target.key];
        if (current !== undefined && !Array.isArray(current))
          throw new Error("Malformed hooks");
        let entry = resource.config.entry ?? {
          matcher: String(resource.config.matcher ?? ""),
          hooks: resource.config.hooks ?? [],
        };
        if (resource.config.script === true)
          entry = {
            matcher: String(resource.config.matcher ?? ""),
            hooks: [
              {
                type: "command",
                command: await materialize(resource, removing),
              },
            ],
          };
        const entries = (current as unknown[] | undefined) ?? [];
        const same = (e: unknown) =>
          JSON.stringify(e) === JSON.stringify(entry);
        block[target.key] = removing
          ? entries.filter((e) => !same(e))
          : entries.some(same)
            ? entries
            : [...entries, entry];
        if ((block[target.key] as unknown[]).length === 0)
          delete block[target.key];
      } else if (removing) {
        delete block[target.key];
        const marketplace =
          resource.type === "plugin" ? pluginMarketplace(resource) : undefined;
        if (marketplace && doc.extraKnownMarketplaces) {
          const known = object(doc.extraKnownMarketplaces);
          const stillUsed = wanted.some(
            (r) =>
              r.type === "plugin" &&
              r.scope === resource.scope &&
              pluginMarketplace(r)?.name === marketplace.name,
          );
          if (
            !stillUsed &&
            JSON.stringify(known[marketplace.name]) ===
              JSON.stringify({ source: marketplace.source })
          )
            delete known[marketplace.name];
          if (Object.keys(known).length) doc.extraKnownMarketplaces = known;
          else delete doc.extraKnownMarketplaces;
        }
        if (resource.type === "statusline" && resource.config.script === true)
          await materialize(resource, true);
      } else {
        const value =
          resource.type === "plugin" ? resource.enabled : resource.config;
        if (
          Object.hasOwn(block, target.key) &&
          !(
            resource.config.adoptedBy === this.id &&
            JSON.stringify(block[target.key]) === JSON.stringify(value)
          )
        )
          throw new Error(`Refusing unmanaged entry: ${target.key}`);
        if (resource.type === "plugin") {
          block[target.key] = resource.enabled;
          const marketplace = pluginMarketplace(resource);
          if (marketplace) {
            const known = object(doc.extraKnownMarketplaces ?? {});
            // A person's own declaration of the same marketplace is kept.
            if (!Object.hasOwn(known, marketplace.name))
              known[marketplace.name] = { source: marketplace.source };
            doc.extraKnownMarketplaces = known;
          }
        } else if (
          resource.type === "statusline" &&
          resource.config.script === true
        ) {
          const rest = { ...resource.config };
          delete rest.script;
          block[target.key] = {
            ...rest,
            type: "command",
            command: await materialize(resource, removing),
          };
        } else block[target.key] = resource.config;
      }
      if (target.section) doc[target.section] = block;
      file.after = jsonText(doc);
    }
    // Only the blocks count in the lock digest, so editing your own text
    // around them is not drift.
    this.parts.clear();
    for (const scope of ["global", "project"] as const) {
      const path = this.instructionsPath(scope);
      if (this.id === "claude-code" && files.has(path))
        this.parts.set(
          resolve(path),
          mdPart(
            wanted
              .filter((r) => r.type === "instructions" && r.scope === scope)
              .map((r) => r.id),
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
      const base = this.base(scope);
      for (const [folder, type] of [
        ["skills", "skill"],
        ["commands", "command"],
        ...(this.id === "claude-code" ? [["agents", "subagent"]] : []),
      ] as [string, ResourceType][]) {
        let names: string[] = [];
        try {
          names = await readdir(join(base, folder));
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
        }
        for (const name of names) {
          const path = join(
            base,
            folder,
            name,
            ...(type === "skill" ? ["SKILL.md"] : []),
          );
          if (type !== "skill" && !name.endsWith(".md")) continue;
          try {
            const content = await readText(path);
            if (content === null) {
              if (type === "skill" && (await emptyDirectoryTree(dirname(path))))
                continue;
              issues.push(`Broken or missing resource: ${path}`);
              continue;
            }
            const meta = frontmatter(content);
            resources.push(
              ResourceSchema.parse({
                id: `${type}:${this.id}:${scope}:${name.replace(/[^a-z0-9._-]/gi, "-")}`,
                type,
                name:
                  typeof meta.name === "string"
                    ? meta.name
                    : name.replace(/\.md$/, ""),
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
      }
      const fake = ResourceSchema.parse({
        id: "mcp:probe",
        type: "mcp",
        name: "probe",
        source: "local",
        scope,
        harnesses: [this.id],
      });
      const mcpPath = this.target(fake).path;
      const raw = await readText(mcpPath);
      if (raw) {
        const doc = object(JSON.parse(raw));
        const servers = object(doc.mcpServers ?? {});
        // Claude Code keeps the off switch of project servers in its settings.
        const off = new Set<string>();
        if (this.id === "claude-code" && scope === "project")
          for (const file of ["settings.json", "settings.local.json"]) {
            try {
              const text = await readText(join(base, file));
              const list = text
                ? object(JSON.parse(text)).disabledMcpjsonServers
                : undefined;
              if (Array.isArray(list))
                for (const n of list) if (typeof n === "string") off.add(n);
            } catch {
              /* unreadable settings are reported by the doctor */
            }
          }
        for (const [name, config] of Object.entries(servers))
          resources.push(
            ResourceSchema.parse({
              id: `mcp:${this.id}:${scope}:${slug(name)}`,
              type: "mcp",
              name,
              source: `file://${mcpPath}`,
              scope,
              harnesses: [this.id],
              enabled: !off.has(name),
              config: object(config),
            }),
          );
      }
      if (this.id === "claude-code") {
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
          } catch (e) {
            issues.push(`${path}: ${String(e)}`);
          }
      } else if (scope === "project") {
        let rules: string[] = [];
        try {
          rules = await readdir(join(base, "rules"));
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
        }
        for (const name of rules.filter((n) => n.endsWith(".mdc"))) {
          const path = join(base, "rules", name);
          const content = await readText(path);
          if (content === null) continue;
          let meta: Record<string, unknown> = {};
          try {
            meta = frontmatter(content);
          } catch {
            /* A rule with odd front matter is still listed. */
          }
          resources.push(
            ResourceSchema.parse({
              id: `instructions:${this.id}:${scope}:${name.replace(/[^a-z0-9._-]/gi, "-")}`,
              type: "instructions",
              name: name.replace(/\.mdc$/, ""),
              description:
                typeof meta.description === "string" ? meta.description : "",
              source: `file://${path}`,
              scope,
              harnesses: [this.id],
              content,
              config: meta,
            }),
          );
        }
      }
      if (this.id === "claude-code") {
        const path = join(base, "settings.json");
        const settings = await readText(path);
        if (settings) {
          const doc = object(JSON.parse(settings));
          for (const [event, entries] of Object.entries(
            object(doc.hooks ?? {}),
          )) {
            if (!Array.isArray(entries)) throw new Error("Malformed hooks");
            entries.forEach((entry, i) =>
              resources.push(
                ResourceSchema.parse({
                  id: `hook:${scope}:${event}:${i}`,
                  type: "hook",
                  name: `${event} ${i + 1}`,
                  source: `file://${path}`,
                  scope,
                  harnesses: [this.id],
                  config: { event, entry },
                }),
              ),
            );
          }
          for (const [name, enabled] of Object.entries(
            object(doc.enabledPlugins ?? {}),
          )) {
            if (typeof enabled !== "boolean")
              throw new Error("Malformed enabledPlugins");
            resources.push(
              ResourceSchema.parse({
                id: `plugin:${this.id}:${scope}:${slug(name)}`,
                type: "plugin",
                name,
                enabled,
                scope,
                source: `file://${path}`,
                harnesses: [this.id],
              }),
            );
          }
          if (doc.statusLine)
            resources.push(
              ResourceSchema.parse({
                id: `statusline:${scope}`,
                type: "statusline",
                name: "Status line",
                source: `file://${path}`,
                scope,
                harnesses: [this.id],
                config: object(doc.statusLine),
              }),
            );
        }
      }
    }
    return { resources, issues };
  }
}
export const createAdapters = (context: Context): HarnessAdapter[] => [
  new FileAdapter("claude-code", context),
  new FileAdapter("cursor", context),
  new CodexAdapter(context),
  new OpenCodeAdapter(context),
  new CopilotAdapter(context),
];
export async function detectAll(adapters: HarnessAdapter[]) {
  return Promise.all(
    adapters.map(async (adapter) => {
      try {
        return {
          id: adapter.id,
          detected: await adapter.detect(),
          capabilities: adapter.capabilities,
          ...(await adapter.read()),
        };
      } catch (e) {
        return {
          id: adapter.id,
          detected: false,
          capabilities: adapter.capabilities,
          resources: [],
          issues: [],
          notes: [],
          error: `unsupported today: ${String(e)}`,
        };
      }
    }),
  );
}
