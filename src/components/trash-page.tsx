"use client";

import { useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { RotateCcw, Trash2 } from "lucide-react";
import { PageIcon } from "@/components/page-icon";
import { ConfirmationDialog } from "@/components/ui/confirmation-dialog";
import type { PageSummary } from "@/features/pages/page-data";

type TrashedPage = PageSummary & { deletedAt: Date; descendantCount: number };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function descendantLabel(count: number) {
  return `${count} ${count === 1 ? "Unterseite" : "Unterseiten"}`;
}

function subscribeToClient() {
  return () => {};
}

export function TrashPage({ pages }: { pages: readonly TrashedPage[] }) {
  const router = useRouter();
  const isClient = useSyncExternalStore(subscribeToClient, () => true, () => false);
  const [error, setError] = useState<string | null>(null);
  const [busyPageId, setBusyPageId] = useState<string | null>(null);
  const [pendingDeletion, setPendingDeletion] = useState<TrashedPage | null>(null);

  async function mutatePage(page: TrashedPage, action: "restore" | "permanent") {
    setBusyPageId(page.id);
    setError(null);
    try {
      const response = action === "restore"
        ? await fetch(`/api/pages/${page.id}/restore`, { method: "PATCH" })
        : await fetch(`/api/pages/${page.id}/permanent`, { method: "DELETE" });
      const result: unknown = await response.json();
      if (!response.ok) {
        setError(isRecord(result) && typeof result.error === "string" ? result.error : "Papierkorb-Aktion fehlgeschlagen.");
        return;
      }
      if (action === "permanent" && isRecord(result) && result.storageCleanupFailures === 1) {
        setError("Seiten wurden gelöscht, aber eine nicht mehr referenzierte Datei konnte nicht aus dem Speicher entfernt werden.");
      }
      router.refresh();
    } catch {
      setError("Keine Verbindung zur Datenbank. Der Papierkorb wurde nicht geändert.");
    } finally {
      setBusyPageId(null);
    }
  }

  return (
    <article className="document-page trash-page">
      <h1 className="document-title">Papierkorb</h1>
      <ConfirmationDialog
        confirmLabel="Endgültig löschen"
        description={pendingDeletion ? `„${pendingDeletion.title}“ und ${descendantLabel(pendingDeletion.descendantCount)} werden endgültig gelöscht. Das kann nicht rückgängig gemacht werden.` : ""}
        destructive
        onCancel={() => setPendingDeletion(null)}
        onConfirm={() => { if (pendingDeletion && busyPageId === null) { const page = pendingDeletion; setPendingDeletion(null); void mutatePage(page, "permanent"); } }}
        open={pendingDeletion !== null}
        title="Seite endgültig löschen?"
      />
      {error && <p className="page-action-error" role="alert">{error}</p>}
      {pages.length === 0 ? (
        <p className="document-description trash-empty">Der Papierkorb ist leer.</p>
      ) : (
        <ul aria-label="Gelöschte Seiten" className="trash-list">
          {pages.map((page) => (
            <li className="trash-row" key={page.id}>
              <PageIcon className="trash-page-icon" name={page.icon ?? "file-text"} />
              <div className="trash-page-copy">
                <span className="trash-page-title">{page.title}</span>
                <span className="trash-page-meta">
                  {page.descendantCount > 0 ? `${descendantLabel(page.descendantCount)} · ` : ""}
                  {isClient ? `Gelöscht am ${new Intl.DateTimeFormat("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" }).format(page.deletedAt)} um ${new Intl.DateTimeFormat("de-DE", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(page.deletedAt)} Uhr` : "Gelöscht"}
                </span>
              </div>
              <button
                aria-label={`Wiederherstellen: ${page.title}`}
                className="icon-button"
                disabled={busyPageId !== null}
                onClick={() => void mutatePage(page, "restore")}
                title="Wiederherstellen"
                type="button"
              >
                <RotateCcw aria-hidden="true" size={15} />
              </button>
              <button
                aria-label={`Endgültig löschen: ${page.title}`}
                className="icon-button trash-delete-button"
                disabled={busyPageId !== null}
                onClick={() => setPendingDeletion(page)}
                title="Endgültig löschen"
                type="button"
              >
                <Trash2 aria-hidden="true" size={15} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </article>
  );
}