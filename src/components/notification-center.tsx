"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Bell, Check, CheckCheck } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { isUuid } from "@/features/pages/page-validation";

type Notification = {
  id: string;
  pageId: string;
  threadId: string;
  kind: "MENTION" | "REPLY" | "MENTION_AND_REPLY";
  readAt: string | null;
  createdAt: string;
  actor: { name: string; image: string | null } | null;
  pageTitle: string;
  preview: string | null;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNotification(value: unknown): value is Notification {
  return isRecord(value) && typeof value.id === "string" && isUuid(value.id) &&
    typeof value.pageId === "string" && isUuid(value.pageId) && typeof value.threadId === "string" && isUuid(value.threadId) &&
    (value.kind === "MENTION" || value.kind === "REPLY" || value.kind === "MENTION_AND_REPLY") &&
    (value.readAt === null || typeof value.readAt === "string") && typeof value.createdAt === "string" &&
    !Number.isNaN(Date.parse(value.createdAt)) &&
    typeof value.pageTitle === "string" && (value.preview === null || typeof value.preview === "string") &&
    (value.actor === null || isRecord(value.actor) && typeof value.actor.name === "string" &&
      (value.actor.image === null || typeof value.actor.image === "string"));
}

export function NotificationCenter() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const requestSequence = useRef(0);

  const load = useCallback(async (signal?: AbortSignal) => {
    const sequence = ++requestSequence.current;
    try {
      const response = await fetch("/api/notifications", { cache: "no-store", signal });
      const result: unknown = await response.json();
      if (!response.ok || !isRecord(result) || !Array.isArray(result.notifications) ||
        !result.notifications.every(isNotification) || typeof result.unreadCount !== "number") {
        throw new Error("Benachrichtigungen konnten nicht geladen werden.");
      }
      if (signal?.aborted || sequence !== requestSequence.current) return false;
      setNotifications(result.notifications);
      setUnreadCount(result.unreadCount);
      setError(null);
      return true;
    } catch {
      if (!signal?.aborted && sequence === requestSequence.current) {
        setNotifications([]);
        setUnreadCount(0);
        setError("Benachrichtigungen konnten nicht geladen werden.");
      }
      return false;
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    function refresh() {
      if (document.hidden) return;
      void load(controller.signal);
    }
    refresh();
    const interval = window.setInterval(refresh, 30_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      controller.abort();
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [load]);

  async function openPanel(next: boolean) {
    setOpen(next);
    if (!next) return;
    setLoading(true);
    await load();
    setLoading(false);
  }

  async function markRead(id?: string) {
    setPending(true);
    setError(null);
    ++requestSequence.current;
    try {
      const response = await fetch(id ? `/api/notifications/${id}` : "/api/notifications", { method: "PATCH" });
      if (!response.ok) throw new Error("Benachrichtigungen konnten nicht aktualisiert werden.");
      return await load();
    } catch {
      ++requestSequence.current;
      setNotifications([]);
      setUnreadCount(0);
      setError("Benachrichtigungen konnten nicht aktualisiert werden.");
      return false;
    } finally {
      setPending(false);
    }
  }

  async function navigate(item: Notification) {
    if (!item.readAt && !await markRead(item.id)) return;
    setOpen(false);
    router.push(`/${item.pageId}#comment-thread-${item.threadId}`);
    window.dispatchEvent(new CustomEvent("notio:open-comment-thread", {
      detail: { pageId: item.pageId, threadId: item.threadId },
    }));
  }

  return (
    <Popover open={open} onOpenChange={(next) => void openPanel(next)}>
      <PopoverTrigger asChild>
        <button aria-label={`Benachrichtigungen${unreadCount ? `, ${unreadCount} ungelesen` : ""}`} className="icon-button notification-trigger" title="Benachrichtigungen" type="button">
          <Bell aria-hidden="true" size={17} />
          {unreadCount > 0 && <span className="notification-badge">{unreadCount > 99 ? "99+" : unreadCount}</span>}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="notification-panel" aria-label="Benachrichtigungen">
        <header className="notification-header">
          <h2>Benachrichtigungen</h2>
          <button className="notification-mark-all" disabled={pending || unreadCount === 0} onClick={() => void markRead()} type="button">
            <CheckCheck aria-hidden="true" size={15} /> Alle gelesen
          </button>
        </header>
        {error && <p className="notification-state" role="alert">{error}</p>}
        {loading ? <p className="notification-state" role="status">Benachrichtigungen werden geladen …</p> :
          notifications.length === 0 ? <p className="notification-state">Noch keine Benachrichtigungen.</p> :
            <div className="notification-list">
              {notifications.map((item) => (
                <article className={`notification-item${item.readAt ? "" : " is-unread"}`} key={item.id}>
                  <button className="notification-entry" disabled={pending} onClick={() => void navigate(item)} type="button">
                    <span className="notification-avatar" aria-hidden="true">{item.actor?.name.trim().slice(0, 1).toLocaleUpperCase("de-DE") || "?"}</span>
                    <span className="notification-copy">
                      <span><strong>{item.actor?.name ?? "Gelöschtes Mitglied"}</strong>{" "}
                        {item.kind === "MENTION" ? "hat dich erwähnt" : item.kind === "REPLY" ? "hat dir geantwortet" : "hat dir geantwortet und dich erwähnt"}
                        {" "}in <strong>{item.pageTitle}</strong></span>
                      {item.preview && <span className="notification-preview">{item.preview}</span>}
                      <time dateTime={item.createdAt}>{new Intl.DateTimeFormat("de-DE", { dateStyle: "medium", timeStyle: "short" }).format(new Date(item.createdAt))}</time>
                    </span>
                  </button>
                  {!item.readAt && <button aria-label="Als gelesen markieren" className="notification-read" disabled={pending} onClick={() => void markRead(item.id)} title="Als gelesen markieren" type="button"><Check aria-hidden="true" size={15} /></button>}
                </article>
              ))}
            </div>}
      </PopoverContent>
    </Popover>
  );
}
