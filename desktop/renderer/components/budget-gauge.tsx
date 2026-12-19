import { useEffect, useState } from "react";
import { WalletIcon } from "@solar-icons/react/bold-duotone";
import { gaugeLabel, type BudgetGauge } from "../../budget-gauge";

/** This month's spend against the plan, in the status bar; empty without a plan. */
export function BudgetStatusItem() {
  const [gauge, setGauge] = useState<BudgetGauge | null>(null);
  useEffect(() => {
    let live = true;
    void window.preflight.budget().then((g) => live && setGauge(g));
    const off = window.preflight.onBudget(setGauge);
    return () => {
      live = false;
      off();
    };
  }, []);
  if (!gauge) return null;
  const percent = Math.round(gauge.usedShare * 100);
  return (
    <span
      className={
        gauge.usedShare >= 1
          ? "status-error"
          : gauge.usedShare >= 0.8
            ? "status-warn"
            : ""
      }
      title={`${percent}% of the ${gauge.plan ?? "plan"} budget, ${gauge.periodStart} to ${gauge.periodEnd}`}
    >
      <WalletIcon size={12} />
      {gaugeLabel(gauge)}
    </span>
  );
}
