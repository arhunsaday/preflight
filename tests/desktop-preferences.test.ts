import { mkdir, mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { DesktopController } from "../desktop/main/controller.js";

async function setup() {
  const root = await mkdtemp(join(await realpath(tmpdir()), "preflight-prefs-"));
  const home = join(root, "home");
  const project = join(root, "repo");
  await mkdir(join(project, ".git"), { recursive: true });
  await mkdir(home, { recursive: true });
  const path = join(root, "state.json");
  const calls: string[][] = [];
  const controller = () =>
    new DesktopController(path, home, async (args) => {
      calls.push(args);
      return {};
    });
  return { path, project, calls, controller };
}

it("fills new preferences with defaults in an older settings file", async () => {
  const { path, controller } = await setup();
  const first = controller();
  await first.load();
  await first.setPreferences({ readTranscripts: false });
  const saved = JSON.parse(await readFile(path, "utf8"));
  saved.preferences = { readTranscripts: false };
  await writeFile(path, JSON.stringify(saved));

  const restarted = controller();
  await restarted.load();
  expect(restarted.preferences()).toEqual({
    readTranscripts: false,
    usageDays: 30,
    menuBarGauge: true,
    budgetAlerts: true,
    autoUpdate: true,
    searchSource: "all",
  });
});

it("keeps preferences across a restart and refuses unknown values", async () => {
  const { controller } = await setup();
  const first = controller();
  await first.load();
  await first.setPreferences({
    usageDays: 90,
    menuBarGauge: false,
    searchSource: "mcp-registry",
  });
  await expect(first.setPreferences({ usageDays: 12 })).rejects.toThrow();
  await expect(first.setPreferences({ fontSize: 14 })).rejects.toThrow();

  const restarted = controller();
  await restarted.load();
  expect(restarted.preferences()).toMatchObject({
    usageDays: 90,
    menuBarGauge: false,
    searchSource: "mcp-registry",
    budgetAlerts: true,
  });
});

it("measures usage over the chosen window", async () => {
  const { project, calls, controller } = await setup();
  const c = controller();
  await c.load();
  await c.addProject(project);
  await c.setPreferences({ usageDays: 7 });
  await c.snapshot("full");
  const args = calls.at(-1)!;
  expect(args[0]).toBe("@snapshot");
  expect(args[args.indexOf("--usage-days") + 1]).toBe("7");
});
