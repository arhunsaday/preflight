import {
  ArrowRightUpIcon,
  CheckCircleIcon,
  CircleIcon,
  CompassIcon,
  GlobalIcon,
  ImportIcon,
  LayersIcon,
  PlugIcon,
  RocketIcon,
  ShieldCheckIcon,
  ShieldWarningIcon,
  ShieldXIcon,
} from "@solar-icons/react/bold-duotone";
import type { Icon } from "@solar-icons/react/lib/types";
import { buildContextReport, contextResources } from "../../../src/context-map";
import { availableResources, type Workspace } from "../workspace";
import { plural, tildify } from "../format";
import { Button, Notice } from "../components/ui";

interface Stat {
  title: string;
  icon: Icon;
  view: string;
  value: string;
  tone?: "error";
}

export function Overview({
  workspace: w,
  navigate,
}: {
  workspace: Workspace;
  navigate: (view: string) => void;
}) {
  const global = w.state?.workspace === "global";
  const snapshot = w.snapshot;
  const home = snapshot?.home;
  const resources = availableResources(snapshot);
  const own = snapshot?.resources.length ?? 0;
  const detected = snapshot?.detected.length ?? 0;
  const errors =
    snapshot?.findings.filter((f) => f.severity === "error").length ?? 0;
  const warnings =
    snapshot?.findings.filter((f) => f.severity === "warning").length ?? 0;
  const skills = resources.filter((r) => r.type === "skill").length;
  const servers = resources.filter((r) => r.type === "mcp").length;
  const context = buildContextReport(
    contextResources(
      snapshot?.detected ?? [],
      snapshot?.inherited ?? [],
      snapshot?.resources ?? [],
    ),
  ).estimatedTokens;
  const stats: Stat[] = [
    {
      title: "Skills",
      icon: LayersIcon,
      view: "skills",
      value: String(skills),
    },
    {
      title: "MCP servers",
      icon: PlugIcon,
      view: "mcp",
      value: String(servers),
    },
    {
      title: "Detected",
      icon: ImportIcon,
      view: "detected",
      value: String(detected),
    },
    {
      title: "Context",
      icon: CompassIcon,
      view: "context",
      value: `~${context.toLocaleString()}`,
    },
  ];
  const steps = [
    {
      label: global
        ? "Initialize your global configuration"
        : "Initialize this project",
      done: !!snapshot?.initialized,
      action: (
        <Button variant="primary" onClick={() => void w.run(["init"])}>
          <RocketIcon size={13} />
          Initialize
        </Button>
      ),
    },
    {
      label: detected
        ? `Adopt resources you already have (${detected} detected)`
        : "Add your first skill or MCP server",
      done: own > 0,
      action: detected ? (
        <Button onClick={() => navigate("detected")}>Review</Button>
      ) : (
        <Button onClick={() => navigate("catalogue")}>Browse</Button>
      ),
    },
    {
      label: "Resolve blocking doctor findings",
      done: errors === 0,
      action: <Button onClick={() => navigate("doctor")}>Open doctor</Button>,
    },
  ];
  const completed = steps.filter((s) => s.done).length;
  const next = steps.findIndex((s) => !s.done);
  const HealthIcon = errors
    ? ShieldXIcon
    : warnings
      ? ShieldWarningIcon
      : ShieldCheckIcon;
  const facts = snapshot?.doctor?.facts;
  const target = facts?.thresholds.skillTarget ?? { min: 60, max: 80 };
  const globalSkills = facts?.globalSkills ?? 0;
  const skillScale = Math.max(target.max * 1.25, globalSkills, 1);
  const skillState =
    globalSkills > target.max
      ? "over"
      : globalSkills >= target.min
        ? "within"
        : "under";
  return (
    <div className="page-scroll overview-page">
      <div className="section-intro">
        <div>
          <h2>
            {global
              ? "Global configuration"
              : (w.state?.projects.find(
                  (p) => p.id === w.state?.activeProjectId,
                )?.name ?? "Project")}
          </h2>
        </div>
        <Button variant="primary" onClick={() => navigate("catalogue")}>
          <CompassIcon size={15} />
          Discover resources
        </Button>
      </div>
      <div className="stat-grid">
        {stats.map((stat) => (
          <button
            className={`stat-card ${stat.tone ?? ""}`}
            key={stat.view}
            onClick={() => navigate(stat.view)}
          >
            <header>
              {stat.title}
              <stat.icon />
            </header>
            <strong>{stat.value}</strong>
          </button>
        ))}
      </div>
      {completed < steps.length && snapshot && (
        <section className="workspace-location">
          <div className="card-heading">
            <h3>Get started</h3>
            <span>
              {completed} of {steps.length}
            </span>
          </div>
          <ol className="checklist">
            {steps.map((step, i) => (
              <li className={step.done ? "done" : ""} key={step.label}>
                {step.done ? (
                  <CheckCircleIcon size={17} />
                ) : (
                  <CircleIcon size={17} />
                )}
                <span>{step.label}</span>
                {!step.done && i === next && step.action}
              </li>
            ))}
          </ol>
        </section>
      )}
      <div className="overview-grid">
        <section className="workspace-location">
          <h3>Configuration health</h3>
          <div
            className={`health-line ${errors ? "error" : warnings ? "warn" : ""}`}
          >
            <HealthIcon />
            <div>
              <strong>
                {errors
                  ? plural(errors, "blocking finding")
                  : warnings
                    ? "No blocking findings"
                    : "Everything looks healthy"}
              </strong>
              <span>
                {plural(errors, "error")} · {plural(warnings, "warning")}
              </span>
            </div>
          </div>
          {facts && (
            <div className={`skill-gauge ${skillState}`}>
              <div className="skill-gauge-label">
                <strong>{globalSkills} global skills</strong>
                <span>
                  target {target.min}–{target.max} ·{" "}
                  {skillState === "over"
                    ? "▲ over target"
                    : skillState === "within"
                      ? "● within target"
                      : "○ room to add"}
                </span>
              </div>
              <div
                className="skill-gauge-track"
                role="meter"
                aria-label="Global skills against the target"
                aria-valuemin={0}
                aria-valuemax={target.max}
                aria-valuenow={globalSkills}
              >
                <i
                  className="band"
                  style={{
                    left: `${(target.min / skillScale) * 100}%`,
                    width: `${((target.max - target.min) / skillScale) * 100}%`,
                  }}
                />
                <i
                  className="value"
                  style={{ width: `${(globalSkills / skillScale) * 100}%` }}
                />
              </div>
            </div>
          )}
          <div className="button-row">
            <Button onClick={() => navigate("doctor")}>Open doctor</Button>
            <Button variant="ghost" onClick={() => navigate("context")}>
              View context map
            </Button>
          </div>
        </section>
        <section className="workspace-location path-register">
          <h3>Files</h3>
          <dl>
            <div>
              <dt>Configuration</dt>
              <dd>
                <code title={`${snapshot?.root}/preflight.config.json`}>
                  {tildify(`${snapshot?.root}/preflight.config.json`, home)}
                </code>
              </dd>
            </div>
            <div>
              <dt>Agent files</dt>
              <dd>
                {[".claude", ".cursor"].map((folder) => (
                  <code key={folder}>
                    {tildify(
                      `${global ? snapshot?.home : snapshot?.root}/${folder}`,
                      home,
                    )}
                  </code>
                ))}
              </dd>
            </div>
          </dl>
        </section>
      </div>
      {!global && (
        <section className="workspace-location">
          <div className="section-intro">
            <div>
              <h3>Inherited global configuration</h3>
            </div>
            <Button onClick={() => void w.switchGlobal()}>
              <GlobalIcon size={15} />
              Manage global
              <ArrowRightUpIcon size={14} />
            </Button>
          </div>
          {snapshot?.resources.some((r) => r.scope === "global") && (
            <Notice>
              This project also manages global resources from an earlier
              configuration. They remain here; nothing has been migrated or
              overwritten. Use All scopes in the resource list to inspect them.
            </Notice>
          )}
        </section>
      )}
    </div>
  );
}
