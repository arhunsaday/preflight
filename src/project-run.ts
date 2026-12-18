import { spawn } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { setManagedBlock } from "./agents-md.js";
import {
  COMMAND_NAMES,
  PreflightConfigSchema,
  type CommandContract,
  type CommandName,
} from "./schema.js";
import {
  applyFiles,
  jsonText,
  readText,
  type FileChange,
} from "./transaction.js";

const BLOCK = "commands";
const TAIL = 8000;

export interface RunResult {
  name: CommandName;
  command: string;
  status: "passed" | "failed";
  exitCode: number;
  durationMs: number;
  /** The end of the combined output, kept for the JUnit report. */
  output: string;
}

async function readConfig(root: string) {
  const path = join(root, "preflight.config.json");
  const text = await readText(path);
  if (text === null) throw new Error("Run preflight init first");
  return { path, text, config: PreflightConfigSchema.parse(JSON.parse(text)) };
}

export async function listCommands(root: string) {
  const { config } = await readConfig(root);
  return {
    commands: COMMAND_NAMES.flatMap((name) =>
      config.commands?.[name]
        ? [{ name, command: config.commands[name]! }]
        : [],
    ),
  };
}

const xml = (text: string) =>
  text
    .replace(/[^\t\n\r -퟿-�]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

export function junitReport(result: RunResult) {
  const seconds = (result.durationMs / 1000).toFixed(3);
  const failed = result.status === "failed";
  return `<?xml version="1.0" encoding="UTF-8"?>
<testsuite name="preflight" tests="1" failures="${failed ? 1 : 0}" time="${seconds}">
  <testcase classname="preflight" name="${xml(result.name)}" time="${seconds}">${
    failed
      ? `\n    <failure message="${xml(`${result.command} exited with ${result.exitCode}`)}">${xml(result.output)}</failure>\n  `
      : ""
  }</testcase>
</testsuite>
`;
}

/**
 * Run one declared command through the shell in the project root. Output
 * streams as it arrives: to stdout, or to stderr when stdout carries JSON.
 */
export async function runProjectCommand(
  root: string,
  name: CommandName,
  options: { json: boolean; junit?: string },
): Promise<RunResult> {
  const { config } = await readConfig(root);
  const command = config.commands?.[name];
  if (!command)
    throw new Error(`No ${name} command declared in preflight.config.json`);
  const sink = options.json ? process.stderr : process.stdout;
  const started = Date.now();
  let output = "";
  const exitCode = await new Promise<number>((done, fail) => {
    const child = spawn(command, { cwd: root, shell: true });
    const forward = (chunk: Buffer) => {
      sink.write(chunk);
      output = (output + chunk.toString()).slice(-TAIL);
    };
    child.stdout.on("data", forward);
    child.stderr.on("data", forward);
    child.on("error", fail);
    child.on("close", (code, signal) => done(code ?? (signal ? 128 : 1)));
  });
  const result: RunResult = {
    name,
    command,
    status: exitCode === 0 ? "passed" : "failed",
    exitCode,
    durationMs: Date.now() - started,
    output,
  };
  if (options.junit)
    await writeFile(resolve(root, options.junit), junitReport(result));
  return result;
}

const lockfileInstall = (has: (f: string) => boolean) =>
  has("pnpm-lock.yaml")
    ? "pnpm install --frozen-lockfile"
    : has("yarn.lock")
      ? "yarn install --frozen-lockfile"
      : has("bun.lock") || has("bun.lockb")
        ? "bun install --frozen-lockfile"
        : has("package-lock.json")
          ? "npm ci"
          : "npm install";

/** Commands inferred from package.json scripts, a Makefile or pyproject.toml. */
export async function detectCommands(root: string): Promise<CommandContract> {
  const read = (name: string) => readText(join(root, name));
  const [pkg, make, py] = await Promise.all([
    read("package.json"),
    read("Makefile"),
    read("pyproject.toml"),
  ]);
  const files = new Set<string>();
  for (const name of [
    "pnpm-lock.yaml",
    "yarn.lock",
    "bun.lock",
    "bun.lockb",
    "package-lock.json",
    "uv.lock",
    "poetry.lock",
  ])
    if ((await read(name)) !== null) files.add(name);
  const found: CommandContract = {};
  if (pkg) {
    const scripts: Record<string, unknown> = JSON.parse(pkg).scripts ?? {};
    const runner = files.has("pnpm-lock.yaml")
      ? "pnpm run"
      : files.has("yarn.lock")
        ? "yarn run"
        : files.has("bun.lock") || files.has("bun.lockb")
          ? "bun run"
          : "npm run";
    found.install = lockfileInstall((f) => files.has(f));
    for (const name of ["check", "lint", "test", "build"] as const)
      if (typeof scripts[name] === "string") found[name] = `${runner} ${name}`;
  }
  if (make) {
    const targets = new Set(
      [...make.matchAll(/^([A-Za-z][\w-]*)\s*:(?!=)/gm)].map((m) => m[1]!),
    );
    for (const name of COMMAND_NAMES)
      if (targets.has(name) && !found[name]) found[name] = `make ${name}`;
  }
  if (py) {
    const uv = files.has("uv.lock");
    const poetry = files.has("poetry.lock");
    const prefix = uv ? "uv run " : poetry ? "poetry run " : "";
    if (!found.install)
      found.install = uv
        ? "uv sync"
        : poetry
          ? "poetry install"
          : "pip install -e .";
    if (!found.test && /\[tool\.pytest/.test(py))
      found.test = `${prefix}pytest`;
    if (!found.lint && /\[tool\.ruff/.test(py))
      found.lint = `${prefix}ruff check .`;
  }
  return found;
}

/** The managed block that tells agents what to run. */
export function contractBlock(commands: CommandContract) {
  const lines = COMMAND_NAMES.flatMap((name) =>
    commands[name] ? [`- ${name}: \`${commands[name]}\``] : [],
  );
  return lines.length
    ? `Run the project's commands with \`preflight run <name>\`; they execute:\n${lines.join("\n")}`
    : null;
}

/**
 * Write the detected commands into the configuration (declared ones win) and
 * the contract block into AGENTS.md, plus CLAUDE.md when it exists.
 */
export async function detectAndWrite(root: string, dryRun: boolean) {
  const { path, text, config } = await readConfig(root);
  const detected = await detectCommands(root);
  config.commands = { ...detected, ...config.commands };
  const files: FileChange[] = [
    {
      path,
      before: text,
      after: jsonText(PreflightConfigSchema.parse(config)),
    },
  ];
  const block = contractBlock(config.commands);
  for (const name of ["AGENTS.md", "CLAUDE.md"]) {
    const target = join(root, name);
    const before = await readText(target);
    if (name === "CLAUDE.md" && before === null) continue;
    files.push({
      path: target,
      before,
      after: setManagedBlock(before, BLOCK, block),
    });
  }
  const written = await applyFiles(root, files, {
    actor: process.env.USER ?? "local",
    source: "run --detect",
    dryRun,
  });
  return { commands: config.commands, ...written };
}

const keyPattern = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/;
const keysOf = (text: string | null) =>
  new Set(
    (text ?? "").split(/\r?\n/).flatMap((line) => {
      const key = keyPattern.exec(line)?.[1];
      return key ? [key] : [];
    }),
  );

/**
 * Compare the keys a project expects (`.env.example` plus `env.keys` in the
 * configuration) with `.env` and the process environment. Only key names are
 * read out; values never reach the result.
 */
export async function envCheck(root: string) {
  const configText = await readText(join(root, "preflight.config.json"));
  const declared = configText
    ? (PreflightConfigSchema.parse(JSON.parse(configText)).env?.keys ?? [])
    : [];
  const example = await readText(join(root, ".env.example"));
  const file = await readText(join(root, ".env"));
  if (example === null && !declared.length)
    throw new Error("No .env.example and no env.keys in preflight.config.json");
  const expected = new Set([...keysOf(example), ...declared]);
  const inFile = keysOf(file);
  const missing = [...expected]
    .filter((key) => !inFile.has(key) && process.env[key] === undefined)
    .sort();
  const extra = [...inFile].filter((key) => !expected.has(key)).sort();
  return {
    expected: expected.size,
    missing,
    extra,
    ok: !missing.length,
    exitCode: missing.length ? 1 : 0,
  };
}
