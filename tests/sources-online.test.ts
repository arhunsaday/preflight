import { it, expect, vi, afterEach } from "vitest";
import { mkdir, mkdtemp, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  claudeMarketplaces,
  geminiExtensions,
  searchSources,
} from "../src/catalog.js";
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it("reads plugins from locally added Claude marketplaces", async () => {
  const home = await realpath(await mkdtemp(join(tmpdir(), "preflight-mk-")));
  const location = join(home, ".claude", "plugins", "marketplaces", "demo");
  await mkdir(join(location, ".claude-plugin"), { recursive: true });
  await writeFile(
    join(location, ".claude-plugin", "marketplace.json"),
    JSON.stringify({
      name: "demo",
      plugins: [
        { name: "pony", description: "Lazy solutions", tags: ["lazy"] },
      ],
    }),
  );
  await writeFile(
    join(home, ".claude", "plugins", "known_marketplaces.json"),
    JSON.stringify({
      demo: {
        source: { source: "github", repo: "o/demo" },
        installLocation: location,
      },
    }),
  );
  const { resources, errors } = await searchSources("lazy", [
    claudeMarketplaces(home),
  ]);
  expect(errors).toEqual([]);
  expect(resources).toMatchObject([
    {
      id: "plugin:pony.demo",
      name: "pony@demo",
      source: "https://github.com/o/demo",
      config: { marketplace: { name: "demo" } },
    },
  ]);
});

it("reads the Gemini extensions gallery and reports a failing source apart", async () => {
  vi.stubEnv("HOME", await mkdtemp(join(tmpdir(), "preflight-cache-")));
  vi.spyOn(globalThis, "fetch").mockResolvedValue(
    new Response(
      JSON.stringify([
        {
          id: "@obra/superpowers",
          url: "https://github.com/obra/superpowers",
          extensionName: "superpowers",
          extensionDescription: "Core skills library",
          hasSkills: true,
        },
        { id: "@x/other", url: "https://github.com/x/other" },
      ]),
    ),
  );
  const { resources, errors } = await searchSources("skills", [
    geminiExtensions,
    { id: "broken", search: () => Promise.reject(new Error("down")) },
  ]);
  expect(resources.map((r) => r.id)).toEqual([
    "plugin:gemini/obra/superpowers",
  ]);
  expect(errors).toEqual(["broken: Error: down"]);
});
