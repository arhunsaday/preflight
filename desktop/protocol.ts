import type { CloudOperation } from "../src/cloud-client.js";
import type {
  PreflightConfig,
  PreflightLock,
  Resource,
} from "../src/schema.js";
import type { Finding, Usage } from "../src/analysis.js";
import type { BenchResult } from "../src/bench.js";
import type { ArenaReport } from "../src/bench-arena.js";
import type { UpdateState } from "./updates.js";
import type { DoctorExtras } from "../src/doctor.js";
import type { BudgetGauge } from "./budget-gauge.js";
import type { InstructionsReport } from "../src/instructions.js";
export interface Project {
  id: string;
  name: string;
  root: string;
  addedAt: string;
}
export interface Team {
  name: string;
  members: {
    name: string;
    email: string;
    role: "owner" | "member" | "viewer";
  }[];
}
export interface Account {
  connected: boolean;
  service: string;
  ownerId: string;
  storage: "encrypted" | "session" | "none";
  authentication: "token" | "none";
  user?: { id: string; name: string; email: string };
}
export interface DesktopState {
  projects: Project[];
  activeProjectId: string | null;
  workspace: "global" | "project";
  team: Team;
  preferences: Preferences;
  account: Account;
}
export const searchSources = [
  "all",
  "mcp-registry",
  "claude-marketplaces",
  "github-search",
  "gemini-extensions",
  "skills.sh",
] as const;
export const usageWindows = [7, 30, 90] as const;
export interface Preferences {
  /** Read local Claude Code and Codex transcripts for usage. Nothing is uploaded. */
  readTranscripts: boolean;
  /** Days of history the Usage view measures. */
  usageDays: (typeof usageWindows)[number];
  /** Show the month's spend against the plan in the macOS menu bar. */
  menuBarGauge: boolean;
  /** Notify at 80% and 100% of the plan. */
  budgetAlerts: boolean;
  /** Check for updates in the background. */
  autoUpdate: boolean;
  /** Where Discover searches first. */
  searchSource: (typeof searchSources)[number];
}
/** A content source the catalogue and loadouts come from. */
export interface SourceSummary {
  name: string;
  kind: "github" | "local";
  repo?: string;
  ref?: string;
  commit?: string;
  path?: string;
  resources: number;
  loadouts: number;
}
export interface LoadoutCatalog {
  details: Record<
    string,
    { description?: string; extends?: string; source?: string }
  >;
  presets: Record<string, string[]>;
}
/** What `preflight recommend` returns: the detected stacks and the resources to add. */
export interface Recommendation {
  stacks: { id: string; label: string; evidence: string }[];
  recommended: {
    id: string;
    type: string;
    name: string;
    why: string;
    manual: boolean;
  }[];
}
export interface Snapshot {
  root: string;
  home: string;
  /** Checked-out git branch of the project, when there is one. */
  branch: string | null;
  /** Whether Preflight can write to the workspace folder. */
  writable: boolean;
  /** Claude Code's permissions.defaultMode, as its settings files set it. */
  permissionMode: string | null;
  initialized: boolean;
  config: PreflightConfig | null;
  lock: PreflightLock | null;
  resources: Resource[];
  inherited: Resource[];
  detected: Resource[];
  /** Detected resources Preflight switched off by moving them to its store. */
  disabled?: Resource[];
  catalogue: Resource[];
  findings: Finding[];
  /** Doctor checks that did not run, and the facts behind the findings. */
  doctor: Pick<DoctorExtras, "skipped" | "facts"> | null;
  /** Instruction files (CLAUDE.md, AGENTS.md) with their lint findings. */
  instructions: InstructionsReport | null;
  usage: Usage | null;
  /** True when the person turned transcript reading off. */
  transcriptsOff?: boolean;
  /** Doctor findings from transcripts and usage are still being read. */
  insightsPending?: boolean;
  recommendation: Recommendation | null;
  loadouts: string[];
  loadoutCatalog: LoadoutCatalog;
  sources: SourceSummary[];
  benches: BenchResult[];
  /** Saved arena reports (.preflight/arena). */
  arenas: ArenaReport[];
  errors: string[];
}
export interface Prepared {
  kind: "result" | "preview";
  value: unknown;
  args: string[];
  receipt?: string;
  note?: string;
}
/** Commands the native application menu sends to the renderer. */
export const desktopViews = [
  "overview",
  "skills",
  "mcp",
  "resources",
  "catalogue",
  "doctor",
  "instructions",
  "context",
  "console",
  "settings",
] as const;
export type DesktopCommand =
  | "palette"
  | "refresh"
  | "open-project"
  | "global"
  | "shortcuts"
  | `navigate:${(typeof desktopViews)[number]}`;
export interface DesktopApi {
  state(): Promise<DesktopState>;
  chooseProject(): Promise<DesktopState>;
  selectGlobal(): Promise<DesktopState>;
  selectProject(id: string): Promise<DesktopState>;
  forgetProject(id: string): Promise<DesktopState>;
  snapshot(part: "quick" | "full"): Promise<Snapshot>;
  prepare(args: string[]): Promise<Prepared>;
  confirm(receipt: string): Promise<unknown>;
  team(value: Team): Promise<DesktopState>;
  preferences(value: Partial<Preferences>): Promise<DesktopState>;
  /** Whether the app opens at login; sets it first when `open` is given. */
  loginItem(open?: boolean): Promise<boolean>;
  beginSignIn(service: string): Promise<{
    id: string;
    verificationUri: string;
    interval: number;
    expiresAt: number;
  }>;
  pollSignIn(
    id: string,
  ): Promise<{ status: "pending" | "connected"; interval?: number }>;
  cancelSignIn(id: string): Promise<void>;
  copyText(text: string): Promise<void>;
  cloud(input: CloudOperation): Promise<unknown>;
  connect(value: { service: string; token: string }): Promise<DesktopState>;
  disconnect(): Promise<DesktopState>;
  openExternal(url: string): Promise<void>;
  chooseFile(): Promise<string | null>;
  exportFile(): Promise<string | null>;
  onCommand(listener: (command: DesktopCommand) => void): () => void;
  updateState(): Promise<UpdateState>;
  checkForUpdates(): Promise<void>;
  installUpdate(): Promise<void>;
  dismissUpdate(): Promise<void>;
  onUpdate(listener: (state: UpdateState) => void): () => void;
  /** The month's spend against the plan; null without a plan. */
  budget(): Promise<BudgetGauge | null>;
  onBudget(listener: (gauge: BudgetGauge | null) => void): () => void;
}
declare global {
  interface Window {
    preflight: DesktopApi;
  }
}
