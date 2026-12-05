"use client";

import dynamic from "next/dynamic";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { useTheme } from "next-themes";
import { ArrowDown, ArrowUp, ImagePlus, LoaderCircle, Trash2, X } from "lucide-react";
import { PageIcon } from "@/components/page-icon";
import { PageShareControl } from "@/components/page-share-control";
import { PageHistory } from "@/components/page-history";
import { PageComments } from "@/components/page-comments";
import { ConfirmationDialog } from "@/components/ui/confirmation-dialog";
import type { SaveState } from "@/components/block-note-canvas";
import { DatabaseRecordPropertyPanel } from "@/features/databases/database-table";
import { databaseUpdatedEvent } from "@/features/databases/database-events";
import { isEditorDocument, type EditorPartialBlock } from "@/features/pages/editor-schema";
import { uploadMediaForPage } from "@/features/media/upload-client";

const BlockNoteCanvas = dynamic(
  () => import("@/components/block-note-canvas").then((module) => module.BlockNoteCanvas),
  { ssr: false, loading: () => <div className="editor-loading" role="status">Editor wird geladen …</div> },
);

type PageEditorProps = {
  workspaceId: string;
  userId: string;
  displayName: string;
  collaborationGeneration: number;
  page: {
    id: string;
    title: string;
    icon: string | null;
    coverMediaId: string | null;
    coverPosition: number;
    description: string;
    revision: number;
  };
  initialContent: unknown;
  readOnly?: boolean;
  canManageGrants?: boolean;
  databaseRecord?: {
    databaseId: string;
    databasePageId: string;
    databaseTitle: string;
    recordId: string;
    recordRevision: number;
    properties: Array<{ id: string; name: string; type: string; config: unknown; position: number; isTitle: boolean; revision: number; relation?: { targetDatabaseId: string; targetDatabaseTitle: string; isMultiple: boolean; reciprocalMultiple: boolean; reciprocalPropertyId: string | null; reciprocalPropertyName: string | null } }>;
    values: Record<string, unknown>;
    relations: Record<string, Array<{ recordId: string; pageId: string; title: string }>>;
  };
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function PageEditor({ workspaceId, userId, displayName, collaborationGeneration, page, initialContent, databaseRecord, readOnly = false, canManageGrants = false }: PageEditorProps) {
  const router = useRouter();
  const { resolvedTheme } = useTheme();
  const coverInputRef = useRef<HTMLInputElement>(null);
  const recordRevisionRef = useRef(databaseRecord?.recordRevision ?? 0);
  const [recordRevision, setRecordRevision] = useState(databaseRecord?.recordRevision ?? 0);
  const [title, setTitle] = useState(page.title);
  const [titleError, setTitleError] = useState<string | null>(null);
  const [titleSaving, setTitleSaving] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleteConfirmationOpen, setDeleteConfirmationOpen] = useState(false);
  const [metadataError, setMetadataError] = useState<string | null>(null);
  const [iconChooserOpen, setIconChooserOpen] = useState(false);
  const [coverUploading, setCoverUploading] = useState(false);
  const [editorUploading, setEditorUploading] = useState(false);
  const [coverProgress, setCoverProgress] = useState<number | null>(null);
  const [coverError, setCoverError] = useState<string | null>(null);
  const [contentSaveState, setContentSaveState] = useState<SaveState>("saving");
  const [collaborationReadOnly, setCollaborationReadOnly] = useState(readOnly);
  const effectiveReadOnly = readOnly || collaborationReadOnly;
  const editorContent: EditorPartialBlock[] = isEditorDocument(initialContent) ? initialContent : [];
  const iconName = page.icon ?? "file-text";
  const iconChoices = ["file-text", "folder", "home", "lightbulb", "book", "check-square", "sparkles", "images"];
  const emojiChoices = ["📌", "💡", "📝", "📚", "🎯", "🌱", "🚀", "✅"];

  async function updateMetadata(changes: Record<string, unknown>) {
    if (effectiveReadOnly) return false;
    setMetadataError(null);
    try {
      const response = await fetch(`/api/pages/${page.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(changes),
      });
      const result: unknown = await response.json();
      if (!response.ok) {
        setMetadataError(isRecord(result) && typeof result.error === "string" ? result.error : "Seitenmetadaten konnten nicht gespeichert werden.");
        return false;
      }
      router.refresh();
      return true;
    } catch {
      setMetadataError("Keine Verbindung zur Datenbank. Die Seitenmetadaten wurden nicht gespeichert.");
      return false;
    }
  }

  async function uploadCover(file: File) {
    if (effectiveReadOnly) return;
    setCoverUploading(true);
    setCoverError(null);
    try {
      const media = await uploadMediaForPage(page.id, file, setCoverProgress);
      if (media.category !== "image") throw new Error("Für ein Cover muss eine Bilddatei verwendet werden.");
      await updateMetadata({ coverMediaId: media.id });
    } catch (error) {
      setCoverError(error instanceof Error ? error.message : "Cover konnte nicht hochgeladen werden.");
    } finally {
      setCoverUploading(false);
      setCoverProgress(null);
    }
  }

  async function saveTitle() {
    if (effectiveReadOnly) return;
    const nextTitle = title.trim();
    if (!nextTitle || nextTitle.length > 160) {
      setTitle(page.title);
      setTitleError("Der Titel muss zwischen 1 und 160 Zeichen enthalten.");
      return;
    }
    if (nextTitle === page.title) return;

    setTitleSaving(true);
    setTitleError(null);
    try {
      const response = await fetch(`/api/pages/${page.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: nextTitle,
          ...(databaseRecord ? { expectedRecordRevision: recordRevisionRef.current } : {}),
        }),
      });
      const result: unknown = await response.json();
      if (!response.ok) {
        setTitleError(isRecord(result) && typeof result.error === "string"
          ? result.error
          : "Titel konnte nicht gespeichert werden.");
        return;
      }
      if (databaseRecord && isRecord(result) && Number.isSafeInteger(result.recordRevision)) {
        recordRevisionRef.current = result.recordRevision as number;
        setRecordRevision(result.recordRevision as number);
        window.dispatchEvent(new CustomEvent(databaseUpdatedEvent, { detail: databaseRecord.databaseId }));
      }
      router.refresh();
    } catch {
      setTitleError("Keine Verbindung zur Datenbank. Der Titel wurde nicht gespeichert.");
    } finally {
      setTitleSaving(false);
    }
  }

  async function deletePage() {
    if (effectiveReadOnly) return;
    if (contentSaveState !== "saved" || editorUploading || coverUploading) return;
    setDeleteError(null);
    try {
      const response = await fetch(`/api/pages/${page.id}`, { method: "DELETE" });
      const result: unknown = await response.json();
      if (!response.ok) {
        setDeleteError(isRecord(result) && typeof result.error === "string"
          ? result.error
          : "Seite konnte nicht gelöscht werden.");
        return;
      }
      router.push("/");
      router.refresh();
    } catch {
      setDeleteError("Keine Verbindung zur Datenbank. Die Seite wurde nicht gelöscht.");
    }
  }

  return (
    <article className="document-page page-editor">
      <ConfirmationDialog
        confirmLabel="In den Papierkorb"
        description={`„${page.title}“ und alle Unterseiten werden in den Papierkorb verschoben.`}
        destructive
        onCancel={() => setDeleteConfirmationOpen(false)}
        onConfirm={() => { setDeleteConfirmationOpen(false); void deletePage(); }}
        open={deleteConfirmationOpen}
        title="Seite in den Papierkorb verschieben?"
      />
      {page.coverMediaId ? (
        <div className="page-cover">
          <Image
            alt=""
            fill
            sizes="(max-width: 767px) 100vw, 880px"
            src={`/api/media/${page.coverMediaId}`}
            style={{ objectFit: "cover", objectPosition: `center ${page.coverPosition * 100}%` }}
            unoptimized
          />
          <div className="page-cover-actions">
            <button aria-label="Cover ersetzen" className="icon-button" disabled={effectiveReadOnly || coverUploading} onClick={() => coverInputRef.current?.click()} title="Cover ersetzen" type="button">
              {coverUploading ? <LoaderCircle aria-hidden="true" className="cover-upload-spinner" size={15} /> : <ImagePlus aria-hidden="true" size={15} />}
            </button>
            <button aria-label="Coverposition nach oben verschieben" className="icon-button" disabled={effectiveReadOnly} onClick={() => void updateMetadata({ coverPosition: Math.max(0, page.coverPosition - 0.1) })} title="Cover nach oben" type="button">
              <ArrowUp aria-hidden="true" size={15} />
            </button>
            <button aria-label="Coverposition nach unten verschieben" className="icon-button" disabled={effectiveReadOnly} onClick={() => void updateMetadata({ coverPosition: Math.min(1, page.coverPosition + 0.1) })} title="Cover nach unten" type="button">
              <ArrowDown aria-hidden="true" size={15} />
            </button>
            <button aria-label="Cover entfernen" className="icon-button" disabled={effectiveReadOnly} onClick={() => void updateMetadata({ coverMediaId: null })} title="Cover entfernen" type="button">
              <X aria-hidden="true" size={15} />
            </button>
          </div>
        </div>
      ) : (
        <button aria-label="Cover hinzufügen" className="page-cover-add" disabled={effectiveReadOnly || coverUploading} onClick={() => coverInputRef.current?.click()} type="button">
          {coverUploading ? <LoaderCircle aria-hidden="true" className="cover-upload-spinner" size={15} /> : <ImagePlus aria-hidden="true" size={15} />}
          <span>Cover hinzufügen</span>
        </button>
      )}
      <input
        accept="image/png,image/jpeg,image/gif,image/webp"
        aria-label="Coverbild auswählen"
        className="visually-hidden-input"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          if (file) void uploadCover(file);
          event.currentTarget.value = "";
        }}
        ref={coverInputRef}
        type="file"
      />
      {coverUploading && <div aria-live="polite" className="media-upload-status" role="status">Cover wird hochgeladen{coverProgress === null ? " …" : `: ${coverProgress}%`}</div>}
      {coverError && <p className="page-action-error" role="alert">{coverError}</p>}
      <div className="page-actions">
        <div className="page-icon-control">
          <button aria-expanded={iconChooserOpen} aria-label="Seitenicon ändern" className="page-title-icon" disabled={effectiveReadOnly} onClick={() => setIconChooserOpen((open) => !open)} title="Seitenicon ändern" type="button">
            <PageIcon className="document-page-icon" name={iconName} />
          </button>
          {iconChooserOpen && (
            <div aria-label="Seitenicon auswählen" className="page-icon-menu" role="group">
              {iconChoices.map((icon) => (
                <button aria-label={`Icon ${icon}`} className="page-icon-choice" key={icon} onClick={() => { setIconChooserOpen(false); void updateMetadata({ icon }); }} type="button">
                  <PageIcon name={icon} />
                </button>
              ))}
              {emojiChoices.map((emoji) => (
                <button aria-label={`Emoji ${emoji}`} className="page-icon-choice" key={emoji} onClick={() => { setIconChooserOpen(false); void updateMetadata({ icon: emoji }); }} type="button">{emoji}</button>
              ))}
              <button aria-label="Icon entfernen" className="page-icon-choice" onClick={() => { setIconChooserOpen(false); void updateMetadata({ icon: null }); }} type="button"><X aria-hidden="true" size={15} /></button>
            </div>
          )}
        </div>
        <div className="page-action-buttons">
          <button
            aria-label="Seite in den Papierkorb verschieben"
            className="icon-button"
            disabled={effectiveReadOnly || contentSaveState !== "saved" || editorUploading || coverUploading}
            onClick={() => setDeleteConfirmationOpen(true)}
            title={contentSaveState === "saved" && !editorUploading && !coverUploading ? "In den Papierkorb verschieben" : "Erst Uploads und Änderungen abschließen"}
            type="button"
          >
            <Trash2 aria-hidden="true" size={16} />
          </button>
          <PageHistory
            canRestore={!effectiveReadOnly}
            generation={collaborationGeneration}
            onRestored={() => router.refresh()}
            pageId={page.id}
            theme={resolvedTheme === "dark" ? "dark" : "light"}
          />
          <PageComments pageId={page.id} userId={userId} readOnly={effectiveReadOnly} />
          {canManageGrants && <PageShareControl pageId={page.id} />}
        </div>
      </div>
      <input
        aria-label="Seitentitel"
        className="document-title-input"
        maxLength={160}
        readOnly={effectiveReadOnly}
        onBlur={() => void saveTitle()}
        onChange={(event) => setTitle(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
          if (event.key === "Escape") {
            setTitle(page.title);
            event.currentTarget.blur();
          }
        }}
        value={title}
      />
      {titleSaving && <span className="page-title-saving"><LoaderCircle aria-hidden="true" size={13} /> Speichert</span>}
      {titleError && <p className="page-action-error" role="alert">{titleError}</p>}
      {deleteError && <p className="page-action-error" role="alert">{deleteError}</p>}
      {metadataError && <p className="page-action-error" role="alert">{metadataError}</p>}
      {page.description && <p className="document-description">{page.description}</p>}
      {databaseRecord && <DatabaseRecordPropertyPanel
        databaseId={databaseRecord.databaseId}
        databasePageId={databaseRecord.databasePageId}
        databaseTitle={databaseRecord.databaseTitle}
        initialValues={databaseRecord.values}
        properties={databaseRecord.properties}
        initialRelations={databaseRecord.relations}
        recordId={databaseRecord.recordId}
        onRevisionChange={(nextRevision) => {
          recordRevisionRef.current = nextRevision;
          setRecordRevision(nextRevision);
        }}
        recordRevision={recordRevision}
        title={title}
        readOnly={effectiveReadOnly}
      />}
      <div className="document-body">
        <BlockNoteCanvas
          initialContent={editorContent}
          initialRevision={page.revision}
          generation={collaborationGeneration}
          pageId={page.id}
          workspaceId={workspaceId}
          displayName={displayName}
          readOnly={effectiveReadOnly}
          userId={userId}
          theme={resolvedTheme === "dark" ? "dark" : "light"}
          onSaveStateChange={setContentSaveState}
          onReadOnlyChange={setCollaborationReadOnly}
          onUploadStateChange={setEditorUploading}
        />
      </div>
    </article>
  );
}