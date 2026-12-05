"use client";

import { useEffect, useRef, useState } from "react";
import { de } from "@blocknote/core/locales";
import { filterSuggestionItems } from "@blocknote/core/extensions";
import { BlockNoteView } from "@blocknote/mantine";
import { getDefaultReactSlashMenuItems, SuggestionMenuController, useCreateBlockNote, type DefaultReactSuggestionItem } from "@blocknote/react";
import type { HocuspocusProvider } from "@hocuspocus/provider";
import * as Y from "yjs";
import { MantineProvider } from "@mantine/core";
import { Check, FilePlus2, ImagePlus, Table2, X } from "lucide-react";
import { pageEditorSchema, type EditorPartialBlock } from "@/features/pages/editor-schema";
import { uploadMediaForPage } from "@/features/media/upload-client";
import { databaseUpdatedEvent } from "@/features/databases/database-events";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { assignUnassignedPageDraft, hasUnassignedPageDraft, readPageDraft } from "@/features/pages/page-draft";
import { isSlashMenuInternalScroll } from "@/lib/slash-menu-scroll";
import { CollaborationConnection } from "@/components/collaboration-connection";
import type { CollaborationSaveState } from "@/features/collaboration/collaboration-state";

const blockNotePortalElements = { default: null };

export type SaveState = CollaborationSaveState;

type BlockNoteCanvasProps = {
  workspaceId: string;
  pageId: string;
  userId: string;
  generation: number;
  displayName: string;
  initialContent: EditorPartialBlock[];
  initialRevision: number;
  theme: "light" | "dark";
  readOnly?: boolean;
  onSaveStateChange: (state: SaveState) => void;
  onReadOnlyChange: (readOnly: boolean) => void;
  onUploadStateChange: (uploading: boolean) => void;
};

type ConnectedCanvasProps = BlockNoteCanvasProps & {
  provider: HocuspocusProvider;
  document: Y.Doc;
  connectionReadOnly: boolean;
};

function wait(milliseconds: number) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function loadPageDraft(userId: string, pageId: string) {
  try { return readPageDraft(window.localStorage, userId, pageId); } catch { return null; }
}

export function BlockNoteCanvas(props: BlockNoteCanvasProps) {
  return (
    <CollaborationConnection
      onStateChange={props.onSaveStateChange}
      onReadOnlyChange={props.onReadOnlyChange}
      pageId={props.pageId}
      userId={props.userId}
      generation={props.generation}
      workspaceId={props.workspaceId}
    >
      {(connection) => connection.provider && connection.document ? (
        <ConnectedBlockNoteCanvas
          {...props}
          connectionReadOnly={connection.readOnly}
          document={connection.document}
          provider={connection.provider}
        />
      ) : null}
    </CollaborationConnection>
  );
}

function ConnectedBlockNoteCanvas({
  provider,
  document,
  connectionReadOnly,
  pageId,
  userId,
  displayName,
  initialRevision,
  theme,
  readOnly = false,
  onUploadStateChange,
}: ConnectedCanvasProps) {
  const pageDraftAvailable = useState(() => loadPageDraft(userId, pageId) !== null)[0];
  const [unassignedDraftAvailable, setUnassignedDraftAvailable] = useState(() => {
    try { return hasUnassignedPageDraft(window.localStorage, pageId); } catch { return false; }
  });
  const mountedRef = useRef(true);
  const activeUploadsRef = useRef(0);
  const uploadControllersRef = useRef(new Set<AbortController>());
  const imageInputRef = useRef<HTMLInputElement>(null);
  const attachmentInputRef = useRef<HTMLInputElement>(null);
  const databasePickerInputRef = useRef<HTMLInputElement>(null);
  const databaseOptionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const databaseCreationInFlightRef = useRef(false);
  const [pendingImageFile, setPendingImageFile] = useState<File | null>(null);
  const [imageAltText, setImageAltText] = useState("");
  const [uploadState, setUploadState] = useState<"idle" | "uploading" | "error">("idle");
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [databasePickerOpen, setDatabasePickerOpen] = useState(false);
  const [databasePickerLoading, setDatabasePickerLoading] = useState(false);
  const [databasePickerError, setDatabasePickerError] = useState<string | null>(null);
  const [databasePickerSearch, setDatabasePickerSearch] = useState("");
  const [databaseCreationError, setDatabaseCreationError] = useState<string | null>(null);
  const [availableDatabases, setAvailableDatabases] = useState<Array<{ id: string; title: string }>>([]);
  const canWrite = !readOnly && !connectionReadOnly && provider.authorizedScope === "read-write";

  async function uploadFile(file: File) {
    const controller = new AbortController();
    uploadControllersRef.current.add(controller);
    activeUploadsRef.current += 1;
    onUploadStateChange(true);
    setUploadState("uploading");
    setUploadError(null);
    let uploadFailed = false;
    try {
      const media = await uploadMediaForPage(pageId, file, (percentage) => {
        if (mountedRef.current) setUploadProgress(percentage);
      }, controller.signal);
      return { url: media.url, name: media.category === "image" ? "" : media.originalFilename };
    } catch (error) {
      uploadFailed = true;
      if (mountedRef.current) setUploadError(error instanceof Error ? error.message : "Upload fehlgeschlagen.");
      throw error;
    } finally {
      uploadControllersRef.current.delete(controller);
      activeUploadsRef.current -= 1;
      if (activeUploadsRef.current === 0 && mountedRef.current) onUploadStateChange(false);
      if (mountedRef.current) {
        setUploadProgress(null);
        setUploadState(activeUploadsRef.current > 0 ? "uploading" : uploadFailed ? "error" : "idle");
      }
    }
  }

  const editor = useCreateBlockNote({
    schema: pageEditorSchema,
    collaboration: {
      provider: { awareness: provider.awareness ?? undefined },
      fragment: document.getXmlFragment("prosemirror"),
      user: { name: displayName, color: "#246FA5" },
      showCursorLabels: "always",
    },
    dictionary: de,
    uploadFile,
  }, [pageId, provider]);

  async function insertSelectedFile(file: File, category: "image" | "attachment") {
    if (category === "image") {
      setPendingImageFile(file);
      setImageAltText(file.name);
      return;
    }
    try {
      const uploaded = await uploadFile(file);
      const cursorBlock = editor.getTextCursorPosition().block;
      editor.insertBlocks([{ type: "file", props: { url: uploaded.url, name: file.name } }], cursorBlock.id, "after");
    } catch {
      // Upload state reports the failure and leaves the document unchanged.
    }
  }

  async function insertPendingImage() {
    if (!pendingImageFile) return;
    try {
      const uploaded = await uploadFile(pendingImageFile);
      const cursorBlock = editor.getTextCursorPosition().block;
      editor.insertBlocks([{ type: "image", props: { url: uploaded.url, name: imageAltText.trim() } }], cursorBlock.id, "after");
      setPendingImageFile(null);
    } catch {
      // Keep the selected file and its alt text available for retry.
    }
  }

  async function loadAvailableDatabases() {
    setDatabasePickerError(null);
    setDatabasePickerLoading(true);
    try {
      const response = await fetch("/api/databases", { cache: "no-store" });
      const result: unknown = await response.json();
      if (!response.ok || !isRecord(result) || !Array.isArray(result.databases)) throw new Error("Datenbanken konnten nicht geladen werden.");
      setAvailableDatabases(result.databases.filter((item): item is { id: string; title: string } =>
        isRecord(item) && typeof item.id === "string" && typeof item.title === "string",
      ));
    } catch (error) {
      setDatabasePickerError(error instanceof Error ? error.message : "Datenbanken konnten nicht geladen werden.");
    } finally {
      setDatabasePickerLoading(false);
    }
  }

  function openDatabasePicker() {
    setDatabasePickerSearch("");
    setDatabasePickerError(null);
    setDatabasePickerOpen(true);
    void loadAvailableDatabases();
  }

  function insertDatabase(databaseId: string) {
    const cursorBlock = editor.getTextCursorPosition().block;
    editor.insertBlocks([{ type: "databaseEmbed", props: { databaseId, viewId: "" } }], cursorBlock.id, "after");
    setDatabasePickerOpen(false);
    setDatabasePickerSearch("");
  }

  async function createInlineDatabase() {
    if (!canWrite || databaseCreationInFlightRef.current) return;
    if (provider.configuration.websocketProvider.status !== "connected" || provider.hasUnsyncedChanges) {
      setDatabaseCreationError("Warte, bis die Verbindung wiederhergestellt und der aktuelle Stand bestätigt ist.");
      return;
    }
    databaseCreationInFlightRef.current = true;
    setDatabaseCreationError(null);
    const cursorBlockId = editor.getTextCursorPosition().block.id;
    try {
      const databaseId = crypto.randomUUID();
      const blockId = crypto.randomUUID();
      let response: Response | null = null;
      let result: unknown;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
          response = await fetch("/api/databases/inline", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              pageId,
              databaseId,
              blockId,
              expectedRevision: initialRevision,
              title: "Neue Datenbank",
              contentMode: "YJS",
            }),
          });
          result = await response.json();
          if (response.ok || response.status === 400 || response.status === 404 || response.status === 409 || attempt === 2) break;
        } catch {
          if (attempt === 2) break;
        }
        await wait(250 * (attempt + 1));
      }
      if (!response?.ok || !isRecord(result) || result.databaseId !== databaseId) {
        throw new Error(isRecord(result) && typeof result.error === "string" ? result.error : "Datenbank konnte nicht erstellt werden.");
      }
      editor.insertBlocks([{ id: blockId, type: "databaseEmbed", props: { databaseId, viewId: "" } }], cursorBlockId, "after");
      window.dispatchEvent(new CustomEvent(databaseUpdatedEvent, { detail: databaseId }));
    } catch (error) {
      setDatabaseCreationError(error instanceof Error ? error.message : "Datenbank konnte nicht erstellt werden.");
    } finally {
      databaseCreationInFlightRef.current = false;
    }
  }

  async function getSlashMenuItems(query: string) {
    const databaseItems: DefaultReactSuggestionItem[] = [
      {
        title: "Datenbank: Tabelle",
        aliases: ["datenbank", "tabelle", "database", "table"],
        group: "Datenbanken",
        icon: <Table2 aria-hidden="true" size={18} />,
        onItemClick: () => { void createInlineDatabase(); },
      },
      {
        title: "Bestehende Datenbank verknüpfen",
        aliases: ["datenbank", "verknüpfen", "link", "existing"],
        group: "Datenbanken",
        icon: <Table2 aria-hidden="true" size={18} />,
        onItemClick: openDatabasePicker,
      },
    ];
    return filterSuggestionItems([...getDefaultReactSlashMenuItems(editor), ...databaseItems], query);
  }

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      for (const controller of uploadControllersRef.current) controller.abort();
      uploadControllersRef.current.clear();
    };
  }, []);

  useEffect(() => {
    function keepSuggestionMenuScrollLocal(event: Event) {
      if (isSlashMenuInternalScroll(event.target)) event.stopPropagation();
    }
    window.addEventListener("scroll", keepSuggestionMenuScrollLocal, true);
    return () => window.removeEventListener("scroll", keepSuggestionMenuScrollLocal, true);
  }, []);

  const matchingDatabases = availableDatabases.filter((database) => database.title.toLocaleLowerCase().includes(databasePickerSearch.trim().toLocaleLowerCase()));

  return (
    <section aria-label="Seiteninhalt bearbeiten" className="page-editor-content">
      {pageDraftAvailable && (
        <p className="editor-legacy-draft" role="status">Ein lokaler Entwurf aus dem JSON-Speicher bleibt erhalten und wird nicht automatisch in die Kollaboration übernommen.</p>
      )}
      {unassignedDraftAvailable && (
        <div className="editor-legacy-draft" role="group">
          <span>Ein lokaler Entwurf ohne Konto-Zuordnung bleibt erhalten. Übernimm ihn nur, wenn er dir gehört.</span>
          <button className="editor-conflict-reload" onClick={() => {
            if (assignUnassignedPageDraft(window.localStorage, userId, pageId)) setUnassignedDraftAvailable(false);
          }} type="button">Entwurf diesem Konto zuordnen</button>
        </div>
      )}
      {uploadState === "uploading" && (
        <div aria-live="polite" className="media-upload-status" role="status">
          <span>{uploadProgress === null ? "Datei wird hochgeladen …" : `Datei wird hochgeladen: ${uploadProgress}%`}</span>
          {uploadProgress !== null && <progress max={100} value={uploadProgress} />}
        </div>
      )}
      {uploadError && <p className="editor-save-error" role="alert">{uploadError}</p>}
      {databaseCreationError && <p className="editor-save-error" role="alert">{databaseCreationError}</p>}
      {canWrite && <div className="editor-media-actions">
        <button aria-label="Bild einfügen" className="icon-button" onClick={() => imageInputRef.current?.click()} title="Bild einfügen" type="button"><ImagePlus aria-hidden="true" size={15} /></button>
        <button aria-label="Datei anhängen" className="icon-button" onClick={() => attachmentInputRef.current?.click()} title="Datei anhängen" type="button"><FilePlus2 aria-hidden="true" size={15} /></button>
        <Popover open={databasePickerOpen} onOpenChange={(open) => {
          setDatabasePickerOpen(open);
          setDatabasePickerSearch("");
          if (open) { setDatabasePickerError(null); void loadAvailableDatabases(); }
        }}>
          <PopoverTrigger asChild><button aria-expanded={databasePickerOpen} aria-label="Datenbank einbetten" className="icon-button" title="Datenbank einbetten" type="button"><Table2 aria-hidden="true" size={15} /></button></PopoverTrigger>
          <PopoverContent aria-label="Datenbank zum Einbetten auswählen" className="database-embed-picker" onOpenAutoFocus={(event) => {
            event.preventDefault();
            requestAnimationFrame(() => databasePickerInputRef.current?.focus());
          }} side="bottom" sideOffset={6}>
            <label className="database-embed-picker-search">
              <Table2 aria-hidden="true" size={14} />
              <input aria-label="Datenbanken durchsuchen" aria-autocomplete="list" autoComplete="off" onChange={(event) => setDatabasePickerSearch(event.currentTarget.value)} onKeyDown={(event) => {
                if (event.key === "ArrowDown" && matchingDatabases.length) { event.preventDefault(); databaseOptionRefs.current[0]?.focus(); }
                else if (event.key === "Enter" && matchingDatabases[0]) { event.preventDefault(); insertDatabase(matchingDatabases[0].id); }
              }} placeholder="Datenbanken durchsuchen" ref={databasePickerInputRef} role="combobox" value={databasePickerSearch} />
            </label>
            {databasePickerLoading ? <span className="database-embed-picker-empty" role="status">Datenbanken werden geladen …</span> : matchingDatabases.length ? (
              <div aria-label="Datenbankauswahl" className="database-embed-picker-list" role="listbox">
                {matchingDatabases.map((database, index) => (
                  <button aria-label={database.title} className="database-embed-picker-option" key={database.id} onClick={() => insertDatabase(database.id)} onKeyDown={(event) => {
                    if (event.key === "ArrowDown") { event.preventDefault(); databaseOptionRefs.current[(index + 1) % matchingDatabases.length]?.focus(); }
                    else if (event.key === "ArrowUp") { event.preventDefault(); if (index === 0) databasePickerInputRef.current?.focus(); else databaseOptionRefs.current[index - 1]?.focus(); }
                  }} ref={(element) => { databaseOptionRefs.current[index] = element; }} role="option" type="button">
                    <Table2 aria-hidden="true" size={14} /><span>{database.title}</span>
                  </button>
                ))}
              </div>
            ) : <span className="database-embed-picker-empty">Keine passenden Datenbanken</span>}
            {databasePickerError && <p className="database-embed-picker-error" role="alert">{databasePickerError}</p>}
          </PopoverContent>
        </Popover>
        <input accept="image/png,image/jpeg,image/gif,image/webp" aria-label="Bilddatei auswählen" className="visually-hidden-input" onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          if (file) void insertSelectedFile(file, "image");
          event.currentTarget.value = "";
        }} ref={imageInputRef} type="file" />
        <input accept="application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/plain" aria-label="Anhang auswählen" className="visually-hidden-input" onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          if (file) void insertSelectedFile(file, "attachment");
          event.currentTarget.value = "";
        }} ref={attachmentInputRef} type="file" />
      </div>}
      {pendingImageFile && canWrite && (
        <div className="media-alt-editor">
          <label className="media-alt-label" htmlFor={`image-alt-${pageId}`}>Alternativtext</label>
          <input autoFocus className="media-alt-input" id={`image-alt-${pageId}`} maxLength={300} onChange={(event) => setImageAltText(event.currentTarget.value)} value={imageAltText} />
          <button aria-label="Bild hochladen und einfügen" className="icon-button" disabled={uploadState === "uploading"} onClick={() => void insertPendingImage()} title="Bild einfügen" type="button"><Check aria-hidden="true" size={15} /></button>
          <button aria-label="Bildeinfügung abbrechen" className="icon-button" disabled={uploadState === "uploading"} onClick={() => setPendingImageFile(null)} title="Abbrechen" type="button"><X aria-hidden="true" size={15} /></button>
        </div>
      )}
      <MantineProvider>
        <BlockNoteView editable={canWrite} editor={editor} portalElements={blockNotePortalElements} slashMenu={false} theme={theme}>
          <SuggestionMenuController getItems={getSlashMenuItems} portalElement={null} shouldOpen={(state) => !state.selection.$from.parent.type.isInGroup("tableContent")} triggerCharacter="/" />
        </BlockNoteView>
      </MantineProvider>
    </section>
  );
}
