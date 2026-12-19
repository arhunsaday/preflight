import { stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { Context } from "./adapters.js";
import { jsonOut, record } from "./toggle.js";
import { applyFiles, readText, type FileChange } from "./transaction.js";

/**
 * One-click fixes for MCP findings. Both are previewed and journaled like
 * other writes, so `preflight rollback` undoes them.
 */

async function projectFolder(path: string) {
  const root = resolve(path);
  if (!(await stat(root).catch(() => null))?.isDirectory())
    throw new Error(`Project folder not found: ${root}`);
  return root;
}

async function edit(
  path: string,
  change: (doc: Record<string, unknown>) => void,
): Promise<FileChange> {
  const before = await readText(path);
  const doc = before ? record(JSON.parse(before)) : {};
  change(doc);
  return { path, before, after: jsonOut(doc, before ?? "") };
}

const commit = (
  context: Context,
  source: string,
  files: FileChange[],
  dryRun: boolean,
) =>
  applyFiles(context.root, files, {
    actor: process.env.USER ?? "local",
    source,
    dryRun,
  });

/**
 * Move a server from user scope (`~/.claude.json` mcpServers) into the
 * project's `.mcp.json`, which is created when absent. Other servers stay.
 */
export async function moveMcpToProject(
  context: Context,
  name: string,
  project: string,
  dryRun: boolean,
) {
  const root = await projectFolder(project);
  const user = join(context.home, ".claude.json");
  const target = join(root, ".mcp.json");
  let definition: unknown;
  const userFile = await edit(user, (doc) => {
    const servers = record(doc.mcpServers);
    if (!Object.hasOwn(servers, name))
      throw new Error(`${name} is not a user-scope MCP server in ${user}`);
    definition = servers[name];
    delete servers[name];
    doc.mcpServers = servers;
  });
  const projectFile = await edit(target, (doc) => {
    const servers = record(doc.mcpServers);
    if (Object.hasOwn(servers, name))
      throw new Error(`${name} already exists in ${target}`);
    doc.mcpServers = { ...servers, [name]: definition };
  });
  const result = await commit(
    context,
    "mcp move-to-project",
    [projectFile, userFile],
    dryRun,
  );
  return {
    action: "move-to-project",
    server: name,
    project: root,
    dryRun,
    files: result.files,
    next: dryRun
      ? `Run again with --apply to move ${name} into ${target}.`
      : undefined,
  };
}

/** Add a server to `disabledMcpServers` of the project's entry in `~/.claude.json`. */
export async function disableMcpForProject(
  context: Context,
  name: string,
  project: string,
  dryRun: boolean,
) {
  const root = await projectFolder(project);
  const user = join(context.home, ".claude.json");
  const projectMcp = await readText(join(root, ".mcp.json"));
  const file = await edit(user, (doc) => {
    const projects = record(doc.projects);
    const entry = record(projects[root]);
    const known =
      Object.hasOwn(record(doc.mcpServers), name) ||
      Object.hasOwn(record(entry.mcpServers), name) ||
      (projectMcp !== null &&
        Object.hasOwn(
          record(record(JSON.parse(projectMcp)).mcpServers),
          name,
        ));
    if (!known)
      throw new Error(`${name} is not an MCP server of ${root} or of the user`);
    const disabled = Array.isArray(entry.disabledMcpServers)
      ? (entry.disabledMcpServers as unknown[])
      : [];
    if (disabled.includes(name))
      throw new Error(`${name} is already disabled for ${root}`);
    projects[root] = { ...entry, disabledMcpServers: [...disabled, name] };
    doc.projects = projects;
  });
  const result = await commit(context, "mcp disable", [file], dryRun);
  return {
    action: "disable",
    server: name,
    project: root,
    dryRun,
    files: result.files,
    next: dryRun
      ? `Run again with --apply to disable ${name} for ${root}.`
      : undefined,
  };
}
