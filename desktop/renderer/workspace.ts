import { useState, useEffect, useCallback, useRef } from "react";
import type { DesktopState, Snapshot, Prepared } from "../protocol";
export function availableResources(snapshot: Snapshot | null) {
  return [
    ...new Map(
      [...(snapshot?.inherited ?? []), ...(snapshot?.resources ?? [])].map(
        (resource) => [resource.id, resource] as const,
      ),
    ).values(),
  ];
}
/** Drop Electron's IPC wrapper so errors read as the engine wrote them. */
export const readable = (e: unknown) =>
  (e instanceof Error ? e.message : String(e)).replace(
    /^Error invoking remote method '[^']+': (?:Error: )?/,
    "",
  );
export interface Toast {
  id: number;
  text: string;
  kind: "success" | "error" | "info";
  at: number;
}
/** What the result dialog shows: the value and the command that produced it. */
export interface Outcome {
  args: string[];
  value: unknown;
  applied: boolean;
}
const describe = (args: string[]) => {
  const [command = "", sub = ""] = args;
  const names: Record<string, string> = {
    init: "Configuration initialized",
    sync: "Configuration synced",
    "create-json": "Resource created",
    "update-json": "Resource updated",
    delete: "Resource deleted",
    adopt: "Resource adopted",
    skill: sub === "manual" ? "Skill is manual now" : "Skill is automatic now",
    disable: "Resource switched off",
    enable: "Resource switched on",
    move: "Resource moved",
    fork: "Resource duplicated",
    install: "Installer finished",
    retrofit: "AGENTS.md generated",
    recommend: "Recommended set added",
    rollback: "Last change rolled back",
    recover: "Interrupted operation recovered",
    apply: "Shared setup imported",
    reflect: "Lesson saved",
    share: "Setup shared",
    revoke: "Share revoked",
    profiles: sub === "switch" ? "Profile switched" : "Profile created",
    loadouts: "Loadout installed",
    source:
      sub === "remove"
        ? "Source removed"
        : sub === "update"
          ? "Source updated"
          : "Source added",
  };
  return names[command] ?? "Operation completed";
};
export function useWorkspace() {
  const [state, setState] = useState<DesktopState | null>(null),
    [snapshot, setSnapshot] = useState<Snapshot | null>(null),
    [busy, setBusy] = useState(""),
    [error, setError] = useState(""),
    [toasts, setToasts] = useState<Toast[]>([]),
    [notifications, setNotifications] = useState<Toast[]>([]),
    [prepared, setPrepared] = useState<Prepared | null>(null),
    [outcome, setOutcome] = useState<Outcome | undefined>(undefined),
    [insights, setInsights] = useState(false);
  const refreshing = useRef<Promise<void> | null>(null);
  const generation = useRef(0);
  const toastId = useRef(0);
  const reload = useCallback(async () => {
    if (refreshing.current) return refreshing.current;
    // The quick snapshot shows the workspace at once. Doctor findings from
    // transcripts and usage arrive with the full one, in the background;
    // until then the previous ones stay on screen.
    const pending = (async () => {
      const run = ++generation.current;
      const state = await window.preflight.state();
      setState(state);
      const quick = await window.preflight.snapshot("quick");
      if (run !== generation.current) return;
      setSnapshot((previous) =>
        previous && !previous.insightsPending && previous.root === quick.root
          ? {
              ...quick,
              findings: previous.findings,
              doctor: previous.doctor,
              usage: previous.usage,
            }
          : quick,
      );
      setInsights(true);
      void window.preflight
        .snapshot("full")
        .then((full) => {
          if (run === generation.current) setSnapshot(full);
        })
        .catch((e) => {
          if (run === generation.current) setError(readable(e));
        })
        .finally(() => {
          if (run === generation.current) setInsights(false);
        });
    })();
    refreshing.current = pending;
    try {
      await pending;
    } finally {
      refreshing.current = null;
    }
  }, []);
  const dismiss = useCallback(
    (id: number) => setToasts((all) => all.filter((t) => t.id !== id)),
    [],
  );
  // Every toast also lands in the notification drawer. Errors stay on screen
  // until dismissed; the rest leave after a few seconds.
  const notify = useCallback(
    (text: string, kind: Toast["kind"] = "success") => {
      const toast = { id: ++toastId.current, text, kind, at: Date.now() };
      setToasts((all) => [...all.filter((t) => t.kind === "error"), toast].slice(-4));
      setNotifications((all) => [toast, ...all].slice(0, 100));
      if (kind !== "error") setTimeout(() => dismiss(toast.id), 4500);
    },
    [dismiss],
  );
  useEffect(() => {
    setBusy("Opening workspace…");
    void reload()
      .catch((e) => {
        setError(readable(e));
        notify(readable(e), "error");
      })
      .finally(() => setBusy(""));
  }, [reload, notify]);
  const task = async <T>(label: string, fn: () => Promise<T>) => {
    setError("");
    setBusy(label);
    try {
      return await fn();
    } catch (e) {
      setError(readable(e));
      notify(readable(e), "error");
      return undefined;
    } finally {
      setBusy("");
    }
  };
  /** Prepare a command: writes open the review dialog, reads return a value. */
  const prepare = async (args: string[], display = true) =>
    task("Preparing operation…", async () => {
      const response = await window.preflight.prepare(args);
      if (response.kind === "preview") setPrepared(response);
      else if (display)
        setOutcome({ args, value: response.value, applied: false });
      return response;
    });
  const run = async (args: string[], display = true) =>
    (await prepare(args, display))?.value;
  const confirm = () =>
    task("Applying changes…", async () => {
      if (!prepared?.receipt) return;
      const args = prepared.args;
      const value = await window.preflight.confirm(prepared.receipt);
      setPrepared(null);
      setOutcome({ args, value, applied: true });
      notify(describe(args));
      await reload();
    });
  const switchProject = (id: string) =>
    task("Opening project…", async () => {
      await window.preflight.selectProject(id);
      setPrepared(null);
      setOutcome(undefined);
      await reload();
    });
  const switchGlobal = () =>
    task("Opening global configuration…", async () => {
      await window.preflight.selectGlobal();
      setPrepared(null);
      setOutcome(undefined);
      await reload();
    });
  const chooseProject = () =>
    task("Opening project…", async () => {
      await window.preflight.chooseProject();
      setPrepared(null);
      await reload();
    });
  return {
    state,
    snapshot,
    busy,
    insights,
    error,
    toasts,
    notifications,
    setNotifications,
    prepared,
    outcome,
    setState,
    setError,
    setPrepared,
    setOutcome,
    reload,
    prepare,
    run,
    confirm,
    task,
    notify,
    dismiss,
    describe,
    switchProject,
    switchGlobal,
    chooseProject,
  };
}
export type Workspace = ReturnType<typeof useWorkspace>;
