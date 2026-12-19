# Changelog

All notable changes to Preflight are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/). The CLI (`@arhunsaday/preflight`)
and the desktop application share one version.

## [Unreleased]

## [0.3.1] - 2026-12-19

### Added

- Desktop: a Settings view (sidebar, or ⌘,) for the theme, opening at login, automatic update checks, transcript reading, the usage window (7, 30 or 90 days), the budget plan, the menu bar gauge, budget notifications and the default Discover source.

## [0.3.0] - 2026-12-19

### Added

- `preflight mcp move-to-project <name> --project <folder>`: moves a user-scope MCP server into the project's `.mcp.json`, as a reversible transaction. The `mcp-global-single-project` finding names this command.
- `preflight mcp disable <name> --project <folder>`: adds the server to the project's `disabledMcpServers` in `~/.claude.json`, reversibly.
- Doctor: `mcp-command-missing` reports an enabled MCP server whose command is not on `PATH` and not a file, with the disable command as its fix.
- Doctor: `doctor --connect` measures the tool definitions of an unused MCP server it connects to and adds tokens and `usdPerMonth` to its `unused-context` finding.
- Desktop: findings with a fix command show a **Review fix** button that opens it in the review dialog.
- `preflight apply --profile frugal`: Sonnet as the default model, cheaper models for subagents that pin none, unused MCP servers off, with the projected monthly saving priced from your own usage. One reversible transaction; `--dry-run` previews it.
- Benchmarks fill tokens, cost and model from the transcripts in each task's isolated home, and report successes per dollar and cost per success in `bench run`, `bench compare` and the arena.
- `reflect` prices sessions: the 10 costliest sessions with their likely reason (context size at the 90th percentile, no `/clear` or `/compact`, subagent share of cost, idle gaps that broke the prompt cache), the share of spend they took, and lesson drafts with thresholds taken from your own sessions. Shown in the text output and in the desktop Reflect view.
- Desktop: budget gauge. This month's spend against the plan shows in the status bar and, on macOS, in the menu bar, with a notification at 80% and at 100% of the plan once for each period.

### Changed

- Usage, the doctor and reflect cache a slim copy of each Claude Code transcript under `~/.preflight/cache/transcripts`, read again only when the file changes: `usage --since 30d` went from 26 s to 2 s and the doctor from 52 s to 9 s on 8 GB of transcripts.
- Desktop: the workspace opens from a quick snapshot; doctor findings that need transcripts and usage arrive in the background, and reads such as search no longer wait for another operation.
- Desktop: Discover searches every online source by default, as you type. skills.sh joins "All sources" only when `VERCEL_OIDC_TOKEN` is set.
- Desktop: the sync state sits left of the top-bar search at a fixed width, the sidebar search button is gone, and people and projects get generated avatars (OriginKit Avatars, MIT).

### Fixed

- The icon library is a build-time dependency of the desktop app again: installing the CLI no longer downloads it.

## [0.2.1] - 2026-12-19

### Changed

- Desktop: duotone icons (Solar, Bold Duotone) replace the line icons in the navigation, the resource types and the views.
- Desktop: a simpler interface. The sentences under titles, cards and stats are gone, zero counts are hidden in the sidebar, the top bar drops the configuration path, the status bar keeps the project, the profile and the doctor summary, numbers use the interface font, corners are rounder, and doctor findings show paths from `~`.

### Added

- Desktop: a Search button with the ⌘K hint in the top bar opens the command palette.

- Doctor: `mcp-duplicate` reports an MCP server defined at user scope and again at local scope for a folder.

## [0.2.0] - 2026-12-19

### Fixed

- Claude Fable 5.2 and Mythos 5.2 were priced as Fable 5 ($10/$50, cache reads at $1). They now have their own rows ($8/$40, cache reads at $0.20), and a price row no longer matches a dated id of an older model.

### Changed

- The hosted API answers on `https://preflight-api.arhunsad.workers.dev`, the default for `preflight auth login` and the desktop.
- One visual identity in navy blue: the desktop app, the website, the docs, the logo, the app icons, the favicons, the social card and the terminal interface drop the petrol and cyan accents. Status colours (red, amber, green) keep their meaning.
- The desktop app and the website draw their controls with shadcn/ui components (Button, Badge, Card, Dialog, Dropdown menu, Alert, Empty, Tabs, Toggle group, Input, Native select, Textarea, Table) on one shared set of theme tokens, light and dark. The desktop app now builds with Tailwind CSS; its layout styles stay in `styles.css`.

### Added

- `preflight budget`: declare a plan with `budget set --monthly 180 --plan Gold --reset-day 1`, then see the period so far, the projection, what is left and the allowance for today, for every agent on the machine. `budget report --format md|csv --anonymize` exports usage against the cap for the last periods.
- `preflight usage --what-if <from>=<to>` reprices each message of the window with another model, for example `--what-if claude-opus=claude-sonnet-5-5`; `--keep-project <root>` leaves a repository untouched.
- Doctor findings carry an estimated cost per month (`usdPerMonth`) when the tokens and the usage are known, and the text output totals what is recoverable. New findings: `default-model-expensive` (an Opus-class default model, with the saving on Sonnet 5.5) and `agent-model-expensive` (subagents pinned to an Opus-class model). `claude-md-long` also fires above `instructionsMaxTokens` (default 5000).
- `preflight ui` opens a keyboard dashboard: a tab for each detected harness, a list of sections (Overview, Skills, MCP, Subagents, Hooks, Plugins, Instructions, Profiles, Doctor, Usage) and a detail pane. `p` switches profile with a preview, `d` runs the doctor, `/` filters. `m` or `--classic` opens the resource manager.
- `preflight status`: one line per harness (Claude Code, Codex, Cursor) with install state, active profile, resource counts and doctor findings, for global and project scope.
- Global option `-o, --output <json|text|auto>`: `auto` prints text at a terminal and JSON in a pipe; `--json` and `--text` stay as aliases. Piped output is unchanged.
- Manual skills and one-click switches: `preflight skill manual|auto <name...>` sets or clears `disable-model-invocation` (a manual skill costs 0 listing tokens and runs as `/name`); `preflight disable|enable <resource...>` switches skills, MCP servers, plugins, hooks and subagents off and on, with a preview and the token cost. The doctor reports `skill-manual-candidate`. In Resources (Detected) and the Context map, each row has an On / Manual / Off switch.
- `preflight` command line: `detect`, `doctor`, `init`, `list`, `search`, `add`, `remove`, `install`, `share`, `import`, `loadout`, `bench` and more. Commands print JSON by default; previews are required before anything is written.
- Adapters for Claude Code, Codex and Cursor covering skills, MCP servers, subagents, hooks, plugins and instruction files, with `preflight.config.json` / lock file ownership and recovery.
- Doctor: findings, drift between declared and installed state, observed usage, and the context cost of each resource. Context map showing what every harness loads into a session.
- Loadouts and profiles, Git retrofit of existing setups, discovery from content sources (Preflight ships no skills, plugins or loadouts of its own) and shared global configuration.
- Terminal interface (`preflight ui`) built with Ink.
- Desktop application (Electron) over the same engine: skills, MCP servers, resources, projects, profiles, loadouts, doctor, context map, command console, benchmarks, sharing, teams and account sign-in. Edits, installs and benchmark runs always show a preview first.
- Sharing through a Cloudflare Worker backend: publish, import and revoke scoped configurations; browser sign-in with a device code; tokens kept in the OS keychain or session-only.
- Local configuration benchmarks.
- Benchmark result checklist: after `bench run` and `bench compare`, Preflight checks repetitions, spread between runs, limits reached, whether the success check passed and whether both sides used the same model, effort and budget. A compare with a failing check says not to publish the result. The checks follow the pstack `benchmark-checklist` skill.
- `preflight bench arena`: run one task set with two loadouts or profiles in disposable copies, alternate the order, and get one report with success rate, tokens, cost, duration and the checklist. A winner appears only when no check fails. In the desktop, **Benchmarks** has an Arena form and a result view.
- `preflight reflect` ranks the recent sessions where the agent struggled (failed or blocked tool calls, repeated commands, Stop hook loops, hook errors, long searches before the first edit, costly sessions). It writes a redacted trajectory for each top session and proposes lesson drafts. `preflight reflect lesson add`, `verdict` and `dismiss` keep lessons in `.preflight/lessons`; `--apply` writes a rule into a managed block after a preview. In the desktop, **Usage > Reflect** shows the ranked sessions, their trajectories and the lesson drafts with Accept and Dismiss.
- Content sources: `preflight source add github:owner/repo@ref` or a local folder, then `source list`, `show`, `update` and `remove`. Search, `catalog-add` and loadouts read the sources. In the desktop, **Discover > Sources** adds and removes a source. `preflight catalog build` writes a source's `catalog/index.json`.
- Instruction resources write a managed block in `CLAUDE.md` and `AGENTS.md`, and a Cursor rule file. Plugins from a source add their marketplace before they install.
- Installers for macOS (dmg, zip; arm64 and x64), Windows (NSIS) and Linux (AppImage, deb), built and published by the release workflow, with SHA-256 checksums.
- Automatic updates in the desktop application for signed macOS builds, Windows and Linux AppImage, with a non-intrusive banner and a Help menu item (Check for Updates).
- Homebrew formula and cask templates under `packaging/homebrew`.
- One-tag releases: `npm run release -- <patch|minor|major|X.Y.Z> --apply` and `.github/workflows/release.yml` (npm provenance through trusted publishing, GitHub Release, notarized macOS builds when the signing secrets are set).
- Install from any repository: `preflight install owner/repo` scans a GitHub repository or a local folder with no `catalog/index.json`, previews what goes to each agent (and why an agent cannot take a resource), and writes with `--select` or `--all` and `--apply`. Each resource records its repository, commit and path. In the desktop, **Discover > From GitHub** does the same.

[Unreleased]: https://github.com/arhunsaday/preflight/compare/v0.3.1...HEAD
[0.3.1]: https://github.com/arhunsaday/preflight/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/arhunsaday/preflight/compare/v0.2.1...v0.3.0
[0.2.1]: https://github.com/arhunsaday/preflight/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/arhunsaday/preflight/releases/tag/v0.2.0
