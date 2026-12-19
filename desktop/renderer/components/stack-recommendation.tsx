import { HandIcon, SparklesIcon } from "@solar-icons/react/bold-duotone";
import { Badge, Button } from "./ui";
import type { Recommendation } from "../../protocol";

/** The set `preflight recommend` proposes for the detected stack, added in one click. */
export function StackRecommendation({
  recommendation,
  disabled,
  onApply,
}: {
  recommendation: Recommendation;
  disabled?: boolean;
  onApply: () => void;
}) {
  const { stacks, recommended } = recommendation;
  if (!stacks.length || !recommended.length) return null;
  return (
    <div
      className="stack-recommendation"
      role="group"
      aria-label="Recommended for this stack"
    >
      <div>
        <h3>
          <SparklesIcon size={14} aria-hidden /> Recommended for this stack
        </h3>
        <small>{stacks.map((s) => s.label).join(", ")}</small>
      </div>
      <ul>
        {recommended.map((r) => (
          <li key={r.id}>
            <b>{r.name}</b>
            <Badge>{r.type}</Badge>
            {r.manual && (
              <span title="Manual: 0 tokens listed; call it as /name">
                <HandIcon size={12} aria-hidden /> Manual
              </span>
            )}
            <small>{r.why}</small>
          </li>
        ))}
      </ul>
      <Button variant="primary" disabled={disabled} onClick={onApply}>
        Add {recommended.length} recommended
      </Button>
    </div>
  );
}
