"use client";

import { useEffect, useRef, useState } from "react";
import { BlockNoteView } from "@blocknote/mantine";
import { useCreateBlockNote } from "@blocknote/react";
import { MantineProvider } from "@mantine/core";
import { History, LoaderCircle, RotateCcw, X } from "lucide-react";
import { pageEditorSchema, type EditorPartialBlock } from "@/features/pages/editor-schema";
import { ConfirmationDialog } from "@/components/ui/confirmation-dialog";

type VersionSummary = {
  id: string;
  createdAt: string;
  kind: "INITIAL" | "AUTOMATIC" | "MANUAL" | "PRE_RESTORE" | "RESTORE";
  documentGeneration: number;
  sourceSequence: string;
  authorName: string | null;
};

type VersionPreview = VersionSummary & {
  blocks: EditorPartialBlock[];
  unavailableReferences: number;
};

type PageHistoryProps = {
  pageId: string;
  generation: number;
  canRestore: boolean;
  theme: "light" | "dark";
  onRestored: () => void;
};

const kindLabels: Record<VersionSummary["kind"], string> = {
  INITIAL: "Ausgangsversion",
  AUTOMATIC: "Automatisch gesichert",
  MANUAL: "Manuell gesichert",
  PRE_RESTORE: "Stand vor Wiederherstellung",
  RESTORE: "Wiederhergestellt",
};

function formatDate(value: string) {
  return new Intl.DateTimeFormat("de-DE", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

function HistoryPreview({ version, theme }: { version: VersionPreview; theme: "light" | "dark" }) {
  const editor = useCreateBlockNote({
    schema: pageEditorSchema,
    initialContent: version.blocks,
  }, [version.id]);
  return (
    <div aria-label={`Schreibgeschützte Vorschau: ${formatDate(version.createdAt)}`} className="history-preview-document">
      <MantineProvider>
        <BlockNoteView editable={false} editor={editor} slashMenu={false} theme={theme} />
      </MantineProvider>
    </div>
  );
}

export function PageHistory({ pageId, generation, canRestore, theme, onRestored }: PageHistoryProps) {
  const [open, setOpen] = useState(false);
  const [versions, setVersions] = useState<VersionSummary[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [selectedVersion, setSelectedVersion] = useState<VersionPreview | null>(null);
  const [loadingList, setLoadingList] = useState(false);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [restoreConflict, setRestoreConflict] = useState<number | null>(null);
  const [pendingRestore, setPendingRestore] = useState<boolean | null>(null);
  const panelRef = useRef<HTMLElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setLoadingList(true);
    setError(null);
    fetch(`/api/pages/${pageId}/history`, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const result: unknown = await response.json();
        if (!response.ok || !isRecord(result) || !Array.isArray(result.versions)) {
          throw new Error(isRecord(result) && typeof result.error === "string" ? result.error : "Versionsverlauf konnte nicht geladen werden.");
        }
        const nextVersions = result.versions.filter(isVersionSummary);
        setVersions(nextVersions);
        setHasMore(result.hasMore === true);
        if (nextVersions.length) void loadPreview(nextVersions[0].id, controller.signal);
        else setSelectedVersion(null);
      })
      .catch((cause) => {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Versionsverlauf konnte nicht geladen werden.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingList(false);
      });
    return () => controller.abort();
  }, [open, pageId]);

  useEffect(() => {
    if (!open) return;
    panelRef.current?.focus();
    return () => triggerRef.current?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = previousOverflow; };
  }, [open]);

  async function loadPreview(versionId: string, signal?: AbortSignal) {
    setSelectedVersion(null);
    setLoadingPreview(true);
    setError(null);
    try {
      const response = await fetch(`/api/pages/${pageId}/history/${versionId}`, { cache: "no-store", signal });
      const result: unknown = await response.json();
      if (!response.ok || !isRecord(result) || !isVersionPreview(result.version)) {
        throw new Error(isRecord(result) && typeof result.error === "string" ? result.error : "Vorschau konnte nicht geladen werden.");
      }
      setSelectedVersion(result.version);
      setRestoreConflict(null);
    } catch (cause) {
      if (!signal?.aborted) setError(cause instanceof Error ? cause.message : "Vorschau konnte nicht geladen werden.");
    } finally {
      if (!signal?.aborted) setLoadingPreview(false);
    }
  }

  async function createManualVersion() {
    setError(null);
    try {
      const response = await fetch(`/api/pages/${pageId}/history`, { method: "POST" });
      const result: unknown = await response.json();
      if (!response.ok) throw new Error(isRecord(result) && typeof result.error === "string" ? result.error : "Version konnte nicht erstellt werden.");
      const refreshed = await fetch(`/api/pages/${pageId}/history`, { cache: "no-store" });
      const history: unknown = await refreshed.json();
      if (!refreshed.ok || !isRecord(history) || !Array.isArray(history.versions)) throw new Error("Neue Version wurde gespeichert, aber die Liste konnte nicht aktualisiert werden.");
      const nextVersions = history.versions.filter(isVersionSummary);
      setVersions(nextVersions);
      setHasMore(history.hasMore === true);
      if (nextVersions[0]) await loadPreview(nextVersions[0].id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Version konnte nicht erstellt werden.");
    }
  }

  async function loadMoreVersions() {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true);
    setError(null);
    try {
      const response = await fetch(`/api/pages/${pageId}/history?offset=${versions.length}`, { cache: "no-store" });
      const result: unknown = await response.json();
      if (!response.ok || !isRecord(result) || !Array.isArray(result.versions)) {
        throw new Error(isRecord(result) && typeof result.error === "string" ? result.error : "Ältere Versionen konnten nicht geladen werden.");
      }
      const nextVersions = result.versions.filter(isVersionSummary);
      setVersions((current) => [...current, ...nextVersions]);
      setHasMore(result.hasMore === true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Ältere Versionen konnten nicht geladen werden.");
    } finally {
      setLoadingMore(false);
    }
  }

  async function restoreVersion(omitUnavailableReferences = false) {
    if (!canRestore || !selectedVersion || restoring) return;
    setRestoring(true);
    setError(null);
    setRestoreConflict(null);
    try {
      const response = await fetch(`/api/pages/${pageId}/history/${selectedVersion.id}/restore`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expectedGeneration: generation, omitUnavailableReferences }),
      });
      const result: unknown = await response.json();
      if (!response.ok) {
        if (response.status === 409 && isRecord(result) && typeof result.count === "number") {
          setRestoreConflict(result.count);
          return;
        }
        throw new Error(isRecord(result) && typeof result.error === "string" ? result.error : "Wiederherstellung fehlgeschlagen.");
      }
      setOpen(false);
      onRestored();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Wiederherstellung fehlgeschlagen.");
    } finally {
      setRestoring(false);
    }
  }

  function handlePanelKeyDown(event: React.KeyboardEvent<HTMLElement>) {
    if (event.key === "Escape") {
      setOpen(false);
      return;
    }
    if (event.key !== "Tab" || !panelRef.current) return;
    const focusable = [...panelRef.current.querySelectorAll<HTMLElement>("button:not(:disabled), [href], input:not(:disabled), [tabindex]:not([tabindex='-1'])")];
    if (!focusable.length) {
      event.preventDefault();
      panelRef.current.focus();
      return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  return (
    <>
      <ConfirmationDialog
        confirmLabel="Version wiederherstellen"
        description={selectedVersion ? `Version vom ${formatDate(selectedVersion.createdAt)} wiederherstellen? Der aktuelle Stand wird vorher als eigene Version gesichert.` : ""}
        destructive
        onCancel={() => setPendingRestore(null)}
        onConfirm={() => { const omitUnavailable = pendingRestore; setPendingRestore(null); if (omitUnavailable !== null) void restoreVersion(omitUnavailable); }}
        open={open && pendingRestore !== null}
        title="Version wiederherstellen?"
      />
      <button aria-expanded={open} aria-label="Versionsverlauf öffnen" className="icon-button" onClick={() => setOpen(true)} onPointerDown={(event) => { if (event.button === 0) setOpen(true); }} ref={triggerRef} title="Versionsverlauf" type="button">
        <History aria-hidden="true" size={16} />
      </button>
      {open && (
        <div className="page-history-backdrop" onClick={() => setOpen(false)}>
          <aside aria-label="Versionsverlauf" aria-modal="true" className="page-history-panel" onClick={(event) => event.stopPropagation()} onKeyDown={handlePanelKeyDown} ref={panelRef} role="dialog" tabIndex={-1}>
            <header className="page-history-header">
              <div><h2>Versionsverlauf</h2><p>Vorschau und Wiederherstellung</p></div>
              <button aria-label="Versionsverlauf schließen" className="icon-button" onClick={() => setOpen(false)} title="Schließen" type="button"><X aria-hidden="true" size={16} /></button>
            </header>
            {canRestore && <button className="page-history-manual" disabled={loadingList || restoring} onClick={() => void createManualVersion()} type="button">Aktuellen Stand sichern</button>}
            {error && <p className="page-history-error" role="alert">{error}</p>}
            <div className="page-history-body">
              <nav aria-label="Gespeicherte Versionen" className="page-history-list">
                {loadingList ? <p className="page-history-loading" role="status"><LoaderCircle aria-hidden="true" size={16} /> Verlauf wird geladen …</p> : versions.length ? versions.map((version) => (
                  <button aria-current={selectedVersion?.id === version.id ? "true" : undefined} className="page-history-entry" key={version.id} onClick={() => void loadPreview(version.id)} type="button">
                    <time dateTime={version.createdAt}>{formatDate(version.createdAt)}</time>
                    <span>{kindLabels[version.kind]}</span>
                    {version.kind !== "AUTOMATIC" && version.authorName && <small>{version.authorName}</small>}
                  </button>
                )) : !error && <p className="page-history-empty">Noch keine Versionen vorhanden.</p>}
                {hasMore && <button className="page-history-more" disabled={loadingMore} onClick={() => void loadMoreVersions()} type="button">{loadingMore ? "Lädt …" : "Ältere Versionen laden"}</button>}
              </nav>
              <section aria-label="Vorschau der ausgewählten Version" className="page-history-preview">
                {loadingPreview ? <p className="page-history-loading" role="status"><LoaderCircle aria-hidden="true" size={16} /> Vorschau wird geladen …</p> : selectedVersion ? (
                  <>
                    <div className="page-history-preview-heading">
                      <div><strong>{kindLabels[selectedVersion.kind]}</strong><time dateTime={selectedVersion.createdAt}>{formatDate(selectedVersion.createdAt)}</time></div>
                      <span className="page-history-readonly">Historische Vorschau · Nur Lesen</span>
                    </div>
                    {selectedVersion.unavailableReferences > 0 && <p className="page-history-warning" role="status">{selectedVersion.unavailableReferences} Medien- oder Datenbankreferenz(en) sind nicht mehr lesbar und werden als Platzhalter angezeigt.</p>}
                    <HistoryPreview key={selectedVersion.id} theme={theme} version={selectedVersion} />
                    {canRestore && (
                      <div className="page-history-restore-actions">
                        {restoreConflict !== null ? (
                          <button disabled={restoring} onClick={() => setPendingRestore(true)} type="button">Ohne unzugängliche Referenzen wiederherstellen ({restoreConflict})</button>
                        ) : <button disabled={restoring} onClick={() => setPendingRestore(false)} type="button"><RotateCcw aria-hidden="true" size={15} />{restoring ? "Wird wiederhergestellt …" : "Diese Version wiederherstellen"}</button>}
                      </div>
                    )}
                  </>
                ) : <p className="page-history-empty">Wähle eine Version für die schreibgeschützte Vorschau.</p>}
              </section>
            </div>
          </aside>
        </div>
      )}
    </>
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isVersionSummary(value: unknown): value is VersionSummary {
  return isRecord(value) && typeof value.id === "string" && typeof value.createdAt === "string" &&
    typeof value.kind === "string" && Object.hasOwn(kindLabels, value.kind) && Number.isSafeInteger(value.documentGeneration) &&
    typeof value.sourceSequence === "string" && (typeof value.authorName === "string" || value.authorName === null);
}

function isVersionPreview(value: unknown): value is VersionPreview {
  return isRecord(value) && isVersionSummary(value) && "blocks" in value && Array.isArray(value.blocks) &&
    "unavailableReferences" in value && Number.isSafeInteger(value.unavailableReferences);
}
