import { X } from "lucide-react";
import {
  BellIcon,
  CheckCircleIcon,
  DangerCircleIcon,
  InfoCircleIcon,
} from "@solar-icons/react/bold-duotone";
import { useState } from "react";
import type { Toast, Workspace } from "../workspace";
import { relativeTime } from "../format";
import { Button as ButtonBase } from "./ui/button";
import { Sheet, SheetContent, SheetTitle } from "./ui/sheet";
import { Button } from "./ui";
import { State } from "./state";

const icons = {
  success: CheckCircleIcon,
  error: DangerCircleIcon,
  info: InfoCircleIcon,
};

export function Toasts({ workspace: w }: { workspace: Workspace }) {
  return (
    <div className="toast-region" role="status" aria-live="polite">
      {w.toasts.map((toast) => {
        const Icon = icons[toast.kind];
        return (
          <div className={`toast ${toast.kind}`} key={toast.id}>
            <Icon className="toast-icon" />
            <span className="flex-1">{toast.text}</span>
            <ButtonBase
              variant="ghost"
              size="icon-sm"
              className="size-6"
              aria-label="Dismiss notification"
              onClick={() => w.dismiss(toast.id)}
            >
              <X className="size-3.5" />
            </ButtonBase>
          </div>
        );
      })}
    </div>
  );
}

/** What happened while the window was open, errors included, newest first. */
export function NotificationDrawer({ workspace: w }: { workspace: Workspace }) {
  const [open, setOpen] = useState(false);
  const [seen, setSeen] = useState(0);
  const unread = w.notifications.filter((n) => n.id > seen).length;
  const errors = w.notifications.some((n) => n.id > seen && n.kind === "error");
  const show = (value: boolean) => {
    setOpen(value);
    if (value) setSeen(w.notifications[0]?.id ?? 0);
  };
  return (
    <>
      <Button
        variant="ghost"
        aria-label={unread ? `Notifications, ${unread} new` : "Notifications"}
        title="Notifications"
        className="notification-trigger"
        onClick={() => show(true)}
      >
        <BellIcon size={16} />
        {unread > 0 && (
          <span className={`notification-dot ${errors ? "error" : ""}`} />
        )}
      </Button>
      <Sheet open={open} onOpenChange={show}>
        <SheetContent aria-describedby={undefined}>
          <div className="drawer-heading">
            <SheetTitle>Notifications</SheetTitle>
            {w.notifications.length > 0 && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => w.setNotifications([])}
              >
                Clear all
              </Button>
            )}
          </div>
          {w.notifications.length ? (
            <ol className="drawer-list">
              {w.notifications.map((n: Toast) => {
                const Icon = icons[n.kind];
                return (
                  <li className={`drawer-item ${n.kind}`} key={n.id}>
                    <Icon className="toast-icon" />
                    <div>
                      <p>{n.text}</p>
                      <time dateTime={new Date(n.at).toISOString()}>
                        {relativeTime(n.at)}
                      </time>
                    </div>
                  </li>
                );
              })}
            </ol>
          ) : (
            <State icon={BellIcon} title="Nothing happened yet." />
          )}
        </SheetContent>
      </Sheet>
    </>
  );
}
