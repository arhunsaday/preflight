import { Notification, Tray, nativeImage } from "electron";
import type { BrowserWindow } from "electron";
import { alertText, gaugeLabel, type BudgetGauge } from "../budget-gauge.js";
import type { DesktopController } from "./controller.js";
import type { Preferences } from "../protocol.js";

const REFRESH_MS = 15 * 60_000;

/**
 * Keeps the month's budget gauge current: a macOS menu bar title, the
 * renderer's status bar and one notification at 80% and at 100% of the plan.
 * Nothing shows without a plan.
 */
export function installBudgetGauge(
  controller: DesktopController,
  window: () => BrowserWindow | undefined,
  preferences: () => Preferences,
) {
  let gauge: BudgetGauge | null = null;
  let tray: Tray | null = null;
  let running = false;
  const show = () => {
    const w = window();
    if (!w || w.isDestroyed()) return;
    if (w.isMinimized()) w.restore();
    w.show();
    w.focus();
  };
  const render = () => {
    if (process.platform === "darwin" && gauge && preferences().menuBarGauge) {
      tray ??= new Tray(nativeImage.createEmpty());
      tray.setTitle(gaugeLabel(gauge));
      tray.setToolTip(
        `Preflight budget: ${Math.round(gauge.usedShare * 100)}% of ${gauge.plan ?? "plan"} used`,
      );
      tray.removeAllListeners("click");
      tray.on("click", show);
    } else if (tray) {
      tray.destroy();
      tray = null;
    }
    const w = window();
    if (w && !w.isDestroyed()) w.webContents.send("preflight:budget", gauge);
  };
  let last = 0;
  /** Skips the read when the gauge is younger than `maxAgeMs`. */
  const refresh = async (maxAgeMs = 0) => {
    if (running || Date.now() - last < maxAgeMs) return;
    running = true;
    last = Date.now();
    try {
      const result = await controller.budget();
      gauge = result?.gauge ?? null;
      render();
      if (
        result?.alert &&
        preferences().budgetAlerts &&
        Notification.isSupported()
      ) {
        const { title, body } = alertText(result.gauge, result.alert);
        const note = new Notification({ title, body });
        note.on("click", show);
        note.show();
      }
    } catch {
      // Keep the last gauge; the next refresh tries again.
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => void refresh(), REFRESH_MS);
  timer.unref();
  return { refresh, render, current: () => gauge };
}
