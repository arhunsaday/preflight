import {
  AsteriskIcon,
  BenzeneRingIcon,
  BoltIcon,
  BotIcon,
  BracesIcon,
  CommandIcon,
  CursorIcon,
  DocumentTextIcon,
  LayersIcon,
  PlaneIcon,
  PlugIcon,
  PuzzleIcon,
  SpeedometerMiddleIcon,
  TextSquareIcon,
  ToolboxIcon,
} from "@solar-icons/react/bold-duotone";
import type { Icon } from "@solar-icons/react/lib/types";
import type { ResourceType, HarnessId } from "../../../src/schema";

/**
 * One Solar Bold Duotone glyph per resource type. The primary layer inherits
 * the text colour and the secondary layer is the same hue at reduced opacity
 * (`.solar` in styles.css); a type is told apart by its glyph and its word,
 * never by a hue. `tone` is kept for views that tag elements with it
 * (data-tone); the stylesheet no longer gives tones a colour.
 */
export const resourceAppearance = {
  skill: { icon: LayersIcon, tone: "skill" },
  mcp: { icon: PlugIcon, tone: "mcp" },
  subagent: { icon: BotIcon, tone: "subagent" },
  hook: { icon: BoltIcon, tone: "hook" },
  prompt: { icon: TextSquareIcon, tone: "prompt" },
  command: { icon: CommandIcon, tone: "command" },
  tool: { icon: ToolboxIcon, tone: "tool" },
  plugin: { icon: PuzzleIcon, tone: "plugin" },
  statusline: { icon: SpeedometerMiddleIcon, tone: "statusline" },
  instructions: { icon: DocumentTextIcon, tone: "instructions" },
} satisfies Record<ResourceType, { icon: Icon; tone: string }>;

export function ResourceIcon({
  type,
  size = 16,
}: {
  type: ResourceType;
  size?: number;
}) {
  const Icon = resourceAppearance[type].icon;
  return <Icon size={size} className="semantic-icon" aria-hidden="true" />;
}
/** A navigation glyph: the item's own icon at the rail's size. */
export function NavigationIcon({
  fallback: Icon,
}: {
  id: string;
  fallback: Icon;
}) {
  return (
    <Icon
      size={18}
      className="semantic-icon nav-semantic-icon"
      aria-hidden="true"
    />
  );
}
export function ResourceBadge({ type }: { type: ResourceType }) {
  return (
    <span className="badge semantic-badge">
      <ResourceIcon type={type} size={12} />
      {type}
    </span>
  );
}
export function HarnessBadge({
  harness,
  compact = false,
}: {
  harness: HarnessId;
  compact?: boolean;
}) {
  const meta = {
    "claude-code": {
      Icon: AsteriskIcon,
      name: "Claude Code",
      short: "Claude",
    },
    codex: {
      Icon: BenzeneRingIcon,
      name: "Codex",
      short: "Codex",
    },
    cursor: {
      Icon: CursorIcon,
      name: "Cursor",
      short: "Cursor",
    },
    opencode: {
      Icon: BracesIcon,
      name: "OpenCode",
      short: "OpenCode",
    },
    copilot: {
      Icon: PlaneIcon,
      name: "Copilot CLI",
      short: "Copilot",
    },
  }[harness];
  const Icon = meta.Icon;
  return (
    <span
      className={`badge semantic-badge harness-badge ${compact ? "compact" : ""}`}
      title={meta.name}
    >
      <Icon size={compact ? 11 : 12} aria-hidden="true" />
      <span>{compact ? meta.short : meta.name}</span>
    </span>
  );
}
