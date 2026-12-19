import { useEffect, useRef, useState } from "react";
import { Check } from "lucide-react";
import {
  BotIcon,
  LibraryIcon,
  ShieldCheckIcon,
} from "@solar-icons/react/bold-duotone";
import type { Icon } from "@solar-icons/react/lib/types";
import type { ReactNode } from "react";
import type { Workspace } from "../workspace";
import { plural, tildify } from "../format";
import { Badge, Button } from "../components/ui";
import { State } from "../components/state";
import { EXAMPLE_SOURCE } from "./sources";

const onboardedKey = "preflight-onboarded";
export function onboarded() {
  try {
    return localStorage.getItem(onboardedKey) === "1";
  } catch {
    return true;
  }
}
function finish() {
  try {
    localStorage.setItem(onboardedKey, "1");
  } catch {
    /* storage unavailable: the welcome shows again next launch */
  }
}

const agentNames: Record<string, string> = {
  "claude-code": "Claude Code",
  codex: "Codex",
  cursor: "Cursor",
};
interface Detected {
  id: string;
  detected: boolean;
  error?: string;
}
interface Finding {
  severity: string;
}

function Step({
  icon: Icon,
  title,
  done,
  children,
}: {
  icon: Icon;
  title: string;
  done: boolean;
  children: ReactNode;
}) {
  return (
    <li className={`welcome-step ${done ? "done" : ""}`}>
      <span className="welcome-step-icon" aria-hidden="true">
        {done ? <Check size={16} /> : <Icon size={16} />}
      </span>
      <div>
        <h3>{title}</h3>
        {children}
      </div>
    </li>
  );
}

/** First launch: which agents are here, a content source, a first doctor run. */
export function Welcome({
  workspace: w,
  navigate,
}: {
  workspace: Workspace;
  navigate: (id: string) => void;
}) {
  const [agents, setAgents] = useState<Detected[] | null>(null);
  const [findings, setFindings] = useState<Finding[] | null>(null);
  const started = useRef(false);
  useEffect(() => {
    if (started.current || w.busy) return;
    started.current = true;
    void w.run(["detect"], false).then((value) => {
      if (Array.isArray(value)) setAgents(value as Detected[]);
    });
  }, [w]);
  const sources = w.snapshot?.sources ?? [];
  const errors = findings?.filter((f) => f.severity === "error").length ?? 0;
  const warnings =
    findings?.filter((f) => f.severity === "warning").length ?? 0;
  const complete =
    !!agents?.some((a) => a.detected) && sources.length > 0 && !!findings;
  const done = () => {
    finish();
    navigate("overview");
  };
  return (
    <div className="page-scroll welcome">
      <div className="section-intro">
        <h2>Get started</h2>
      </div>
      <ol className="welcome-steps">
        <Step
          icon={BotIcon}
          title="Agents on this machine"
          done={!!agents?.some((a) => a.detected)}
        >
          {agents ? (
            <ul className="welcome-agents">
              {agents.map((a) => (
                <li key={a.id}>
                  <span>{agentNames[a.id] ?? a.id}</span>
                  <Badge tone={a.detected ? "green" : "neutral"}>
                    {a.detected ? "Found" : "Not found"}
                  </Badge>
                </li>
              ))}
            </ul>
          ) : (
            <State kind="loading" title="Detecting agents" rows={1} />
          )}
        </Step>
        <Step
          icon={LibraryIcon}
          title="Content source"
          done={sources.length > 0}
        >
          {sources.length ? (
            <p className="welcome-result">
              {sources.map((s) => s.name).join(", ")}
            </p>
          ) : (
            <div className="button-row">
              <Button
                variant="primary"
                disabled={!!w.busy}
                onClick={() => void w.run(["source", "add", EXAMPLE_SOURCE])}
              >
                Add agent-kit
              </Button>
              <Button variant="ghost" onClick={() => navigate("sources")}>
                Another source
              </Button>
            </div>
          )}
          <code className="file-path">
            {tildify(
              `${w.snapshot?.home}/.preflight/sources.json`,
              w.snapshot?.home,
            )}
          </code>
        </Step>
        <Step icon={ShieldCheckIcon} title="First doctor run" done={!!findings}>
          {findings ? (
            <div className="button-row">
              <span className="welcome-result">
                {errors || warnings
                  ? `${plural(errors, "error")}, ${plural(warnings, "warning")}`
                  : "Nothing to fix"}
              </span>
              <Button variant="ghost" onClick={() => navigate("doctor")}>
                Open Doctor
              </Button>
            </div>
          ) : (
            <Button
              disabled={!!w.busy}
              onClick={() =>
                void w.run(["doctor"], false).then((value) => {
                  if (Array.isArray(value)) setFindings(value as Finding[]);
                })
              }
            >
              Run doctor
            </Button>
          )}
        </Step>
      </ol>
      <div className="button-row">
        <Button variant={complete ? "primary" : "ghost"} onClick={done}>
          {complete ? "Finish" : "Skip for now"}
        </Button>
      </div>
    </div>
  );
}
