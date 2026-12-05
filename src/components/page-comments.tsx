"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LoaderCircle, MessageCircle, Pencil, Reply, RotateCcw, Send, Trash2, X } from "lucide-react";
import { ConfirmationDialog } from "@/components/ui/confirmation-dialog";
import { CommentMentionInput } from "@/components/comment-mention-input";
import type { CommentMention } from "@/features/comments/mention-validation";

type CommentAuthor = { id: string; name: string; image: string | null };
type PageComment = {
  id: string;
  threadId: string;
  parentCommentId: string | null;
  authorUserId: string | null;
  content: string | null;
  revision: number;
  editedAt: string | null;
  deletedAt: string | null;
  createdAt: string;
  author: CommentAuthor | null;
  mentions?: CommentMention[];
};
type PageCommentThread = {
  id: string;
  resolvedAt: string | null;
  revision: number;
  comments: PageComment[];
};
type PageCommentsProps = {
  pageId: string;
  userId: string;
  readOnly: boolean;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isCommentAuthor(value: unknown): value is CommentAuthor {
  return isRecord(value) && typeof value.id === "string" && typeof value.name === "string" &&
    (typeof value.image === "string" || value.image === null);
}

function isPageComment(value: unknown): value is PageComment {
  return isRecord(value) && typeof value.id === "string" && typeof value.threadId === "string" &&
    (typeof value.parentCommentId === "string" || value.parentCommentId === null) &&
    (typeof value.authorUserId === "string" || value.authorUserId === null) &&
    (typeof value.content === "string" || value.content === null) && Number.isSafeInteger(value.revision) &&
    (typeof value.editedAt === "string" || value.editedAt === null) &&
    (typeof value.deletedAt === "string" || value.deletedAt === null) &&
    typeof value.createdAt === "string" &&
    (isCommentAuthor(value.author) || value.author === null) &&
    (value.mentions === undefined || Array.isArray(value.mentions) && value.mentions.every((mention: unknown) =>
      isRecord(mention) && typeof mention.userId === "string" &&
      Number.isSafeInteger(mention.start) && Number.isSafeInteger(mention.end)));
}

function normalizeDraft(value: string, mentions: CommentMention[]) {
  const leading = value.length - value.trimStart().length;
  return {
    content: value.trim(),
    mentions: mentions.map((mention) => ({ ...mention, start: mention.start - leading, end: mention.end - leading })),
  };
}

function renderCommentContent(content: string, mentions: CommentMention[]) {
  const parts: React.ReactNode[] = [];
  let position = 0;
  for (const mention of mentions) {
    if (mention.start < position || mention.end > content.length || mention.end <= mention.start) continue;
    parts.push(content.slice(position, mention.start));
    parts.push(<span className="page-comment-mention" key={`${mention.userId}:${mention.start}`}>{content.slice(mention.start, mention.end)}</span>);
    position = mention.end;
  }
  parts.push(content.slice(position));
  return parts;
}

function isPageCommentThread(value: unknown): value is PageCommentThread {
  return isRecord(value) && typeof value.id === "string" &&
    (typeof value.resolvedAt === "string" || value.resolvedAt === null) &&
    Number.isSafeInteger(value.revision) && Array.isArray(value.comments) &&
    value.comments.every(isPageComment);
}

function visibleCommentThreads(threads: PageCommentThread[]) {
  return threads.flatMap((thread) => {
    const commentsById = new Map(thread.comments.map((comment) => [comment.id, comment]));
    const visibleIds = new Set<string>();
    for (const comment of thread.comments) {
      if (comment.deletedAt !== null) continue;
      let current: PageComment | undefined = comment;
      while (current && !visibleIds.has(current.id)) {
        visibleIds.add(current.id);
        current = current.parentCommentId ? commentsById.get(current.parentCommentId) : undefined;
      }
    }
    if (visibleIds.size === 0) return [];
    return [{ ...thread, comments: thread.comments.filter((comment) => visibleIds.has(comment.id)) }];
  });
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("de-DE", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

function initials(name: string | undefined) {
  if (!name) return "?";
  return name.trim().split(/\s+/).slice(0, 2).map((part) => part[0] ?? "").join("").toLocaleUpperCase("de-DE");
}

function errorMessage(value: unknown, fallback: string) {
  return isRecord(value) && typeof value.error === "string" ? value.error : fallback;
}

async function requestJson(url: string, init?: RequestInit): Promise<unknown> {
  const response = await fetch(url, { cache: "no-store", ...init });
  let result: unknown = null;
  try {
    result = await response.json();
  } catch {
    if (response.ok) throw new Error("Die Serverantwort war ungültig.");
  }
  if (!response.ok) throw new Error(errorMessage(result, "Die Anfrage konnte nicht abgeschlossen werden."));
  return result;
}

export function PageComments({ pageId, userId, readOnly }: PageCommentsProps) {
  const [open, setOpen] = useState(false);
  const [includeResolved, setIncludeResolved] = useState(false);
  const [threads, setThreads] = useState<PageCommentThread[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<string | null>(null);
  const [rootDraft, setRootDraft] = useState("");
  const [rootMentions, setRootMentions] = useState<CommentMention[]>([]);
  const [replyTarget, setReplyTarget] = useState<{ threadId: string; commentId: string } | null>(null);
  const [replyDraft, setReplyDraft] = useState("");
  const [replyMentions, setReplyMentions] = useState<CommentMention[]>([]);
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [editMentions, setEditMentions] = useState<CommentMention[]>([]);
  const [deleteTarget, setDeleteTarget] = useState<PageComment | null>(null);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [targetThreadId, setTargetThreadId] = useState<string | null>(null);
  const panelRef = useRef<HTMLElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const pendingKeys = useRef(new Map<string, { content: string; key: string }>());
  const visibleThreads = useMemo(() => visibleCommentThreads(threads), [threads]);

  useEffect(() => {
    function openThread(threadId: string) {
      setTargetThreadId(threadId);
      setIncludeResolved(true);
      setOpen(true);
    }
    function handleHash() {
      const match = /^#comment-thread-([0-9a-f-]{36})$/i.exec(window.location.hash);
      if (match) openThread(match[1]);
    }
    function handleNotification(event: Event) {
      if (!(event instanceof CustomEvent) || !isRecord(event.detail) ||
        event.detail.pageId !== pageId || typeof event.detail.threadId !== "string") return;
      openThread(event.detail.threadId);
    }
    handleHash();
    window.addEventListener("hashchange", handleHash);
    window.addEventListener("notio:open-comment-thread", handleNotification);
    return () => {
      window.removeEventListener("hashchange", handleHash);
      window.removeEventListener("notio:open-comment-thread", handleNotification);
    };
  }, [pageId]);

  useEffect(() => {
    if (!open || loading || !targetThreadId) return;
    const target = document.getElementById(`comment-thread-${targetThreadId}`);
    target?.scrollIntoView?.({ block: "center" });
  }, [loading, open, targetThreadId, visibleThreads]);

  const loadThreads = useCallback(async (signal: AbortSignal) => {
    const response = await fetch(`/api/pages/${pageId}/comments?includeResolved=${includeResolved}`, {
      cache: "no-store",
      signal,
    });
    const result: unknown = await response.json();
    if (!response.ok || !isRecord(result) || !Array.isArray(result.threads) || !result.threads.every(isPageCommentThread)) {
      throw new Error(errorMessage(result, "Kommentare konnten nicht geladen werden."));
    }
    setThreads(result.threads);
  }, [includeResolved, pageId]);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setLoading(true);
    setLoadError(null);
    void loadThreads(controller.signal)
      .catch((cause) => {
        if (!controller.signal.aborted) setLoadError(cause instanceof Error ? cause.message : "Kommentare konnten nicht geladen werden.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [loadThreads, open, refreshVersion]);

  useEffect(() => {
    if (!open) return;
    panelRef.current?.focus();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousOverflow;
      triggerRef.current?.focus();
    };
  }, [open]);

  function getIdempotencyKey(scope: string, content: string) {
    const existing = pendingKeys.current.get(scope);
    if (existing?.content === content) return existing.key;
    const key = crypto.randomUUID();
    pendingKeys.current.set(scope, { content, key });
    return key;
  }

  function handlePanelKeyDown(event: React.KeyboardEvent<HTMLElement>) {
    if (event.key === "Escape") {
      setOpen(false);
      return;
    }
    if (event.key !== "Tab" || !panelRef.current) return;
    const focusable = [...panelRef.current.querySelectorAll<HTMLElement>(
      "button:not(:disabled), textarea:not(:disabled), [href], [tabindex]:not([tabindex='-1'])",
    )];
    if (focusable.length === 0) {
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

  async function submitRootComment(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const { content, mentions } = normalizeDraft(rootDraft, rootMentions);
    if (!content || pendingAction) return;
    setPendingAction("root");
    setActionError(null);
    try {
      const result = await requestJson(`/api/pages/${pageId}/comments`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": getIdempotencyKey("root", JSON.stringify({ content, mentions })),
        },
        body: JSON.stringify({ content, mentions }),
      });
      if (!isRecord(result)) throw new Error("Der Kommentar wurde gespeichert, aber die Antwort war ungültig.");
      const createdThread = result.thread;
      if (!isPageCommentThread(createdThread)) throw new Error("Der Kommentar wurde gespeichert, aber die Antwort war ungültig.");
      setThreads((current) => [createdThread, ...current.filter((thread) => thread.id !== createdThread.id)]);
      setRootDraft("");
      setRootMentions([]);
      pendingKeys.current.delete("root");
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : "Kommentar konnte nicht gespeichert werden.");
    } finally {
      setPendingAction(null);
    }
  }

  async function submitReply(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!replyTarget || pendingAction) return;
    const { content, mentions } = normalizeDraft(replyDraft, replyMentions);
    if (!content) return;
    const scope = `reply:${replyTarget.threadId}:${replyTarget.commentId}`;
    setPendingAction(scope);
    setActionError(null);
    try {
      const result = await requestJson(`/api/pages/${pageId}/comments/${replyTarget.threadId}/replies`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": getIdempotencyKey(scope, JSON.stringify({ content, mentions })),
        },
        body: JSON.stringify({ parentCommentId: replyTarget.commentId, content, mentions }),
      });
      if (!isRecord(result)) throw new Error("Die Antwort wurde gespeichert, aber die Serverantwort war ungültig.");
      const createdComment = result.comment;
      if (!isPageComment(createdComment)) throw new Error("Die Antwort wurde gespeichert, aber die Serverantwort war ungültig.");
      setThreads((current) => current.map((thread) => thread.id === replyTarget.threadId
        ? { ...thread, comments: [...thread.comments, createdComment] }
        : thread));
      setReplyDraft("");
      setReplyMentions([]);
      pendingKeys.current.delete(scope);
      setReplyTarget(null);
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : "Antwort konnte nicht gespeichert werden.");
    } finally {
      setPendingAction(null);
    }
  }

  async function saveEdit(comment: PageComment) {
    const { content, mentions } = normalizeDraft(editDraft, editMentions);
    if (!content || pendingAction) return;
    setPendingAction(`edit:${comment.id}`);
    setActionError(null);
    try {
      const result = await requestJson(`/api/pages/${pageId}/comments/${comment.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content, mentions, expectedRevision: comment.revision }),
      });
      if (!isRecord(result)) throw new Error("Der Kommentar wurde gespeichert, aber die Serverantwort war ungültig.");
      const updatedComment = result.comment;
      if (!isPageComment(updatedComment)) throw new Error("Der Kommentar wurde gespeichert, aber die Serverantwort war ungültig.");
      setThreads((current) => current.map((thread) => ({
        ...thread,
        comments: thread.comments.map((item) => item.id === comment.id ? updatedComment : item),
      })));
      setEditingCommentId(null);
      setEditDraft("");
      setEditMentions([]);
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : "Änderung konnte nicht gespeichert werden.");
    } finally {
      setPendingAction(null);
    }
  }

  async function deleteComment(comment: PageComment) {
    if (pendingAction) return;
    setPendingAction(`delete:${comment.id}`);
    setActionError(null);
    try {
      const result = await requestJson(`/api/pages/${pageId}/comments/${comment.id}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expectedRevision: comment.revision }),
      });
      if (!isRecord(result)) throw new Error("Der Kommentar wurde gelöscht, aber die Serverantwort war ungültig.");
      const deletedComment = result.comment;
      if (!isPageComment(deletedComment)) throw new Error("Der Kommentar wurde gelöscht, aber die Serverantwort war ungültig.");
      setThreads((current) => current.map((thread) => ({
        ...thread,
        comments: thread.comments.map((item) => item.id === comment.id ? deletedComment : item),
      })));
      if (replyTarget?.commentId === comment.id) {
        setReplyTarget(null);
        setReplyDraft("");
        setReplyMentions([]);
      }
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : "Kommentar konnte nicht gelöscht werden.");
    } finally {
      setPendingAction(null);
    }
  }

  async function toggleResolved(thread: PageCommentThread) {
    if (pendingAction) return;
    setPendingAction(`resolve:${thread.id}`);
    setActionError(null);
    try {
      const result = await requestJson(`/api/pages/${pageId}/comments/${thread.id}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ resolved: thread.resolvedAt === null, expectedRevision: thread.revision }),
      });
      if (!isRecord(result)) throw new Error("Der Diskussionsstatus wurde geändert, aber die Serverantwort war ungültig.");
      const updatedThread = result.thread;
      if (!isPageCommentThread(updatedThread)) throw new Error("Der Diskussionsstatus wurde geändert, aber die Serverantwort war ungültig.");
      setThreads((current) => {
        if (!includeResolved && updatedThread.resolvedAt !== null) return current.filter((item) => item.id !== thread.id);
        return current.map((item) => item.id === thread.id ? updatedThread : item);
      });
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : "Diskussionsstatus konnte nicht geändert werden.");
    } finally {
      setPendingAction(null);
    }
  }

  return (
    <>
      <ConfirmationDialog
        confirmLabel="Kommentar löschen"
        description="Der Kommentartext wird entfernt. Antworten in der Diskussion bleiben erhalten."
        destructive
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          const target = deleteTarget;
          setDeleteTarget(null);
          if (target) void deleteComment(target);
        }}
        open={open && deleteTarget !== null}
        title="Kommentar löschen?"
      />
      <button
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label="Kommentare öffnen"
        className="icon-button page-comments-trigger"
        onClick={() => setOpen(true)}
        ref={triggerRef}
        title="Kommentare"
        type="button"
      >
        <MessageCircle aria-hidden="true" size={16} />
      </button>
      {open && (
        <div className="page-comments-backdrop" onClick={() => setOpen(false)}>
          <aside
            aria-label="Seitenkommentare"
            aria-modal="true"
            className="page-comments-panel"
            onClick={(event) => event.stopPropagation()}
            onKeyDown={handlePanelKeyDown}
            ref={panelRef}
            role="dialog"
            tabIndex={-1}
          >
            <header className="page-comments-header">
              <div><h2>Kommentare</h2><p>Diskussion zu dieser Seite</p></div>
              <button aria-label="Kommentare schließen" className="icon-button" onClick={() => setOpen(false)} title="Schließen" type="button">
                <X aria-hidden="true" size={16} />
              </button>
            </header>
            <div className="page-comments-toolbar">
              <button
                aria-pressed={includeResolved}
                className="page-comments-resolved-toggle"
                onClick={() => setIncludeResolved((value) => !value)}
                type="button"
              >
                {includeResolved ? "Erledigte werden angezeigt" : "Erledigte anzeigen"}
              </button>
            </div>
            {actionError && <p className="page-comments-error" role="alert">{actionError}</p>}
            <section aria-label="Kommentarthreads" className="page-comments-list" aria-live="polite">
              {loading ? (
                <p className="page-comments-state" role="status"><LoaderCircle aria-hidden="true" className="page-comments-spinner" size={16} /> Kommentare werden geladen …</p>
              ) : loadError ? (
                <div className="page-comments-state">
                  <p role="alert">{loadError}</p>
                  <button className="page-comments-secondary" onClick={() => setRefreshVersion((version) => version + 1)} type="button">Erneut versuchen</button>
                </div>
              ) : visibleThreads.length ? visibleThreads.map((thread) => (
                <article className={`page-comments-thread${thread.resolvedAt ? " is-resolved" : ""}${thread.id === targetThreadId ? " is-target" : ""}`} id={`comment-thread-${thread.id}`} key={thread.id}>
                  <div className="page-comments-thread-heading">
                    <span>{thread.resolvedAt ? "Erledigt" : "Offen"}</span>
                    {!readOnly && (
                      <button
                        aria-label={thread.resolvedAt ? "Diskussion wieder öffnen" : "Diskussion erledigen"}
                        className="page-comments-text-action"
                        disabled={pendingAction !== null}
                        onClick={() => void toggleResolved(thread)}
                        type="button"
                      >
                        <RotateCcw aria-hidden="true" size={14} />
                        {thread.resolvedAt ? "Wieder öffnen" : "Erledigen"}
                      </button>
                    )}
                  </div>
                  {thread.comments.map((comment) => {
                    const isDeleted = comment.deletedAt !== null;
                    const isEditing = editingCommentId === comment.id;
                    const canEdit = !readOnly && !isDeleted && comment.authorUserId === userId;
                    return (
                      <div className={`page-comment${comment.parentCommentId ? " page-comment-reply" : ""}`} key={comment.id}>
                        <div aria-hidden="true" className="page-comment-avatar">{initials(comment.author?.name)}</div>
                        <div className="page-comment-main">
                          <div className="page-comment-meta">
                            <strong>{comment.author?.name ?? "Gelöschtes Mitglied"}</strong>
                            <time dateTime={comment.createdAt}>{formatDate(comment.createdAt)}</time>
                            {comment.editedAt && !isDeleted && <span className="page-comment-edited">Bearbeitet</span>}
                          </div>
                          {isEditing ? (
                            <div className="page-comment-edit">
                              <CommentMentionInput label="Kommentar bearbeiten" pageId={pageId} value={editDraft} mentions={editMentions} onChange={(value, mentions) => { setEditDraft(value); setEditMentions(mentions); }} />
                              <div className="page-comment-actions">
                                <button className="page-comments-secondary" onClick={() => { setEditingCommentId(null); setEditDraft(""); setEditMentions([]); }} type="button">Abbrechen</button>
                                <button className="page-comments-primary" disabled={!editDraft.trim() || pendingAction !== null} onClick={() => void saveEdit(comment)} type="button">
                                  {pendingAction === `edit:${comment.id}` ? "Speichert …" : "Speichern"}
                                </button>
                              </div>
                            </div>
                          ) : (
                            <p className={`page-comment-content${isDeleted ? " is-deleted" : ""}`}>
                              {isDeleted ? "Dieser Kommentar wurde gelöscht." : renderCommentContent(comment.content ?? "", comment.mentions ?? [])}
                            </p>
                          )}
                          {!isDeleted && (
                            <div className="page-comment-actions">
                              {!thread.resolvedAt && !readOnly && (
                                <button className="page-comments-text-action" disabled={pendingAction !== null} onClick={() => { setReplyTarget({ threadId: thread.id, commentId: comment.id }); setReplyDraft(""); setReplyMentions([]); }} type="button">
                                  <Reply aria-hidden="true" size={14} /> Antworten
                                </button>
                              )}
                              {canEdit && !isEditing && (
                                <>
                                  <button aria-label="Kommentar bearbeiten" className="page-comments-icon-action" disabled={pendingAction !== null} onClick={() => { setEditingCommentId(comment.id); setEditDraft(comment.content ?? ""); setEditMentions(comment.mentions ?? []); }} title="Bearbeiten" type="button"><Pencil aria-hidden="true" size={14} /></button>
                                  <button aria-label="Kommentar löschen" className="page-comments-icon-action" disabled={pendingAction !== null} onClick={() => setDeleteTarget(comment)} title="Löschen" type="button">
                                    {pendingAction === `delete:${comment.id}` ? <LoaderCircle aria-hidden="true" className="page-comments-spinner" size={14} /> : <Trash2 aria-hidden="true" size={14} />}
                                  </button>
                                </>
                              )}
                            </div>
                          )}
                          {replyTarget?.threadId === thread.id && replyTarget.commentId === comment.id && (
                            <form className="page-comment-reply-form" onSubmit={(event) => void submitReply(event)}>
                              <CommentMentionInput label="Antwort schreiben" autoFocus pageId={pageId} value={replyDraft} mentions={replyMentions} onChange={(value, mentions) => { setReplyDraft(value); setReplyMentions(mentions); }} placeholder="Antwort schreiben …" />
                              <div className="page-comment-actions">
                                <button className="page-comments-secondary" onClick={() => { setReplyTarget(null); setReplyDraft(""); setReplyMentions([]); }} type="button">Abbrechen</button>
                                <button className="page-comments-primary" disabled={!replyDraft.trim() || pendingAction !== null} type="submit">
                                  <Send aria-hidden="true" size={14} /> Antworten
                                </button>
                              </div>
                            </form>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </article>
              )) : (
                <p className="page-comments-state">{includeResolved ? "Noch keine Diskussionen vorhanden." : "Noch keine offenen Diskussionen."}</p>
              )}
            </section>
            {readOnly ? (
              <p className="page-comments-readonly">Du hast Leserechte für diese Seite.</p>
            ) : (
              <form className="page-comments-compose" onSubmit={(event) => void submitRootComment(event)}>
                <label htmlFor="page-comment-draft">Kommentar hinzufügen</label>
                <CommentMentionInput
                  id="page-comment-draft"
                  label="Kommentar hinzufügen"
                  pageId={pageId}
                  mentions={rootMentions}
                  onChange={(value, mentions) => { setRootDraft(value); setRootMentions(mentions); }}
                  placeholder="Schreibe einen Kommentar …"
                  value={rootDraft}
                />
                <button className="page-comments-primary" disabled={!rootDraft.trim() || pendingAction !== null} type="submit">
                  {pendingAction === "root" ? <LoaderCircle aria-hidden="true" className="page-comments-spinner" size={15} /> : <Send aria-hidden="true" size={15} />}
                  Kommentar senden
                </button>
              </form>
            )}
          </aside>
        </div>
      )}
    </>
  );
}
