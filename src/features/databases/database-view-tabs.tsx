"use client";

import { useState } from "react";
import { ArrowLeft, ArrowRight, CalendarDays, Check, Columns3, Copy, GalleryHorizontal, MoreHorizontal, Plus, Star, Table2, Trash2 } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { databaseUpdatedEvent } from "@/features/databases/database-events";

type View = { id: string; name: string; type: string; config: unknown; position: number; revision: number };

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function orderedViews(views: readonly View[]) {
  return [...views].sort((left, right) => left.position - right.position || left.id.localeCompare(right.id));
}

function uniqueName(base: string, views: readonly View[]) {
  const names = new Set(views.map((view) => view.name.toLocaleLowerCase()));
  if (!names.has(base.toLocaleLowerCase())) return base;
  let suffix = 2;
  while (names.has(`${base} ${suffix}`.toLocaleLowerCase())) suffix += 1;
  return `${base} ${suffix}`;
}

export function DatabaseViewTabs({
  databaseId,
  views,
  activeViewId,
  onSelect,
  onViewsChange,
  onError,
  readOnly = false,
}: {
  databaseId: string;
  views: readonly View[];
  activeViewId: string;
  onSelect: (viewId: string) => void;
  onViewsChange: (views: View[]) => void;
  onError: (message: string) => void;
  readOnly?: boolean;
}) {
  const [createOpen, setCreateOpen] = useState(false);
  const [openActionsId, setOpenActionsId] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const ordered = orderedViews(views);

  async function request(url: string, method: string, body: unknown) {
    const response = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const payload = asRecord(await response.json());
    if (!response.ok) throw new Error(typeof payload?.error === "string" ? payload.error : "Ansicht konnte nicht gespeichert werden.");
    if (!payload) throw new Error("Serverantwort für die Ansicht ist ungültig.");
    window.dispatchEvent(new CustomEvent(databaseUpdatedEvent, { detail: databaseId }));
    return payload;
  }

  async function create(type: "TABLE" | "BOARD" | "CALENDAR" | "GALLERY") {
    const name = uniqueName({ TABLE: "Tabelle", BOARD: "Board", CALENDAR: "Kalender", GALLERY: "Galerie" }[type], views);
    try {
      const result = await request(`/api/databases/${databaseId}/views`, "POST", { name, type });
      const view = asRecord(result.view) as View | null;
      if (!view || typeof view.id !== "string") throw new Error("Serverantwort für die Ansicht ist ungültig.");
      onViewsChange(orderedViews([...views, view]));
      onSelect(view.id);
      onError("");
      setCreateOpen(false);
    } catch (error) {
      onError(error instanceof Error ? error.message : "Ansicht konnte nicht erstellt werden.");
    }
  }

  async function rename(view: View) {
    const name = renameDraft.trim();
    if (!name || name === view.name) {
      setRenamingId(null);
      return;
    }
    try {
      const result = await request(`/api/databases/${databaseId}/views/${view.id}`, "PATCH", {
        expectedRevision: view.revision,
        name,
      });
      const updatedViews = Array.isArray(result.views) ? result.views as View[] : views.map((item) => item.id === view.id ? result.view as View : item);
      onViewsChange(orderedViews(updatedViews));
      onError("");
      setRenamingId(null);
    } catch (error) {
      onError(error instanceof Error ? error.message : "Ansicht konnte nicht umbenannt werden.");
    }
  }

  async function duplicate(view: View) {
    const name = uniqueName(`${view.name} Kopie`, views);
    try {
      const result = await request(`/api/databases/${databaseId}/views`, "POST", { name, duplicateViewId: view.id });
      const copy = asRecord(result.view) as View | null;
      if (!copy || typeof copy.id !== "string") throw new Error("Serverantwort für die Ansicht ist ungültig.");
      onViewsChange(orderedViews([...views, copy]));
      onSelect(copy.id);
      onError("");
      setOpenActionsId(null);
    } catch (error) {
      onError(error instanceof Error ? error.message : "Ansicht konnte nicht dupliziert werden.");
    }
  }

  async function move(view: View, position: number) {
    if (position < 0 || position >= views.length || position === view.position) return;
    try {
      const result = await request(`/api/databases/${databaseId}/views/${view.id}`, "PATCH", {
        expectedRevision: view.revision,
        position,
      });
      if (!Array.isArray(result.views)) throw new Error("Serverantwort für Ansichtsreihenfolge ist ungültig.");
      onViewsChange(orderedViews(result.views as View[]));
      onError("");
      setOpenActionsId(null);
    } catch (error) {
      onError(error instanceof Error ? error.message : "Ansichtsreihenfolge konnte nicht gespeichert werden.");
    }
  }

  async function deleteView(view: View) {
    try {
      const result = await request(`/api/databases/${databaseId}/views/${view.id}`, "DELETE", { expectedRevision: view.revision });
      if (!Array.isArray(result.views)) throw new Error("Serverantwort für die Ansichtsreihenfolge ist ungültig.");
      const nextViews = orderedViews(result.views as View[]);
      onViewsChange(nextViews);
      if (activeViewId === view.id && nextViews[0]) onSelect(nextViews[0].id);
      onError("");
      setOpenActionsId(null);
      setConfirmDeleteId(null);
    } catch (error) {
      onError(error instanceof Error ? error.message : "Ansicht konnte nicht gelöscht werden.");
    }
  }

  function handleTabKeyDown(event: React.KeyboardEvent<HTMLButtonElement>, index: number) {
    const delta = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    const nextIndex = event.key === "Home" ? 0 : event.key === "End" ? ordered.length - 1 : index + delta;
    if (delta === 0 && event.key !== "Home" && event.key !== "End") return;
    event.preventDefault();
    const next = ordered[Math.max(0, Math.min(ordered.length - 1, nextIndex))];
    if (!next) return;
    onSelect(next.id);
    document.querySelector<HTMLButtonElement>(`[data-database-view-tab="${next.id}"]`)?.focus();
  }

  return (
    <div className="database-view-toolbar">
      <div aria-label="Datenbankansichten" className="database-view-tabs-scroll">
        <div role="tablist" aria-label="Ansichten" className="database-view-tabs">
          {ordered.map((view, index) => {
            const Icon = view.type === "BOARD" ? Columns3 : view.type === "CALENDAR" ? CalendarDays : view.type === "GALLERY" ? GalleryHorizontal : Table2;
            const isDefault = index === 0;
            return (
              <div className="database-view-tab-item" key={view.id}>
                {renamingId === view.id ? (
                  <form className="database-view-rename-form" onSubmit={(event) => { event.preventDefault(); void rename(view); }}>
                    <input
                      aria-label={`${view.name} umbenennen`}
                      autoFocus
                      maxLength={80}
                      onChange={(event) => setRenameDraft(event.currentTarget.value)}
                      onKeyDown={(event) => { if (event.key === "Escape") setRenamingId(null); }}
                      value={renameDraft}
                    />
                    <button aria-label="Ansichtsname speichern" className="icon-button" type="submit"><Check aria-hidden="true" size={13} /></button>
                  </form>
                ) : (
                  <button
                    aria-controls={`database-view-panel-${view.id}`}
                    aria-selected={activeViewId === view.id}
                    className="database-view-tab"
                    data-active={activeViewId === view.id}
                    data-database-view-tab={view.id}
                    id={`database-view-tab-${view.id}`}
                    onClick={() => onSelect(view.id)}
                    onKeyDown={(event) => handleTabKeyDown(event, index)}
                    role="tab"
                    tabIndex={activeViewId === view.id ? 0 : -1}
                    type="button"
                  >
                    <Icon aria-hidden="true" size={14} />
                    <span>{view.name}</span>
                    {isDefault && <Star aria-label="Standardansicht" className="database-view-default-mark" size={11} />}
                  </button>
                )}
                {!readOnly && <Popover open={openActionsId === view.id} onOpenChange={(open) => {
                  setOpenActionsId(open ? view.id : null);
                  if (!open) setConfirmDeleteId(null);
                }}>
                  <PopoverTrigger asChild>
                    <button aria-expanded={openActionsId === view.id} aria-label={`${view.name} Ansichtsoptionen`} className="database-view-actions-trigger" title="Ansichtsoptionen" type="button">
                      <MoreHorizontal aria-hidden="true" size={14} />
                    </button>
                  </PopoverTrigger>
                  <PopoverContent align="start" className="database-view-actions-popover" side="bottom" sideOffset={4}>
                    {confirmDeleteId === view.id ? (
                      <div className="database-view-delete-confirm">
                        <p>Ansicht „{view.name}“ löschen?</p>
                        <div>
                          <button className="database-popover-secondary" onClick={() => setConfirmDeleteId(null)} type="button">Abbrechen</button>
                          <button className="database-view-delete-confirm-button" onClick={() => void deleteView(view)} type="button">Löschen</button>
                        </div>
                      </div>
                    ) : (
                      <div role="menu" aria-label={`${view.name} Ansichtsoptionen`}>
                        <button onClick={() => { setRenameDraft(view.name); setRenamingId(view.id); setOpenActionsId(null); }} role="menuitem" type="button">Umbenennen</button>
                        <button onClick={() => void duplicate(view)} role="menuitem" type="button"><Copy aria-hidden="true" size={14} /> Duplizieren</button>
                        <button disabled={isDefault} onClick={() => void move(view, 0)} role="menuitem" type="button"><Star aria-hidden="true" size={14} /> Als Standard festlegen</button>
                        <button disabled={index === 0} onClick={() => void move(view, index - 1)} role="menuitem" type="button"><ArrowLeft aria-hidden="true" size={14} /> Nach links verschieben</button>
                        <button disabled={index === ordered.length - 1} onClick={() => void move(view, index + 1)} role="menuitem" type="button"><ArrowRight aria-hidden="true" size={14} /> Nach rechts verschieben</button>
                        <button className="database-view-delete-action" disabled={ordered.length <= 1} onClick={() => setConfirmDeleteId(view.id)} role="menuitem" type="button"><Trash2 aria-hidden="true" size={14} /> Löschen</button>
                      </div>
                    )}
                  </PopoverContent>
                </Popover>}
              </div>
            );
          })}
        </div>
      </div>
      {!readOnly && <Popover open={createOpen} onOpenChange={setCreateOpen}>
        <PopoverTrigger asChild>
          <button aria-expanded={createOpen} aria-label="Ansicht hinzufügen" className="database-view-add-button" title="Ansicht hinzufügen" type="button">
            <Plus aria-hidden="true" size={15} />
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" className="database-view-create-popover" side="bottom" sideOffset={4}>
          <button onClick={() => void create("TABLE")} role="menuitem" type="button"><Table2 aria-hidden="true" size={14} /> Tabelle erstellen</button>
          <button onClick={() => void create("BOARD")} role="menuitem" type="button"><Columns3 aria-hidden="true" size={14} /> Board erstellen</button>
          <button onClick={() => void create("CALENDAR")} role="menuitem" type="button"><CalendarDays aria-hidden="true" size={14} /> Kalender erstellen</button>
          <button onClick={() => void create("GALLERY")} role="menuitem" type="button"><GalleryHorizontal aria-hidden="true" size={14} /> Galerie erstellen</button>
        </PopoverContent>
      </Popover>}
    </div>
  );
}