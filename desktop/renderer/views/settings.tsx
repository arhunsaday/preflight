import { useEffect, useState, type ReactNode } from "react";
import { Input } from "../components/ui/input";
import { NativeSelect } from "../components/ui/native-select";
import { ToggleGroup, ToggleGroupItem } from "../components/ui/toggle-group";
import { Button } from "../components/ui";
import {
  searchSources,
  usageWindows,
  type Preferences,
} from "../../protocol";
import type { ThemePreference } from "../theme";
import type { Workspace } from "../workspace";
import { readable } from "../workspace";

const sourceLabels: Record<Preferences["searchSource"], string> = {
  all: "All sources",
  "mcp-registry": "Official MCP Registry",
  "claude-marketplaces": "Claude marketplaces",
  "github-search": "GitHub search",
  "gemini-extensions": "Gemini extensions",
  "skills.sh": "skills.sh",
};

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="settings-row">
      <span>{label}</span>
      <div>{children}</div>
    </div>
  );
}

function Switch({
  label,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-label={label}
      aria-checked={checked}
      className="switch"
      disabled={disabled}
      onClick={() => onChange(!checked)}
    >
      <i aria-hidden="true" />
    </button>
  );
}

interface Plan {
  plan?: string;
  monthlyUsd: number;
  resetDay: number;
}

export function Settings({
  workspace: w,
  theme,
  setTheme,
}: {
  workspace: Workspace;
  theme: ThemePreference;
  setTheme: (theme: ThemePreference) => void;
}) {
  const prefs = w.state?.preferences;
  const [login, setLogin] = useState<boolean | null>(null);
  const [plan, setPlan] = useState<Plan>({ monthlyUsd: 0, resetDay: 1 });
  const [planName, setPlanName] = useState("");
  const [monthly, setMonthly] = useState("");
  const [resetDay, setResetDay] = useState("1");
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    void window.preflight.loginItem().then(setLogin, () => setLogin(null));
  }, []);
  // Read again after each reload, so a saved plan clears the Review button.
  useEffect(() => {
    void window.preflight.prepare(["budget"]).then(
      (reply) => {
        const value = reply.value as { plan?: Plan | null } | null;
        if (!value?.plan) return;
        setPlan(value.plan);
        if (loaded) return;
        setLoaded(true);
        setPlanName(value.plan.plan ?? "");
        setMonthly(String(value.plan.monthlyUsd));
        setResetDay(String(value.plan.resetDay));
      },
      () => undefined,
    );
  }, [w.snapshot?.lock]);
  const save = (value: Partial<Preferences>, reload = false) =>
    void w.task("Saving settings…", async () => {
      w.setState(await window.preflight.preferences(value));
      if (reload) await w.reload();
    });
  const planChanged =
    monthly.trim() !== "" &&
    (Number(monthly) !== plan.monthlyUsd ||
      Number(resetDay) !== plan.resetDay ||
      planName.trim() !== (plan.plan ?? ""));
  const validPlan =
    Number(monthly) > 0 && Number(resetDay) >= 1 && Number(resetDay) <= 28;
  if (!prefs) return null;
  return (
    <div className="page-scroll settings-page">
      <section>
        <h3>General</h3>
        <Row label="Theme">
          <ToggleGroup
            type="single"
            aria-label="Theme"
            value={theme}
            onValueChange={(value) => {
              if (value) setTheme(value as ThemePreference);
            }}
          >
            <ToggleGroupItem value="system">System</ToggleGroupItem>
            <ToggleGroupItem value="light">Light</ToggleGroupItem>
            <ToggleGroupItem value="dark">Dark</ToggleGroupItem>
          </ToggleGroup>
        </Row>
        <Row label="Open at login">
          <Switch
            label="Open at login"
            checked={!!login}
            disabled={login === null}
            onChange={(open) =>
              void window.preflight
                .loginItem(open)
                .then(setLogin, (e) => w.setError(readable(e)))
            }
          />
        </Row>
        <Row label="Check for updates automatically">
          <Switch
            label="Check for updates automatically"
            checked={prefs.autoUpdate}
            disabled={!!w.busy}
            onChange={(autoUpdate) => save({ autoUpdate })}
          />
        </Row>
      </section>
      <section>
        <h3>Usage</h3>
        <Row label="Read conversation transcripts">
          <Switch
            label="Read conversation transcripts"
            checked={prefs.readTranscripts}
            disabled={!!w.busy}
            onChange={(readTranscripts) => save({ readTranscripts }, true)}
          />
        </Row>
        <Row label="Usage window">
          <NativeSelect
            aria-label="Usage window"
            value={String(prefs.usageDays)}
            disabled={!!w.busy || !prefs.readTranscripts}
            onChange={(e) =>
              save(
                {
                  usageDays: Number(
                    e.target.value,
                  ) as Preferences["usageDays"],
                },
                true,
              )
            }
          >
            {usageWindows.map((days) => (
              <option key={days} value={days}>
                Last {days} days
              </option>
            ))}
          </NativeSelect>
        </Row>
      </section>
      <section>
        <h3>Budget</h3>
        <Row label="Plan">
          <Input
            aria-label="Plan name"
            placeholder="Gold"
            value={planName}
            onChange={(e) => setPlanName(e.target.value)}
          />
        </Row>
        <Row label="Monthly budget (USD)">
          <Input
            aria-label="Monthly budget in USD"
            inputMode="decimal"
            placeholder="180"
            value={monthly}
            onChange={(e) => setMonthly(e.target.value)}
          />
        </Row>
        <Row label="Resets on day">
          <Input
            aria-label="Budget reset day"
            inputMode="numeric"
            value={resetDay}
            onChange={(e) => setResetDay(e.target.value)}
          />
        </Row>
        {planChanged && (
          <div className="settings-actions">
            <Button
              variant="primary"
              disabled={!!w.busy || !validPlan}
              onClick={() =>
                void w.run([
                  "budget",
                  "set",
                  "--monthly",
                  String(Number(monthly)),
                  "--reset-day",
                  String(Number(resetDay)),
                  ...(planName.trim() ? ["--plan", planName.trim()] : []),
                ])
              }
            >
              Review budget
            </Button>
          </div>
        )}
        <Row label="Show in the menu bar">
          <Switch
            label="Show the budget in the menu bar"
            checked={prefs.menuBarGauge}
            disabled={!!w.busy}
            onChange={(menuBarGauge) => save({ menuBarGauge })}
          />
        </Row>
        <Row label="Notify at 80% and 100%">
          <Switch
            label="Notify at 80% and 100% of the budget"
            checked={prefs.budgetAlerts}
            disabled={!!w.busy}
            onChange={(budgetAlerts) => save({ budgetAlerts })}
          />
        </Row>
      </section>
      <section>
        <h3>Discover</h3>
        <Row label="Default search source">
          <NativeSelect
            aria-label="Default search source"
            value={prefs.searchSource}
            disabled={!!w.busy}
            onChange={(e) =>
              save({
                searchSource: e.target.value as Preferences["searchSource"],
              })
            }
          >
            {searchSources.map((source) => (
              <option key={source} value={source}>
                {sourceLabels[source]}
              </option>
            ))}
          </NativeSelect>
        </Row>
      </section>
    </div>
  );
}
