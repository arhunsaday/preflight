import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { setSkillMode } from "./toggle.js";
import type { Resource } from "./schema.js";
import { readText } from "./transaction.js";

/**
 * Recommend resources for the stack a project uses. The stack is read from
 * dependency and marker files; the resources are matched by tag or name in the
 * content sources, plus a few built-in MCP servers. Recommended skills are
 * manual (`disable-model-invocation: true`): they cost no listing tokens.
 * The detection idea follows agent-compass `engine/detect.mjs` (MIT).
 */

const DOCS = ["context7"];
const WEB = ["context7", "playwright"];
const MCP: Record<string, { description: string; config: Resource["config"] }> =
  {
    context7: {
      description: "Current library documentation for the dependencies in use",
      config: { command: "npx", args: ["-y", "@upstash/context7-mcp"] },
    },
    playwright: {
      description: "Drive a browser to check a web app",
      config: { command: "npx", args: ["-y", "@playwright/mcp@latest"] },
    },
    terraform: {
      description: "Terraform registry and workspace tools",
      config: {
        command: "docker",
        args: ["run", "-i", "--rm", "hashicorp/terraform-mcp-server"],
      },
    },
  };

/** `keys` match dependency names or marker file names; `match` match catalogue tags and name words. */
const STACKS: {
  id: string;
  label: string;
  keys: string[];
  match: string[];
  mcp: string[];
}[] = [
  {
    id: "react",
    label: "React",
    keys: ["react", "react-dom"],
    match: ["react"],
    mcp: WEB,
  },
  {
    id: "next",
    label: "Next.js",
    keys: ["next"],
    match: ["next", "nextjs"],
    mcp: WEB,
  },
  { id: "vue", label: "Vue", keys: ["vue"], match: ["vue"], mcp: WEB },
  {
    id: "angular",
    label: "Angular",
    keys: ["@angular/core"],
    match: ["angular"],
    mcp: WEB,
  },
  {
    id: "svelte",
    label: "Svelte",
    keys: ["svelte"],
    match: ["svelte"],
    mcp: WEB,
  },
  {
    id: "nest",
    label: "NestJS",
    keys: ["@nestjs/core"],
    match: ["nest", "nestjs"],
    mcp: DOCS,
  },
  {
    id: "express",
    label: "Express",
    keys: ["express"],
    match: ["express"],
    mcp: DOCS,
  },
  {
    id: "expo",
    label: "React Native",
    keys: ["expo", "react-native"],
    match: ["expo", "react-native"],
    mcp: DOCS,
  },
  {
    id: "typescript",
    label: "TypeScript",
    keys: ["typescript", "tsconfig.json"],
    match: ["typescript", "ts"],
    mcp: DOCS,
  },
  {
    id: "database",
    label: "Database",
    keys: ["prisma", "@prisma/client", "drizzle-orm", "pg", "typeorm"],
    match: ["database", "sql", "postgres"],
    mcp: [],
  },
  {
    id: "python",
    label: "Python",
    keys: ["pyproject.toml", "requirements.txt", "Pipfile"],
    match: ["python"],
    mcp: DOCS,
  },
  {
    id: "fastapi",
    label: "FastAPI",
    keys: ["fastapi"],
    match: ["fastapi"],
    mcp: DOCS,
  },
  {
    id: "django",
    label: "Django",
    keys: ["django"],
    match: ["django"],
    mcp: DOCS,
  },
  { id: "flask", label: "Flask", keys: ["flask"], match: ["flask"], mcp: DOCS },
  {
    id: "go",
    label: "Go",
    keys: ["go.mod"],
    match: ["go", "golang"],
    mcp: DOCS,
  },
  {
    id: "rust",
    label: "Rust",
    keys: ["Cargo.toml"],
    match: ["rust"],
    mcp: DOCS,
  },
  {
    id: "swift",
    label: "Swift",
    keys: ["Package.swift", "Podfile"],
    match: ["swift", "ios"],
    mcp: DOCS,
  },
  {
    id: "java",
    label: "Java",
    keys: ["pom.xml", "build.gradle", "build.gradle.kts"],
    match: ["java", "kotlin"],
    mcp: DOCS,
  },
  {
    id: "ruby",
    label: "Ruby",
    keys: ["Gemfile"],
    match: ["ruby", "rails"],
    mcp: DOCS,
  },
  {
    id: "php",
    label: "PHP",
    keys: ["composer.json"],
    match: ["php", "laravel"],
    mcp: DOCS,
  },
  {
    id: "docker",
    label: "Docker",
    keys: [
      "Dockerfile",
      "compose.yaml",
      "docker-compose.yml",
      "docker-compose.yaml",
    ],
    match: ["docker"],
    mcp: [],
  },
  {
    id: "terraform",
    label: "Terraform",
    keys: ["main.tf", "terraform"],
    match: ["terraform", "infrastructure"],
    mcp: ["terraform"],
  },
  {
    id: "kubernetes",
    label: "Kubernetes",
    keys: ["Chart.yaml", "kustomization.yaml"],
    match: ["kubernetes", "helm", "k8s"],
    mcp: [],
  },
];

const IGNORED = new Set([
  "node_modules",
  "dist",
  "build",
  "coverage",
  "target",
  "vendor",
]);

/** Dependency names, file names and Python requirement words, two folders deep. */
async function collect(root: string, depth = 2, found = new Set<string>()) {
  const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (depth > 0 && !IGNORED.has(entry.name) && !entry.name.startsWith("."))
        await collect(join(root, entry.name), depth - 1, found);
      continue;
    }
    found.add(entry.name);
    if (entry.name.endsWith(".tf")) found.add("terraform");
    if (entry.name === "package.json") {
      try {
        const pkg = JSON.parse((await readText(join(root, entry.name)))!);
        for (const name of Object.keys({
          ...pkg.dependencies,
          ...pkg.devDependencies,
        }))
          found.add(name);
      } catch {
        // An unreadable package.json is not a signal.
      }
    }
    if (entry.name === "pyproject.toml" || entry.name === "requirements.txt") {
      const text = (
        (await readText(join(root, entry.name))) ?? ""
      ).toLowerCase();
      for (const word of text.match(/[a-z][a-z0-9_-]+/g) ?? []) found.add(word);
    }
  }
  return found;
}

export async function detectStacks(root: string) {
  const found = await collect(root);
  return STACKS.flatMap((stack) => {
    const evidence = stack.keys.find((k) => found.has(k));
    return evidence ? [{ ...stack, evidence }] : [];
  });
}

const words = (r: Resource) => [
  ...r.tags.map((t) => t.toLowerCase()),
  ...r.name.toLowerCase().split(/[^a-z0-9]+/),
];

export async function recommend(
  root: string,
  catalogue: Resource[],
  installed: Resource[],
) {
  const stacks = await detectStacks(root);
  const have = new Set(
    installed.map((r) => `${r.type}:${r.name.toLowerCase()}`),
  );
  const picked = new Map<string, { resource: Resource; why: string }>();
  const pick = (resource: Resource, stack: (typeof stacks)[number]) => {
    const key = `${resource.type}:${resource.name.toLowerCase()}`;
    if (!have.has(key) && !picked.has(key))
      picked.set(key, { resource, why: `${stack.label} (${stack.evidence})` });
  };
  for (const stack of stacks) {
    for (const name of stack.mcp)
      pick(
        {
          id: `mcp:${name}`,
          type: "mcp",
          name,
          description: MCP[name]!.description,
          source: "built-in:preflight-recommend",
          scope: "project",
          harnesses: ["claude-code", "cursor"],
          enabled: true,
          config: MCP[name]!.config,
          tags: [],
        },
        stack,
      );
    for (const resource of catalogue) {
      if (resource.type !== "skill" && resource.type !== "mcp") continue;
      if (resource.tags.includes("parked")) continue;
      if (!words(resource).some((w) => stack.match.includes(w))) continue;
      pick(
        resource.type === "skill" && resource.content
          ? {
              ...resource,
              content: setSkillMode(resource.content, true),
              config: { ...resource.config, "disable-model-invocation": true },
            }
          : resource,
        stack,
      );
    }
  }
  const items = [...picked.values()];
  return {
    stacks: stacks.map((s) => ({
      id: s.id,
      label: s.label,
      evidence: s.evidence,
    })),
    recommended: items.map(({ resource, why }) => ({
      id: resource.id,
      type: resource.type,
      name: resource.name,
      why,
      manual: resource.type === "skill",
    })),
    resources: items.map((i) => i.resource),
  };
}
