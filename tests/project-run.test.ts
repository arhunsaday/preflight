import { mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { execute } from "../src/commands.js";

const project = async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "preflight-run-")));
  const context = { root, home: join(root, "home") };
  await execute(["init"], context);
  return { root, context };
};

it("detects commands, runs them and reports the failing exit code in JUnit", async () => {
  const { root, context } = await project();
  await writeFile(
    join(root, "package.json"),
    JSON.stringify({ scripts: { test: "exit 3", lint: "echo ok" } }),
  );
  await execute(["run", "--detect"], context);
  expect(await readFile(join(root, "AGENTS.md"), "utf8")).toContain(
    "- test: `npm run test`",
  );
  await writeFile(
    join(root, "preflight.config.json"),
    (await readFile(join(root, "preflight.config.json"), "utf8")).replace(
      "npm run test",
      "exit 3",
    ),
  );
  const run = (await execute(["run", "test", "--junit", "r.xml"], context)) as {
    status: string;
    exitCode: number;
  };
  expect(run).toMatchObject({ status: "failed", exitCode: 3 });
  expect(await readFile(join(root, "r.xml"), "utf8")).toContain("<failure");
});

it("env check names missing and extra keys without their values", async () => {
  const { root, context } = await project();
  await writeFile(join(root, ".env.example"), "PF_TEST_A=\nPF_TEST_B=\n");
  await writeFile(join(root, ".env"), "PF_TEST_A=hunter2\nPF_TEST_C=x\n");
  const result = await execute(["env", "check"], context);
  expect(result).toMatchObject({
    missing: ["PF_TEST_B"],
    extra: ["PF_TEST_C"],
    exitCode: 1,
  });
  expect(JSON.stringify(result)).not.toContain("hunter2");
});
