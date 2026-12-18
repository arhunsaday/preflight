import { cn } from "@/lib/utils";

// One build runs on macOS, Windows and Linux: a hard-coded ⌘ is wrong on two
// of the three, so every shortcut hint goes through these names.
export const isMac = /mac/i.test(navigator.platform);
const symbols: Record<string, string> = isMac
  ? { mod: "⌘", shift: "⇧", alt: "⌥", enter: "↩", esc: "esc" }
  : { mod: "Ctrl", shift: "Shift", alt: "Alt", enter: "Enter", esc: "Esc" };

/** The platform modifier: ⌘ on macOS, Ctrl elsewhere. */
export const modKey = () => symbols.mod!;

/** A key combination as text, for titles and aria labels: "⌘K", "Ctrl+K". */
export const shortcut = (keys: string[]) =>
  keys.map((k) => symbols[k] ?? k.toUpperCase()).join(isMac ? "" : "+");

/** Lowercase names (`mod`, `shift`, `esc`…) or literal keys. */
export function Kbd({
  keys,
  className,
}: {
  keys: string[];
  className?: string;
}) {
  return (
    <span className={cn("kbd-group", className)}>
      {keys.map((k) => (
        <kbd key={k}>{symbols[k] ?? k.toUpperCase()}</kbd>
      ))}
    </span>
  );
}
