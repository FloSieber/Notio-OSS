"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { HocuspocusProvider, HocuspocusProviderWebsocket } from "@hocuspocus/provider";
import { Download } from "lucide-react";
import * as Y from "yjs";
import { collaborationDocumentName } from "@/features/collaboration/document-name";
import { listCollaborationDrafts, readCollaborationDraft, removeCollaborationDraft, serializeCollaborationDrafts, writeCollaborationDraft } from "@/features/collaboration/collaboration-draft";
import { getCollaborationSaveState, type CollaborationSaveState } from "@/features/collaboration/collaboration-state";
import { visibleCollaborators } from "@/features/collaboration/presence";

type ConnectionState = {
  phase: CollaborationSaveState;
  provider?: HocuspocusProvider;
  document?: Y.Doc;
  readOnly: boolean;
  documentRestored: boolean;
  draftAvailable: boolean;
  draftRestorable: boolean;
  draftExportable: boolean;
  persistenceMessage: string | null;
  collaborators: ReturnType<typeof visibleCollaborators>;
};

type CollaborationConnectionProps = {
  workspaceId: string;
  pageId: string;
  userId: string;
  generation: number;
  onStateChange: (state: CollaborationSaveState) => void;
  onReadOnlyChange: (readOnly: boolean) => void;
  children: (connection: ConnectionState) => ReactNode;
};

const emptyState: ConnectionState = {
  phase: "connecting",
  readOnly: true,
  documentRestored: false,
  draftAvailable: false,
  draftRestorable: false,
  draftExportable: false,
  persistenceMessage: null,
  collaborators: [],
};

const statusText: Record<CollaborationSaveState, string> = {
  connecting: "Verbinde …",
  reconnecting: "Verbindung wird wiederhergestellt …",
  saved: "Verbunden · Gespeichert",
  saving: "Änderungen werden gespeichert …",
  unsaved: "Nicht bestätigte Änderungen",
  disconnected: "Verbindung unterbrochen",
  readonly: "Nur Lesen",
  error: "Persistenz nicht bestätigt",
};

function Presence({ users }: { users: ConnectionState["collaborators"] }) {
  if (!users.length) return null;
  return (
    <div aria-label="Weitere Personen auf dieser Seite" className="collaboration-presence" role="group">
      {users.slice(0, 5).map((user) => (
        <span
          aria-label={user.name}
          className="collaboration-avatar"
          key={user.userId}
          style={{ backgroundColor: user.color }}
          title={user.name}
        >
          {Array.from(user.name.trim()).slice(0, 2).join("").toLocaleUpperCase()}
        </span>
      ))}
      {users.length > 5 && <span className="collaboration-avatar-overflow">+{users.length - 5}</span>}
    </div>
  );
}

export function CollaborationConnection({ workspaceId, pageId, userId, generation, onStateChange, onReadOnlyChange, children }: CollaborationConnectionProps) {
  const [connection, setConnection] = useState(emptyState);
  const protectedDraft = useRef(false);

  function getLocalDrafts() {
    try { return listCollaborationDrafts(window.localStorage, userId, pageId); } catch { return []; }
  }

  function removeCurrentDraft() {
    try { return removeCollaborationDraft(window.localStorage, userId, pageId, generation); } catch { return false; }
  }

  useEffect(() => {
    setConnection({ ...emptyState });
    onStateChange("connecting");
    onReadOnlyChange(true);
    protectedDraft.current = getLocalDrafts().some((draft) => draft.generation === generation);
    const document = new Y.Doc();
    const websocketProvider = new HocuspocusProviderWebsocket({
      url: process.env.NEXT_PUBLIC_COLLABORATION_URL || "ws://127.0.0.1:3139",
      autoConnect: true,
      delay: 500,
      minDelay: 500,
      maxDelay: 10000,
      jitter: true,
    });
    let authenticated = false;
    let synced = false;
    let readOnly = true;
    let everConnected = false;
    let accessDenied = false;
    let documentRestored = false;
    let persistenceFailed = false;
    let persistenceMessage: string | null = null;
    let disposed = false;
    let publishQueued = false;
    let sessionDraftStored = false;

    const storeRecovery = () => {
      if (!provider?.hasUnsyncedChanges) return;
      if (protectedDraft.current) {
        persistenceMessage = "Ein vorhandener Entwurf bleibt erhalten. Exportiere neue unbestätigte Änderungen, bevor du den Tab schließt.";
        return;
      }
      const saved = (() => {
        try { return writeCollaborationDraft(window.localStorage, userId, pageId, Y.encodeStateAsUpdate(document), generation); }
        catch { return false; }
      })();
      sessionDraftStored = saved;
      persistenceMessage = saved ? null : "Die lokale Sicherung konnte nicht geschrieben werden.";
    };

    const publish = () => {
      const connected = websocketProvider.status === "connected" && navigator.onLine;
      const phase = getCollaborationSaveState({
        authenticated,
        synced,
        connected,
        connecting: websocketProvider.status === "connecting",
        everConnected,
        hasUnsyncedChanges: provider.hasUnsyncedChanges,
        readOnly,
        accessDenied,
        persistenceFailed,
      });

      if (!provider.hasUnsyncedChanges && authenticated && synced && connected) {
        if (sessionDraftStored && !protectedDraft.current) {
          removeCurrentDraft();
          sessionDraftStored = false;
        }
        persistenceMessage = null;
      }

      const localDrafts = getLocalDrafts();

      setConnection({
        phase,
        provider,
        document,
        readOnly,
        documentRestored,
        draftAvailable: localDrafts.length > 0,
        draftRestorable: localDrafts.some((draft) => draft.generation === generation),
        draftExportable: provider.hasUnsyncedChanges,
        persistenceMessage,
        collaborators: provider.awareness ? visibleCollaborators(provider.awareness.getStates(), userId) : [],
      });
      onStateChange(phase);
      onReadOnlyChange(readOnly || accessDenied || documentRestored);
    };

    const schedulePublish = () => {
      if (disposed || publishQueued) return;
      publishQueued = true;
      queueMicrotask(() => {
        publishQueued = false;
        if (!disposed) publish();
      });
    };

    const markDocumentRestored = () => {
      documentRestored = true;
      readOnly = true;
      persistenceFailed = true;
      persistenceMessage = "Die Seite wurde wiederhergestellt. Nicht bestätigte lokale Änderungen bleiben getrennt und werden nicht übertragen.";
      storeRecovery();
      schedulePublish();
      websocketProvider.disconnect();
    };

    const checkDocumentGeneration = async () => {
      try {
        const response = await fetch(`/api/pages/${pageId}/history?offset=0`, { cache: "no-store" });
        const result: unknown = await response.json();
        if (!disposed && response.ok && typeof result === "object" && result !== null && !Array.isArray(result) &&
          "generation" in result && Number.isSafeInteger(result.generation) && result.generation !== generation) {
          markDocumentRestored();
          return true;
        }
      } catch {
        return false;
      }
      return false;
    };

    const provider = new HocuspocusProvider({
      websocketProvider,
      name: collaborationDocumentName({ workspaceId, pageId, generation }),
      document,
      token: null,
      onAuthenticated: ({ scope }) => {
        authenticated = true;
        readOnly = scope !== "read-write";
        persistenceFailed = false;
        schedulePublish();
      },
      onAuthenticationFailed: () => {
        void checkDocumentGeneration().then((restored) => {
          if (restored || disposed) return;
          accessDenied = true;
          readOnly = true;
          storeRecovery();
          schedulePublish();
          websocketProvider.disconnect();
        });
      },
      onSynced: ({ state }) => {
        synced = state;
        if (state) persistenceFailed = false;
        schedulePublish();
      },
      onStatus: ({ status }) => {
        if (status === "connected") everConnected = true;
        schedulePublish();
      },
      onUnsyncedChanges: ({ number }) => {
        if (number > 0) storeRecovery();
        else if (authenticated && synced && websocketProvider.status === "connected") {
          if (sessionDraftStored && !protectedDraft.current) {
            removeCurrentDraft();
            sessionDraftStored = false;
          }
          persistenceMessage = null;
        }
        schedulePublish();
      },
      onAwarenessChange: () => schedulePublish(),
      onStateless: ({ payload }) => {
        if (payload === "notio:document-restored") {
          markDocumentRestored();
          return;
        }
        if (payload === "notio:access-revoked") {
          accessDenied = true;
          readOnly = true;
          storeRecovery();
          schedulePublish();
          websocketProvider.disconnect();
          return;
        }
        if (payload !== "notio:persistence-error") return;
        persistenceFailed = true;
        persistenceMessage = "Die Datenbank hat die letzte Änderung nicht bestätigt. Dein lokaler Stand bleibt erhalten.";
        storeRecovery();
        schedulePublish();
      },
      onClose: ({ event }) => {
        if (event.code === 4409) {
          markDocumentRestored();
        } else if (event.code === 4403) {
          accessDenied = true;
          readOnly = true;
          storeRecovery();
          schedulePublish();
          websocketProvider.disconnect();
        } else if (event.code === 4500) {
          persistenceFailed = true;
          persistenceMessage = "Die Datenbank hat die letzte Änderung nicht bestätigt. Dein lokaler Stand bleibt erhalten.";
          storeRecovery();
          schedulePublish();
        } else {
          void checkDocumentGeneration();
        }
      },
    });

    provider.attach();
    const pageHide = () => storeRecovery();
    const networkChanged = () => {
      if (!navigator.onLine) storeRecovery();
      schedulePublish();
    };
    const protectUnconfirmedChanges = (event: BeforeUnloadEvent) => {
      if (!provider.hasUnsyncedChanges) return;
      storeRecovery();
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("pagehide", pageHide);
    window.addEventListener("beforeunload", protectUnconfirmedChanges);
    window.addEventListener("online", networkChanged);
    window.addEventListener("offline", networkChanged);
    publish();

    return () => {
      disposed = true;
      window.removeEventListener("pagehide", pageHide);
      window.removeEventListener("beforeunload", protectUnconfirmedChanges);
      window.removeEventListener("online", networkChanged);
      window.removeEventListener("offline", networkChanged);
      storeRecovery();
      provider.destroy();
      websocketProvider.destroy();
      document.destroy();
    };
  }, [generation, onReadOnlyChange, onStateChange, pageId, userId, workspaceId]);

  function restoreDraft() {
    if (!connection.provider || !connection.document || connection.readOnly ||
      connection.provider.authorizedScope !== "read-write" || !connection.provider.isSynced) return;
    let draft;
    try { draft = readCollaborationDraft(window.localStorage, userId, pageId, generation); } catch { return; }
    if (!draft) return;
    protectedDraft.current = false;
    try {
      Y.applyUpdate(connection.document, draft.update);
    } catch {
      protectedDraft.current = true;
      return;
    }
    if (!connection.provider.hasUnsyncedChanges) {
      removeCurrentDraft();
      setConnection((current) => ({ ...current, draftAvailable: getLocalDrafts().length > 0, draftRestorable: false }));
    }
  }

  function exportDrafts() {
    const storedDrafts = getLocalDrafts();
    const drafts = [...storedDrafts];
    if (connection.document && connection.provider?.hasUnsyncedChanges) {
      const update = Y.encodeStateAsUpdate(connection.document);
      if (update.byteLength > 16 * 1024 * 1024) return;
      drafts.push({ schemaVersion: 2, generation, update });
    }
    if (!drafts.length) return;
    const blob = new Blob([serializeCollaborationDrafts(drafts, pageId)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = window.document.createElement("a");
    anchor.href = url;
    anchor.download = `notio-recovery-${pageId}.json`;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <section aria-label="Seitenkollaboration" className="page-editor-content">
      <div aria-live="polite" className="editor-save-status" data-state={connection.phase}>
        <span>{statusText[connection.phase]}</span>
        <Presence users={connection.collaborators} />
        {connection.persistenceMessage && <span className="editor-save-error" role="alert">{connection.persistenceMessage}</span>}
        {(connection.draftAvailable || connection.draftExportable) && (connection.phase !== "saving" || protectedDraft.current || connection.persistenceMessage !== null) && (
          <div className="collaboration-recovery" role="group">
            <span>{connection.draftRestorable ? "Nicht bestätigte Änderungen liegen lokal und werden erst nach deiner Bestätigung übertragen." : connection.draftExportable ? "Nicht bestätigte Änderungen liegen noch im aktuellen Tab. Exportiere sie vor dem Schließen des Tabs." : "Ein lokaler Entwurf gehört zu einer älteren Dokumentversion. Er wird nicht automatisch zusammengeführt."}</span>
            <div className="collaboration-recovery-actions">
              {connection.draftRestorable && <button
                className="editor-conflict-reload"
                disabled={connection.readOnly || connection.phase !== "saved"}
                onClick={restoreDraft}
                type="button"
              >Lokale Änderungen wiederherstellen</button>}
              <button className="editor-conflict-reload" onClick={exportDrafts} type="button"><Download aria-hidden="true" size={14} /> Entwurf exportieren</button>
            </div>
          </div>
        )}
      </div>
      {connection.phase === "error" && connection.readOnly ? (
        connection.documentRestored ? (
          <div className="page-load-error" role="alert">
            <p>Die Seite wurde inzwischen wiederhergestellt. Dein lokaler Stand bleibt getrennt und wird nicht automatisch übertragen.</p>
            <button className="editor-conflict-reload" onClick={() => window.location.reload()} type="button">Neue Seitenversion laden</button>
          </div>
        ) : <p className="page-load-error" role="alert">Der Zugriff auf diese Seite ist abgelaufen oder wurde entzogen. Lokale, nicht bestätigte Änderungen bleiben auf diesem Gerät gespeichert.</p>
      ) : connection.phase === "error" ? (
        <p className="page-load-error" role="alert">Die letzte Änderung wurde nicht dauerhaft bestätigt. Sie bleibt lokal erhalten und wird nicht automatisch erneut übertragen.</p>
      ) : connection.provider?.isAuthenticated && connection.provider.isSynced && connection.document ? children(connection) : (
        <div className="editor-loading" role="status">{connection.phase === "connecting" || connection.phase === "reconnecting" ? "Kollaborationsdokument wird synchronisiert …" : "Der Editor ist erst nach erfolgreicher Synchronisierung verfügbar."}</div>
      )}
    </section>
  );
}
