<div align="center">
  <img src="assets/brand/icon.svg" width="112" height="112" alt="">
  <h1>Preflight</h1>
  <p><strong>See what your AI coding setup loads, what it costs, and change it safely.</strong><br>
  Skills, MCP servers, subagents, hooks, plugins and instructions for Claude Code, Codex, Cursor, OpenCode and Copilot CLI, in one place.</p>
</div>

<p align="center"><img src="assets/readme/overview.png" alt="Preflight's Overview: the global and project setup of each agent, with resource counts and doctor findings" width="900"></p>

A **CLI**, a **terminal interface** and a **desktop app** over the same engine. Local-only: Preflight reads your configuration and transcripts on your machine and calls no model.

## How it works

- **It reads what is installed.** `preflight doctor` lists every skill, MCP server, subagent, hook, plugin and instruction file of each agent, global and per project, without changing anything.
- **It tells you what each one costs.** The context map shows what every session loads before you type. The doctor puts a figure in dollars per month on what you never use.
- **It measures real usage.** `preflight usage` reads your Claude Code and Codex transcripts: tokens, cache hit rate, cost at list price, by session, skill, project, model or day.
- **It keeps you inside a budget.** `preflight budget` shows the month so far, the projection and what is left for today. `preflight usage --what-if` reprices your history with another model mix.
- **Every change is a preview first.** Edits go through a transaction with a diff, and `preflight rollback` reverses the last one.

<p align="center">
  <img src="assets/readme/doctor.png" alt="The Doctor view: findings with their context cost" width="440">
  &nbsp;&nbsp;
  <img src="assets/readme/context-map.png" alt="The Context map: a treemap of what each session loads" width="440">
</p>

## Commands

| | |
| --- | --- |
| `preflight status` | One line per agent: installed, active profile, resource counts, doctor findings |
| `preflight doctor` | Findings, drift between declared and installed state, context cost, monthly cost of unused context. `--connect` tests the MCP servers |
| `preflight context` | What a session loads, by type, scope and agent |
| `preflight usage` | Tokens, cache hit rate and cost from local transcripts. `--by session\|skill\|project\|model\|day\|agent`, `--since 30d`, `--what-if claude-opus=claude-sonnet-5-5` |
| `preflight budget` | Month to date against your plan, projection and daily allowance. `budget set --monthly 180`, `budget report --format md --anonymize` |
| `preflight reflect` | The sessions where the agent struggled, with redacted trajectories and lesson drafts |
| `preflight prune` | Skills that no transcript ever called. Never deletes by itself |
| `preflight disable` / `enable` | Switch a skill, MCP server, plugin, hook or subagent off and on, with the token saving |
| `preflight skill manual` | Make a skill `/name` only: 0 listing tokens |
| `preflight install owner/repo` | Preview and install resources from any GitHub repository or local folder |
| `preflight source add` | Add a content source for search, the catalogue and loadouts |
| `preflight profiles`, `loadouts` | Switch between sets of resources, per project |
| `preflight share`, `apply` | Publish a configuration as a link, preview and import one |
| `preflight bench` | Compare two configurations on the same tasks |
| `preflight ui` | The terminal interface |

Commands print text at a terminal and JSON in a pipe. Anything that writes takes `--dry-run`. The full reference is in [PREFLIGHT.md](PREFLIGHT.md) and on [preflight.arhun.fr](https://preflight.arhun.fr).

## Preflight ships no content

The package contains the tool only. Skills, plugins, hooks and loadouts come from **content sources**, repositories you add once:

```bash
preflight source add github:arhunsaday/agent-kit@main   # pinned to that commit
preflight search caveman
preflight --dry-run loadouts install base
```

[agent-kit](https://github.com/arhunsaday/agent-kit) is mine. Any repository with the same layout, or with a `catalog/index.json` built by `preflight catalog build <dir>`, works as a source. So does a local folder.

## Install

```bash
brew install --cask arhunsaday/tap/preflight
```

This installs the desktop app and the `preflight` command. For the command alone:

```bash
brew install arhunsaday/tap/preflight-cli
```

Or download the DMG from [Releases](https://github.com/arhunsaday/preflight/releases/latest) and drag **Preflight** into Applications. Apple silicon and Intel, macOS 13 or later, signed and notarized. Windows and Linux installers are on the same page.

Then:

```bash
preflight doctor     # read-only: what is installed, drift, context cost
preflight ui         # terminal interface
```

## Build & run

Requires Node 22 or later.

```bash
npm ci
npm run check            # lint, typecheck, tests, build
npm run desktop:check    # desktop typecheck and build
npm run desktop:dev      # run the desktop app
```

Tests use the small content source in `tests/fixtures/catalog/`, never your real `~/.claude`. The documentation site is in `docs/` (Fumadocs on Next.js: `cd docs && npm install && npm run dev`). Releases are described in [RELEASING.md](RELEASING.md).

## License

[MIT](LICENSE)
