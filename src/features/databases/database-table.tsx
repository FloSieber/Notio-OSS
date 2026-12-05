"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, CalendarDays, Check, ChevronDown, CircleDot, ExternalLink, Hash, Link2, List, ListChecks, Mail, Plus, Trash2, Type } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { DatabasePropertyPopover } from "@/features/databases/database-property-popover";
import { DatabaseBoard } from "@/features/databases/database-board";
import { DatabaseCalendar } from "@/features/databases/database-calendar";
import { DatabaseGallery } from "@/features/databases/database-gallery";
import { DatabaseViewTabs } from "@/features/databases/database-view-tabs";
import { DatabaseQueryToolbar } from "@/features/databases/database-query-toolbar";
import { DatabaseRelationPopover, DatabaseRelationSettings } from "@/features/databases/database-relation-popover";
import { queryFromConfig, recordGroups } from "@/features/databases/database-query";
import { databaseUpdatedEvent } from "@/features/databases/database-events";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ConfirmationDialog } from "@/components/ui/confirmation-dialog";
import { PageComments } from "@/components/page-comments";
import { PageShareControl } from "@/components/page-share-control";
import type { DatabaseRelationPageData } from "./database-repository";

type Property = { id: string; name: string; type: string; config: unknown; position: number; isTitle: boolean; revision: number; relation?: { targetDatabaseId: string; targetDatabaseTitle: string; isMultiple: boolean; reciprocalMultiple: boolean; reciprocalPropertyId: string | null; reciprocalPropertyName: string | null } };
type RecordRow = { id: string; pageId: string; title: string; position: number; revision: number; values: Record<string, unknown>; relations?: Record<string, DatabaseRelationPageData[]>; coverUrl?: string | null; contentImageUrl?: string | null; coverPosition?: number };
type DatabaseView = { id: string; name: string; type: string; config: unknown; position: number; revision: number };
export type DatabaseTableData = { id: string; pageId: string; title: string; revision: number; properties: Property[]; records: RecordRow[]; views: DatabaseView[]; queryViewId?: string; totalCount?: number; filteredCount?: number; queryWarning?: string | null };
type ResizePointerEvent = { pointerId: number; clientX: number; preventDefault: () => void };
type ResizeState = { pointerId: number; viewId: string; property: Property; startX: number; startWidth: number; target: HTMLElement; fallbackCleanup?: () => void };
const databaseViewStorageKey = "notio-oss:database-view:";

const propertyTypes = ["TEXT", "NUMBER", "DATE", "CHECKBOX", "SELECT", "MULTI_SELECT", "STATUS", "RELATION", "URL", "EMAIL"] as const;
const propertyLabels: Record<string, string> = {
  TITLE: "Titel", TEXT: "Text", NUMBER: "Zahl", DATE: "Datum", CHECKBOX: "Checkbox",
  SELECT: "Auswahl", MULTI_SELECT: "Mehrfachauswahl", STATUS: "Status", RELATION: "Relation", URL: "URL", EMAIL: "E-Mail",
};
const propertyTypeIcons: Record<string, LucideIcon> = {
  TITLE: Type, TEXT: Type, NUMBER: Hash, DATE: CalendarDays, CHECKBOX: Check,
  SELECT: List, MULTI_SELECT: ListChecks, STATUS: CircleDot, RELATION: Link2, URL: Link2, EMAIL: Mail,
};

function readStoredDatabaseViewId(databaseId: string) {
  try {
    return window.localStorage.getItem(`${databaseViewStorageKey}${databaseId}`);
  } catch {
    return null;
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function clampColumnWidth(value: number) {
  return Math.min(800, Math.max(120, Math.round(value)));
}

function widthsFromView(view: DatabaseView | null, properties: readonly Property[]) {
  const config = asRecord(view?.config);
  const storedWidths = asRecord(config?.columnWidths);
  return Object.fromEntries(properties.map((property, index) => {
    const width = storedWidths?.[property.id];
    return [property.id, clampColumnWidth(typeof width === "number" ? width : index === 0 ? 280 : 180)];
  }));
}

function defaultPropertyConfig(type: (typeof propertyTypes)[number]): unknown {
  if (type === "SELECT" || type === "MULTI_SELECT") return { options: [] };
  if (type === "NUMBER") return { format: "number" };
  if (type === "DATE") return { includeTime: false };
  if (type === "STATUS") {
    const group = (name: string, color: string, optionName: string) => ({
      id: crypto.randomUUID(),
      name,
      color,
      options: [{ id: crypto.randomUUID(), name: optionName, color }],
    });
    return { groups: [group("Nicht begonnen", "gray", "Nicht begonnen"), group("In Bearbeitung", "blue", "In Bearbeitung"), group("Erledigt", "green", "Erledigt")] };
  }
  return {};
}

function PropertyTypePicker({
  value,
  onChange,
  ariaLabel,
  className,
  types = propertyTypes,
}: {
  value: (typeof propertyTypes)[number];
  onChange: (type: (typeof propertyTypes)[number]) => void;
  ariaLabel: string;
  className: string;
  types?: readonly (typeof propertyTypes)[number][];
}) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(() => Math.max(0, types.indexOf(value)));
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const selectedIndex = Math.max(0, types.indexOf(value));
  const Icon = propertyTypeIcons[value] ?? Type;

  function focusOption(index: number) {
    const nextIndex = Math.max(0, Math.min(types.length - 1, index));
    setActiveIndex(nextIndex);
    const option = optionRefs.current[nextIndex];
    option?.focus();
    option?.scrollIntoView?.({ block: "nearest" });
  }

  function choose(type: (typeof propertyTypes)[number]) {
    onChange(type);
    setOpen(false);
  }

  return (
    <Popover open={open} onOpenChange={(nextOpen) => {
      setOpen(nextOpen);
      if (nextOpen) setActiveIndex(selectedIndex);
    }}>
      <PopoverTrigger asChild>
        <button
          aria-expanded={open}
          aria-haspopup="listbox"
          aria-label={ariaLabel}
          className={`database-property-type-trigger ${className}`}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              setActiveIndex(selectedIndex);
              setOpen(true);
            }
          }}
          title={propertyLabels[value]}
          type="button"
        >
          <Icon aria-hidden="true" className="database-property-type-icon" size={14} />
          <span className="database-property-type-label">{propertyLabels[value]}</span>
          <ChevronDown aria-hidden="true" className="database-property-type-chevron" size={12} />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        aria-label={ariaLabel}
        className="database-property-type-popover"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          optionRefs.current[selectedIndex]?.focus();
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") {
            event.preventDefault();
            focusOption(activeIndex + 1);
          } else if (event.key === "ArrowUp") {
            event.preventDefault();
            focusOption(activeIndex - 1);
          } else if (event.key === "Home") {
            event.preventDefault();
            focusOption(0);
          } else if (event.key === "End") {
            event.preventDefault();
            focusOption(types.length - 1);
          } else if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            choose(types[activeIndex]);
          } else if (event.key === "Escape") {
            event.preventDefault();
            setOpen(false);
          }
        }}
        role="listbox"
        side="bottom"
        sideOffset={4}
      >
        {types.map((type, index) => {
          const OptionIcon = propertyTypeIcons[type] ?? Type;
          return (
            <button
              aria-selected={value === type}
              className="database-property-type-option"
              data-active={activeIndex === index}
              key={type}
              onClick={() => choose(type)}
              onFocus={() => setActiveIndex(index)}
              ref={(element) => { optionRefs.current[index] = element; }}
              role="option"
              tabIndex={activeIndex === index ? 0 : -1}
              type="button"
            >
              <OptionIcon aria-hidden="true" className="database-property-type-option-icon" size={14} />
              <span>{propertyLabels[type]}</span>
              {value === type && <Check aria-hidden="true" className="database-property-type-check" size={14} />}
            </button>
          );
        })}
      </PopoverContent>
    </Popover>
  );
}

function PropertyValue({
  databaseId,
  property,
  row,
  readOnly = false,
  onSave,
  onSaveRelation,
  onUpdateConfig,
}: {
  databaseId: string;
  property: Property;
  row: RecordRow;
  readOnly?: boolean;
  onSave: (row: RecordRow, property: Property, value: unknown) => Promise<boolean>;
  onSaveRelation: (row: RecordRow, property: Property, next: DatabaseRelationPageData[], revision: number, affectedDatabaseId: string | null) => void;
  onUpdateConfig?: (config: unknown) => Promise<boolean>;
}) {
  const value = row.values[property.id];
  const savedValue = property.isTitle ? row.title : value === null || value === undefined ? "" : String(value);
  const [draft, setDraft] = useState(savedValue);
  useEffect(() => setDraft(savedValue), [savedValue]);
  if (readOnly) {
    const relationText = (row.relations?.[property.id] ?? []).map((item) => item.title).join(", ");
    const displayValue = property.type === "RELATION" ? relationText : property.type === "CHECKBOX" ? value === true ? "Ja" : "Nein" : savedValue;
    return <span className="database-cell-readonly">{displayValue || "–"}</span>;
  }
  const common = {
    className: "database-cell-input",
    "aria-label": `${property.name}: ${row.title}`,
    onBlur: () => {
      if (draft !== savedValue) void onSave(row, property, draft || null);
    },
  };

  if (property.isTitle) return (
    <div className="database-title-cell">
      <input {...common} onChange={(event) => setDraft(event.currentTarget.value)} onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }} value={draft} />
      <Link aria-label={`Seite öffnen: ${row.title}`} className="database-record-open" href={`/${row.pageId}`} title="Seite öffnen"><ExternalLink aria-hidden="true" size={14} /></Link>
    </div>
  );
  if (property.type === "RELATION") return <DatabaseRelationPopover
    databaseId={databaseId}
    disabled={!property.relation}
    expectedRevision={row.revision}
    onChange={(next, revision, affectedDatabaseId) => onSaveRelation(row, property, next, revision, affectedDatabaseId)}
    property={property}
    recordId={row.id}
    rowTitle={row.title}
    value={row.relations?.[property.id] ?? []}
  />;
  if (property.type === "CHECKBOX") {
    return <input aria-label={`${property.name}: ${row.title}`} checked={value === true} className="database-checkbox" onChange={(event) => void onSave(row, property, event.currentTarget.checked)} type="checkbox" />;
  }
  if (property.type === "SELECT" || property.type === "MULTI_SELECT" || property.type === "STATUS") {
    return <DatabasePropertyPopover
      onSelect={(nextValue) => onSave(row, property, nextValue)}
      onUpdateConfig={onUpdateConfig}
      property={property}
      rowTitle={row.title}
      value={value}
    />;
  }

  const type = property.type === "NUMBER" ? "number" : property.type === "DATE" ? "date" : property.type === "URL" ? "url" : property.type === "EMAIL" ? "email" : "text";
  return <input {...common} onChange={(event) => setDraft(event.currentTarget.value)} onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }} type={type} value={draft} />;
}

export function DatabaseRecordPropertyPanel({
  databaseId,
  databasePageId,
  databaseTitle,
  recordId,
  recordRevision,
  onRevisionChange,
  title,
  properties,
  initialValues,
  initialRelations,
  readOnly = false,
}: {
  databaseId: string;
  databasePageId: string;
  databaseTitle: string;
  recordId: string;
  recordRevision: number;
  onRevisionChange: (revision: number) => void;
  title: string;
  properties: Property[];
  initialValues: Record<string, unknown>;
  initialRelations?: Record<string, DatabaseRelationPageData[]>;
  readOnly?: boolean;
}) {
  const router = useRouter();
  const [revision, setRevision] = useState(recordRevision);
  const [values, setValues] = useState(initialValues);
  const [relations, setRelations] = useState<Record<string, DatabaseRelationPageData[]>>(initialRelations ?? {});
  const [propertyDefinitions, setPropertyDefinitions] = useState(properties);
  const [error, setError] = useState<string | null>(null);
  const row: RecordRow = { id: recordId, pageId: "", title, position: 0, revision, values, relations };

  useEffect(() => setRevision(recordRevision), [recordRevision]);
  useEffect(() => setValues(initialValues), [initialValues]);
  useEffect(() => { if (initialRelations) setRelations(initialRelations); }, [initialRelations]);
  useEffect(() => setPropertyDefinitions(properties), [properties]);

  async function updatePropertyConfig(property: Property, config: unknown) {
    setError(null);
    try {
      const response = await fetch(`/api/databases/${databaseId}/properties/${property.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ config, expectedRevision: property.revision }),
      });
      const result = asRecord(await response.json());
      if (!response.ok || !result || !asRecord(result.property)) {
        throw new Error(typeof result?.error === "string" ? result.error : "Property-Konfiguration konnte nicht gespeichert werden.");
      }
      const updated = result.property as Property;
      setPropertyDefinitions((current) => current.map((item) => item.id === property.id ? updated : item));
      window.dispatchEvent(new CustomEvent(databaseUpdatedEvent, { detail: databaseId }));
      return true;
    } catch (updateError) {
      setError(updateError instanceof Error ? updateError.message : "Property-Konfiguration konnte nicht gespeichert werden.");
      return false;
    }
  }

  async function saveValue(currentRow: RecordRow, property: Property, value: unknown) {
    setError(null);
    try {
      const response = await fetch(`/api/databases/${databaseId}/records/${recordId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expectedRevision: currentRow.revision, propertyId: property.id, value }),
      });
      const result = asRecord(await response.json());
      if (!response.ok) {
        throw new Error(typeof result?.error === "string" ? result.error : "Property konnte nicht gespeichert werden.");
      }
      if (!result || !Number.isSafeInteger(result.revision)) throw new Error("Serverantwort ist ungültig.");
      setRevision(result.revision as number);
      onRevisionChange(result.revision as number);
      setValues((current) => ({ ...current, [property.id]: value }));
      window.dispatchEvent(new CustomEvent(databaseUpdatedEvent, { detail: databaseId }));
      return true;
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Property konnte nicht gespeichert werden.");
      router.refresh();
      return false;
    }
  }

  function saveRelation(_row: RecordRow, property: Property, next: DatabaseRelationPageData[], nextRevision: number, affectedDatabaseId: string | null) {
    setRevision(nextRevision);
    onRevisionChange(nextRevision);
    setRelations((current) => ({ ...current, [property.id]: next }));
    window.dispatchEvent(new CustomEvent(databaseUpdatedEvent, { detail: databaseId }));
    if (affectedDatabaseId && affectedDatabaseId !== databaseId) window.dispatchEvent(new CustomEvent(databaseUpdatedEvent, { detail: affectedDatabaseId }));
  }

  const editableProperties = propertyDefinitions.filter((property) => !property.isTitle);
  if (editableProperties.length === 0) return null;
  return (
    <section aria-label="Datenbank-Properties" className="database-record-properties">
      <Link className="database-record-parent" href={`/${databasePageId}`}>{databaseTitle}</Link>
      <div className="database-record-property-list">
        {editableProperties.map((property) => (
          <div className="database-record-property" key={property.id}>
            <span>{property.name}</span>
            <PropertyValue databaseId={databaseId} property={property} row={row} readOnly={readOnly} onSave={saveValue} onSaveRelation={saveRelation} onUpdateConfig={(config) => updatePropertyConfig(property, config)} />
          </div>
        ))}
      </div>
      {error && <p className="database-error" role="alert">{error}</p>}
    </section>
  );
}

function defaultViewForDatabase(database: DatabaseTableData) {
  return [...database.views].sort((left, right) => left.position - right.position || left.id.localeCompare(right.id))[0] ?? null;
}

export function DatabaseTable({ database: initialDatabase, embedded = false, viewId, onViewChange, readOnly = false, commentUserId, canManageGrants = false }: {
  database: DatabaseTableData;
  embedded?: boolean;
  viewId?: string;
  onViewChange?: (viewId: string) => void;
  readOnly?: boolean;
  commentUserId?: string;
  canManageGrants?: boolean;
}) {
  const router = useRouter();
  const [title, setTitle] = useState(initialDatabase.title);
  const [savedTitle, setSavedTitle] = useState(initialDatabase.title);
  const [revision, setRevision] = useState(initialDatabase.revision);
  const [properties, setProperties] = useState(initialDatabase.properties);
  const [records, setRecords] = useState(initialDatabase.records);
  const [views, setViews] = useState(initialDatabase.views);
  const initialActiveView = initialDatabase.views.find((view) => view.id === viewId) ?? defaultViewForDatabase(initialDatabase);
  const [activeViewId, setActiveViewId] = useState(initialActiveView?.id ?? "");
  const activeView = views.find((view) => view.id === activeViewId) ?? defaultViewForDatabase({ ...initialDatabase, views });
  const initialTableView = activeView?.type === "TABLE" ? activeView : null;
  const tableViewRef = useRef<DatabaseView | null>(initialTableView);
  const savedViewsRef = useRef(new Map(initialDatabase.views.map((view) => [view.id, view])));
  const viewSaveQueueRef = useRef<Promise<boolean>>(Promise.resolve(true));
  const viewSaveGenerationRef = useRef(0);
  const pendingWidthsRef = useRef(new Map<string, Map<string, { width: number; sequence: number }>>());
  const widthSequenceRef = useRef(0);
  const [columnWidths, setColumnWidthsState] = useState<Record<string, number>>(() => widthsFromView(initialTableView, initialDatabase.properties));
  const columnWidthsRef = useRef(columnWidths);
  const [resizingPropertyId, setResizingPropertyId] = useState<string | null>(null);
  const resizeRef = useRef<ResizeState | null>(null);
  const [propertyFormOpen, setPropertyFormOpen] = useState(false);
  const [propertyName, setPropertyName] = useState("");
  const [propertyType, setPropertyType] = useState<(typeof propertyTypes)[number]>("TEXT");
  const [relationTargetQuery, setRelationTargetQuery] = useState("");
  const [relationTargets, setRelationTargets] = useState<Array<{ id: string; title: string }>>([]);
  const [relationTargetNextOffset, setRelationTargetNextOffset] = useState<number | null>(null);
  const [relationTargetId, setRelationTargetId] = useState<string | null>(null);
  const [relationTargetTitle, setRelationTargetTitle] = useState<string | null>(null);
  const [relationTargetLoading, setRelationTargetLoading] = useState(false);
  const [relationMultiple, setRelationMultiple] = useState(true);
  const [relationReciprocal, setRelationReciprocal] = useState(false);
  const [relationReciprocalMultiple, setRelationReciprocalMultiple] = useState(true);
  const [relationReciprocalName, setRelationReciprocalName] = useState("");
  const [busy, setBusy] = useState(false);
  const [deleteConfirmationOpen, setDeleteConfirmationOpen] = useState(false);
  const [propertyToDelete, setPropertyToDelete] = useState<Property | null>(null);
  const [pendingWrites, setPendingWrites] = useState(0);
  const pendingWritesRef = useRef(0);
  const [error, setError] = useState<string | null>(null);
  const focusPropertyAfterCreateRef = useRef<string | null>(null);
  const [queryTick, setQueryTick] = useState(0);
  const [queryLoading, setQueryLoading] = useState(false);
  const [queryMeta, setQueryMeta] = useState({ count: initialDatabase.filteredCount ?? initialDatabase.records.length, total: initialDatabase.totalCount ?? initialDatabase.records.length, warning: initialDatabase.queryWarning ?? null });
  const viewQuery = queryFromConfig(activeView?.config);
  const groupProperty = properties.find((property) => property.id === viewQuery.groupBy);
  const groups = recordGroups(records, groupProperty, viewQuery);

  function setColumnWidths(value: Record<string, number> | ((current: Record<string, number>) => Record<string, number>)) {
    const next = typeof value === "function" ? value(columnWidthsRef.current) : value;
    columnWidthsRef.current = next;
    setColumnWidthsState(next);
  }

  function displayedWidths(view: DatabaseView | null, currentProperties: Property[]) {
    const widths = widthsFromView(view, currentProperties);
    if (!view) return widths;
    for (const [propertyId, pending] of pendingWidthsRef.current.get(view.id) ?? []) {
      widths[propertyId] = pending.width;
    }
    const active = resizeRef.current;
    if (active?.viewId === view.id) widths[active.property.id] = columnWidthsRef.current[active.property.id];
    return widths;
  }

  useEffect(() => {
    if (!initialDatabase.queryViewId || !activeViewId) return;
    const controller = new AbortController();
    setQueryLoading(true);
    void fetch(`/api/databases/${initialDatabase.id}?viewId=${encodeURIComponent(activeViewId)}`, { cache: "no-store", signal: controller.signal }).then(async (response) => {
      if (!response.ok) throw new Error("Ansicht konnte nicht aktualisiert werden.");
      const payload = await response.json() as { database: DatabaseTableData };
      if (controller.signal.aborted) return;
      setRecords(payload.database.records);
      setProperties(payload.database.properties);
      setViews(payload.database.views);
      setQueryMeta({ count: payload.database.filteredCount ?? payload.database.records.length, total: payload.database.totalCount ?? payload.database.records.length, warning: payload.database.queryWarning ?? null });
    }).catch((reason: unknown) => { if (!controller.signal.aborted) { setError(reason instanceof Error ? reason.message : "Ansicht konnte nicht aktualisiert werden."); setRecords([]); } }).finally(() => { if (!controller.signal.aborted) setQueryLoading(false); });
    return () => controller.abort();
  }, [initialDatabase, activeViewId, activeView?.revision, queryTick]);

  useEffect(() => {
    const handleDatabaseUpdate = (event: Event) => {
      if (event instanceof CustomEvent && event.detail === initialDatabase.id) setQueryTick((current) => current + 1);
    };
    window.addEventListener(databaseUpdatedEvent, handleDatabaseUpdate);
    return () => window.removeEventListener(databaseUpdatedEvent, handleDatabaseUpdate);
  }, [initialDatabase.id]);

  useEffect(() => {
    if (!propertyFormOpen || propertyType !== "RELATION") return;
    const controller = new AbortController();
    setRelationTargetLoading(true);
    void fetch(`/api/databases/${initialDatabase.id}/relations?query=${encodeURIComponent(relationTargetQuery.trim())}`, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const body: unknown = await response.json();
        const result = asRecord(body);
        if (!response.ok || !result || !Array.isArray(result.databases)) throw new Error(typeof result?.error === "string" ? result.error : "Zieldatenbanken konnten nicht geladen werden.");
        if (controller.signal.aborted) return;
        const targets = result.databases.flatMap((item) => {
          const database = asRecord(item);
          return database && typeof database.id === "string" && typeof database.title === "string" ? [{ id: database.id, title: database.title }] : [];
        });
        setRelationTargets(targets);
        setRelationTargetNextOffset(typeof result.nextOffset === "number" ? result.nextOffset : null);
      })
      .catch((reason: unknown) => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "Zieldatenbanken konnten nicht geladen werden."); })
      .finally(() => { if (!controller.signal.aborted) setRelationTargetLoading(false); });
    return () => controller.abort();
  }, [initialDatabase.id, propertyFormOpen, propertyType, relationTargetQuery]);

  useEffect(() => {
    setTitle(initialDatabase.title);
    setSavedTitle(initialDatabase.title);
    setRevision(initialDatabase.revision);
    setProperties(initialDatabase.properties);
    if (!initialDatabase.queryViewId || initialDatabase.queryViewId === activeViewId) setRecords(initialDatabase.records);
    setViews(initialDatabase.views);
    setActiveViewId((current) => {
      if (viewId && initialDatabase.views.some((view) => view.id === viewId)) return viewId;
      if (!embedded) {
        const storedViewId = readStoredDatabaseViewId(initialDatabase.id);
        if (storedViewId && initialDatabase.views.some((view) => view.id === storedViewId)) return storedViewId;
      }
      if (initialDatabase.views.some((view) => view.id === current)) return current;
      return defaultViewForDatabase(initialDatabase)?.id ?? "";
    });
  }, [embedded, initialDatabase, viewId]);

  useEffect(() => {
    for (const view of views) {
      const saved = savedViewsRef.current.get(view.id);
      if (!saved || view.revision >= saved.revision) savedViewsRef.current.set(view.id, view);
    }
    const selectedView = views.find((view) => view.id === activeViewId) ?? null;
    const nextTableView = selectedView?.type === "TABLE" ? savedViewsRef.current.get(selectedView.id) ?? selectedView : null;
    tableViewRef.current = nextTableView;
    setColumnWidths(displayedWidths(nextTableView, properties));
  }, [activeViewId, properties, views]);

  function selectView(nextViewId: string) {
    if (nextViewId !== activeViewId) cancelColumnResize();
    if (initialDatabase.queryViewId && nextViewId !== activeViewId) setRecords([]);
    setActiveViewId(nextViewId);
    if (embedded) onViewChange?.(nextViewId);
    else {
      try {
        window.localStorage.setItem(`${databaseViewStorageKey}${initialDatabase.id}`, nextViewId);
      } catch {
        setError("Die gewählte Ansicht kann auf diesem Gerät nicht lokal gemerkt werden.");
      }
    }
  }

  function replaceViews(nextViews: DatabaseView[]) {
    const ordered = [...nextViews].sort((left, right) => left.position - right.position || left.id.localeCompare(right.id));
    const previousDefaultId = defaultViewForDatabase({ ...initialDatabase, views })?.id;
    const nextDefaultId = defaultViewForDatabase({ ...initialDatabase, views: ordered })?.id;
    setViews(ordered);
    if (!embedded && nextDefaultId && previousDefaultId !== nextDefaultId) {
      setActiveViewId(nextDefaultId);
      try {
        window.localStorage.setItem(`${databaseViewStorageKey}${initialDatabase.id}`, nextDefaultId);
      } catch {
        setError("Die Standardansicht kann auf diesem Gerät nicht lokal gemerkt werden.");
      }
    } else if (!ordered.some((view) => view.id === activeViewId) && nextDefaultId) {
      setActiveViewId(nextDefaultId);
      if (embedded) onViewChange?.(nextDefaultId);
      else {
        try {
          window.localStorage.setItem(`${databaseViewStorageKey}${initialDatabase.id}`, nextDefaultId);
        } catch {
          setError("Die Standardansicht kann auf diesem Gerät nicht lokal gemerkt werden.");
        }
      }
    }
  }

  async function request(url: string, method: string, body?: unknown) {
    if (readOnly && method !== "GET") throw new Error("Diese Datenbank ist nur lesbar.");
    const writing = method !== "GET";
    if (writing) {
      pendingWritesRef.current += 1;
      setPendingWrites(pendingWritesRef.current);
    }
    try {
      const response = await fetch(url, {
        method,
        headers: body === undefined ? undefined : { "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const result: unknown = await response.json();
      if (!response.ok) {
        const message = asRecord(result)?.error;
        throw new Error(typeof message === "string" ? message : "Änderung konnte nicht gespeichert werden.");
      }
      if (writing) window.dispatchEvent(new CustomEvent(databaseUpdatedEvent, { detail: initialDatabase.id }));
      return result;
    } finally {
      if (writing) {
        pendingWritesRef.current -= 1;
        setPendingWrites(pendingWritesRef.current);
      }
    }
  }

  async function saveRecordValue(row: RecordRow, property: Property, value: unknown) {
    setError(null);
    try {
      const result = asRecord(await request(`/api/databases/${initialDatabase.id}/records/${row.id}`, "PATCH", {
        expectedRevision: row.revision,
        propertyId: property.id,
        value,
      }));
      if (!result || !Number.isSafeInteger(result.revision)) throw new Error("Serverantwort ist ungültig.");
      setRecords((current) => current.map((item) => item.id !== row.id ? item : {
        ...item,
        title: property.isTitle && typeof value === "string" ? value : item.title,
        revision: result.revision as number,
        values: { ...item.values, [property.id]: value },
      }));
      return true;
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Änderung konnte nicht gespeichert werden.");
      if (saveError instanceof Error && saveError.message.includes("zwischenzeitlich")) router.refresh();
      return false;
    }
  }

  function saveRecordRelation(row: RecordRow, property: Property, next: DatabaseRelationPageData[], nextRevision: number, affectedDatabaseId: string | null) {
    setRecords((current) => current.map((item) => item.id === row.id ? {
      ...item,
      revision: nextRevision,
      relations: { ...(item.relations ?? {}), [property.id]: next },
    } : item));
    window.dispatchEvent(new CustomEvent(databaseUpdatedEvent, { detail: initialDatabase.id }));
    if (affectedDatabaseId && affectedDatabaseId !== initialDatabase.id) window.dispatchEvent(new CustomEvent(databaseUpdatedEvent, { detail: affectedDatabaseId }));
  }

  async function saveDatabaseTitle() {
    const nextTitle = title.trim();
    if (!nextTitle || nextTitle === savedTitle) return;
    try {
      const result = asRecord(await request(`/api/databases/${initialDatabase.id}`, "PATCH", { title: nextTitle, expectedRevision: revision }));
      if (!result || typeof result.title !== "string" || !Number.isSafeInteger(result.revision)) throw new Error("Serverantwort ist ungültig.");
      setTitle(result.title);
      setSavedTitle(result.title);
      setRevision(result.revision as number);
      router.refresh();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Datenbanktitel konnte nicht gespeichert werden.");
      router.refresh();
    }
  }

  async function addRecord(calendar?: { date?: string; groupId?: string; title: string }) {
    setBusy(true);
    setError(null);
    try {
      const result = asRecord(await request(calendar && activeView ? `/api/databases/${initialDatabase.id}/views/${activeView.id}/records` : `/api/databases/${initialDatabase.id}/records`, "POST", calendar && activeView ? { ...calendar, ...(calendar.groupId === undefined ? {} : { grouped: true }), expectedViewRevision: activeView.revision } : undefined));
      const record = asRecord(result?.record);
      if (!record || typeof record.recordId !== "string" || typeof record.pageId !== "string") throw new Error("Serverantwort ist ungültig.");
      setRecords((current) => [...current, {
        id: record.recordId as string,
        pageId: record.pageId as string,
        title: typeof record.title === "string" ? record.title : "Unbenannte Seite",
        position: typeof record.position === "number" ? record.position : current.length,
        revision: typeof record.revision === "number" ? record.revision : 0,
        values: asRecord(record.values) ?? Object.fromEntries(properties.filter((property) => property.isTitle).map((property) => [property.id, record.title])),
      }]);
      if (calendar && activeView) setViews((current) => current.map((view) => view.id === activeView.id ? { ...view, revision: view.revision + 1 } : view));
      return true;
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : "Eintrag konnte nicht erstellt werden.");
      if (calendar) router.refresh();
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function addBoardRecord(groupId: string, titleInput: string) {
    if (!activeView || activeView.type !== "BOARD") return false;
    setBusy(true);
    setError(null);
    try {
      const result = asRecord(await request(`/api/databases/${initialDatabase.id}/views/${activeView.id}/records`, "POST", {
        expectedViewRevision: activeView.revision,
        groupId,
        title: titleInput,
      }));
      const record = asRecord(result?.record);
      const view = asRecord(result?.view);
      const values = asRecord(record?.values);
      if (!record || typeof record.id !== "string" || typeof record.pageId !== "string" || typeof record.title !== "string" ||
        !Number.isSafeInteger(record.position) || !Number.isSafeInteger(record.revision) || !view || !Number.isSafeInteger(view.revision)) {
        throw new Error("Serverantwort für die neue Karte ist ungültig.");
      }
      setRecords((current) => [...current, {
        id: record.id as string,
        pageId: record.pageId as string,
        title: record.title as string,
        position: record.position as number,
        revision: record.revision as number,
        values: values ?? {},
      }]);
      setViews((current) => current.map((item) => item.id === view.id ? view as unknown as DatabaseView : item));
      return true;
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : "Karte konnte nicht erstellt werden.");
      if (createError instanceof Error && createError.message.includes("zwischenzeitlich")) router.refresh();
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function moveBoardRecord(record: RecordRow, targetGroupId: string, beforeRecordId?: string | null) {
    if (!activeView || activeView.type !== "BOARD") return false;
    setError(null);
    try {
      const result = asRecord(await request(`/api/databases/${initialDatabase.id}/views/${activeView.id}/records/${record.id}/move`, "POST", {
        expectedViewRevision: activeView.revision,
        expectedRecordRevision: record.revision,
        targetGroupId,
        beforeRecordId: beforeRecordId ?? null,
      }));
      const view = asRecord(result?.view);
      if (!result || !view || typeof view.id !== "string" || !Number.isSafeInteger(view.revision) || !Number.isSafeInteger(result.recordRevision)) {
        throw new Error("Serverantwort für die Kartenverschiebung ist ungültig.");
      }
      const recordRevision = result.recordRevision as number;
      const config = asRecord(activeView.config);
      const groupBy = typeof config?.groupBy === "string" ? config.groupBy : null;
      setRecords((current) => current.map((item) => {
        if (item.id !== record.id) return item;
        const values = { ...item.values };
        if (groupBy) {
          if (targetGroupId === "unassigned") delete values[groupBy];
          else values[groupBy] = targetGroupId;
        }
        return { ...item, values, revision: recordRevision };
      }));
      setViews((current) => current.map((item) => item.id === view.id ? view as unknown as DatabaseView : item));
      return true;
    } catch (moveError) {
      setError(moveError instanceof Error ? moveError.message : "Karte konnte nicht verschoben werden.");
      if (moveError instanceof Error && moveError.message.includes("zwischenzeitlich")) router.refresh();
      return false;
    }
  }

  async function addProperty(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = propertyName.trim();
    if (!name) return;
    if (propertyType === "RELATION" && !relationTargetId) {
      setError("Bitte eine Zieldatenbank auswählen.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (propertyType === "RELATION") {
        const result = asRecord(await request(`/api/databases/${initialDatabase.id}/relations`, "POST", {
          name,
          targetDatabaseId: relationTargetId,
          sourceMultiple: relationMultiple,
          reciprocal: relationReciprocal,
          reciprocalMultiple: relationReciprocalMultiple,
          ...(relationReciprocal ? { reciprocalName: relationReciprocalName } : {}),
        }));
        const relation = asRecord(result?.relation);
        const sourceProperty = asRecord(relation?.sourceProperty);
        const targetProperty = asRecord(relation?.targetProperty);
        if (!sourceProperty || typeof sourceProperty.id !== "string") throw new Error("Serverantwort für Relation ist ungültig.");
        setProperties((current) => [...current, sourceProperty as unknown as Property]);
        setColumnWidths((current) => ({ ...current, [sourceProperty.id as string]: 180 }));
        advanceTableViewRevision((config) => ({
          ...config,
          columnOrder: [...(Array.isArray(config.columnOrder) ? config.columnOrder : []), sourceProperty.id as string],
          visiblePropertyIds: [...(Array.isArray(config.visiblePropertyIds) ? config.visiblePropertyIds : []), sourceProperty.id as string],
          columnWidths: { ...(asRecord(config.columnWidths) ?? {}), [sourceProperty.id as string]: 180 },
        }));
        const affectedDatabaseId = targetProperty && typeof relation?.targetDatabaseId === "string" ? relation.targetDatabaseId : null;
        if (affectedDatabaseId && affectedDatabaseId !== initialDatabase.id) window.dispatchEvent(new CustomEvent(databaseUpdatedEvent, { detail: affectedDatabaseId }));
        focusPropertyAfterCreateRef.current = sourceProperty.id;
        setPropertyName("");
        setPropertyType("TEXT");
        setRelationTargetQuery("");
        setRelationTargetId(null);
        setRelationTargetTitle(null);
        setRelationMultiple(true);
        setRelationReciprocal(false);
        setRelationReciprocalMultiple(true);
        setRelationReciprocalName("");
        setPropertyFormOpen(false);
        router.refresh();
        return;
      }
      const config = defaultPropertyConfig(propertyType);
      const result = asRecord(await request(`/api/databases/${initialDatabase.id}/properties`, "POST", { name, type: propertyType, config }));
      const property = asRecord(result?.property);
      if (!property || typeof property.id !== "string") throw new Error("Serverantwort ist ungültig.");
      setProperties((current) => [...current, property as unknown as Property]);
      setColumnWidths((current) => ({ ...current, [property.id as string]: 180 }));
      advanceTableViewRevision((config) => ({
        ...config,
        columnOrder: [...(Array.isArray(config.columnOrder) ? config.columnOrder : []), property.id as string],
        visiblePropertyIds: [...(Array.isArray(config.visiblePropertyIds) ? config.visiblePropertyIds : []), property.id as string],
        columnWidths: { ...(asRecord(config.columnWidths) ?? {}), [property.id as string]: 180 },
      }));
      focusPropertyAfterCreateRef.current = property.id as string;
      setPropertyName("");
      setPropertyType("TEXT");
      setPropertyFormOpen(false);
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : "Property konnte nicht erstellt werden.");
    } finally {
      setBusy(false);
    }
  }

  async function loadMoreRelationDatabases() {
    if (relationTargetNextOffset === null || relationTargetLoading) return;
    setRelationTargetLoading(true);
    try {
      const params = new URLSearchParams({ query: relationTargetQuery.trim(), offset: String(relationTargetNextOffset) });
      const response = await fetch(`/api/databases/${initialDatabase.id}/relations?${params}`, { cache: "no-store" });
      const body: unknown = await response.json();
      const result = asRecord(body);
      if (!response.ok || !result || !Array.isArray(result.databases)) throw new Error(typeof result?.error === "string" ? result.error : "Weitere Datenbanken konnten nicht geladen werden.");
      const targets = result.databases.flatMap((item) => {
        const database = asRecord(item);
        return database && typeof database.id === "string" && typeof database.title === "string" ? [{ id: database.id, title: database.title }] : [];
      });
      setRelationTargets((current) => [...current, ...targets.filter((target) => !current.some((item) => item.id === target.id))]);
      setRelationTargetNextOffset(typeof result.nextOffset === "number" ? result.nextOffset : null);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Weitere Datenbanken konnten nicht geladen werden.");
    } finally {
      setRelationTargetLoading(false);
    }
  }

  async function renameProperty(property: Property, name: string) {
    const nextName = name.trim();
    if (!nextName || nextName === property.name) return;
    try {
      const result = asRecord(await request(`/api/databases/${initialDatabase.id}/properties/${property.id}`, "PATCH", {
        name: nextName,
        expectedRevision: property.revision,
      }));
      const updated = asRecord(result?.property);
      if (!updated || typeof updated.id !== "string") throw new Error("Serverantwort ist ungültig.");
      setProperties((current) => current.map((item) => item.id === property.id ? updated as unknown as Property : item));
      if (property.relation?.targetDatabaseId && property.relation.targetDatabaseId !== initialDatabase.id) {
        window.dispatchEvent(new CustomEvent(databaseUpdatedEvent, { detail: property.relation.targetDatabaseId }));
      }
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Property konnte nicht umbenannt werden.");
    }
  }

  async function updatePropertyConfig(property: Property, config: unknown) {
    setError(null);
    try {
      const result = asRecord(await request(`/api/databases/${initialDatabase.id}/properties/${property.id}`, "PATCH", {
        config,
        expectedRevision: property.revision,
      }));
      const updated = asRecord(result?.property);
      if (!updated || typeof updated.id !== "string") throw new Error("Serverantwort ist ungültig.");
      setProperties((current) => current.map((item) => item.id === property.id ? updated as unknown as Property : item));
      router.refresh();
      return true;
    } catch (updateError) {
      setError(updateError instanceof Error ? updateError.message : "Property-Konfiguration konnte nicht gespeichert werden.");
      return false;
    }
  }

  async function saveTableViewConfig(updateConfig: (config: Record<string, unknown>) => Record<string, unknown>) {
    const targetView = tableViewRef.current;
    if (!targetView) return false;
    const generation = viewSaveGenerationRef.current;
    const save = async () => {
      if (generation !== viewSaveGenerationRef.current) return false;
      const currentView = savedViewsRef.current.get(targetView.id) ?? targetView;
      setError(null);
      try {
        const currentConfig = asRecord(currentView.config) ?? {};
        const nextConfig = updateConfig(currentConfig);
        const result = asRecord(await request(`/api/databases/${initialDatabase.id}/views/${currentView.id}`, "PATCH", {
          expectedRevision: currentView.revision,
          config: nextConfig,
        }));
        const updated = asRecord(result?.view);
        if (!updated || updated.id !== targetView.id || !Number.isSafeInteger(updated.revision)) throw new Error("Serverantwort ist ungültig.");
        const nextView = updated as unknown as DatabaseView;
        const latestView = savedViewsRef.current.get(nextView.id);
        if (!latestView || nextView.revision >= latestView.revision) savedViewsRef.current.set(nextView.id, nextView);
        if (tableViewRef.current?.id === nextView.id) {
          tableViewRef.current = savedViewsRef.current.get(nextView.id) ?? nextView;
          setColumnWidths(displayedWidths(tableViewRef.current, properties));
        }
        setViews((current) => current.map((view) => view.id === nextView.id && view.revision <= nextView.revision ? nextView : view));
        return true;
      } catch (saveError) {
        viewSaveGenerationRef.current += 1;
        setError(saveError instanceof Error ? saveError.message : "Ansicht konnte nicht gespeichert werden.");
        router.refresh();
        return false;
      }
    };
    const queuedSave = viewSaveQueueRef.current.then(save);
    viewSaveQueueRef.current = queuedSave;
    return queuedSave;
  }

  async function saveActiveViewConfig(config: Record<string, unknown>) {
    if (!activeView) return false;
    setError(null);
    try {
      const result = asRecord(await request(`/api/databases/${initialDatabase.id}/views/${activeView.id}`, "PATCH", {
        expectedRevision: activeView.revision,
        config,
      }));
      const updated = asRecord(result?.view);
      if (!updated || typeof updated.id !== "string" || !Number.isSafeInteger(updated.revision)) throw new Error("Serverantwort ist ungültig.");
      const nextView = updated as unknown as DatabaseView;
      setViews((current) => current.map((view) => view.id === nextView.id ? nextView : view));
      if (activeView.type === "GALLERY") router.refresh();
      return true;
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Ansicht konnte nicht gespeichert werden.");
      router.refresh();
      return false;
    }
  }

  async function saveColumnWidth(propertyId: string, width: number) {
    const viewId = tableViewRef.current?.id;
    if (!viewId) return false;
    const pending = pendingWidthsRef.current.get(viewId) ?? new Map();
    const sequence = ++widthSequenceRef.current;
    pending.set(propertyId, { width, sequence });
    pendingWidthsRef.current.set(viewId, pending);
    const saved = await saveTableViewConfig((config) => ({
      ...config,
      columnWidths: { ...(asRecord(config.columnWidths) ?? {}), [propertyId]: width },
    }));
    if (pending.get(propertyId)?.sequence === sequence) pending.delete(propertyId);
    if (pending.size === 0) pendingWidthsRef.current.delete(viewId);
    if (tableViewRef.current?.id === viewId) setColumnWidths(displayedWidths(tableViewRef.current, properties));
    return saved;
  }

  function cancelColumnResize() {
    const active = resizeRef.current;
    if (!active) return;
    resizeRef.current = null;
    active.fallbackCleanup?.();
    setResizingPropertyId(null);
    setColumnWidths((current) => ({ ...current, [active.property.id]: active.startWidth }));
    try {
      if (typeof active.target.hasPointerCapture === "function" && typeof active.target.releasePointerCapture === "function" &&
        active.target.hasPointerCapture(active.pointerId)) {
        active.target.releasePointerCapture(active.pointerId);
      }
    } catch {
      return;
    }
  }

  function advanceTableViewRevision(updateConfig?: (config: Record<string, unknown>) => Record<string, unknown>) {
    const current = tableViewRef.current;
    if (!current) return;
    const currentConfig = asRecord(current.config) ?? {};
    const next = {
      ...current,
      revision: current.revision + 1,
      ...(updateConfig ? { config: updateConfig(currentConfig) } : {}),
    };
    tableViewRef.current = next;
    savedViewsRef.current.set(next.id, next);
    setViews((current) => current.map((view) => view.id === next.id ? next : view));
  }

  function beginColumnResize(event: React.PointerEvent<HTMLElement>, property: Property) {
    if (event.button !== 0 && event.pointerType === "mouse") return;
    event.preventDefault();
    event.stopPropagation();
    resizeRef.current = {
      pointerId: event.pointerId,
      viewId: tableViewRef.current?.id ?? "",
      property,
      startX: event.clientX,
      startWidth: columnWidthsRef.current[property.id] ?? (property.isTitle ? 280 : 180),
      target: event.currentTarget,
    };
    let captured = false;
    try {
      if (typeof event.currentTarget.setPointerCapture === "function") {
        event.currentTarget.setPointerCapture(event.pointerId);
        captured = true;
      }
    } catch {
      captured = false;
    }
    if (!captured) {
      const move = (pointerEvent: PointerEvent) => moveColumnResize(pointerEvent);
      const up = (pointerEvent: PointerEvent) => endColumnResize(pointerEvent, true);
      const cancel = (pointerEvent: PointerEvent) => endColumnResize(pointerEvent, false);
      window.addEventListener("pointermove", move, { passive: false });
      window.addEventListener("pointerup", up);
      window.addEventListener("pointercancel", cancel);
      resizeRef.current.fallbackCleanup = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        window.removeEventListener("pointercancel", cancel);
      };
    }
    setResizingPropertyId(property.id);
  }

  function moveColumnResize(event: ResizePointerEvent) {
    const active = resizeRef.current;
    if (!active || active.pointerId !== event.pointerId) return;
    event.preventDefault();
    const nextWidth = clampColumnWidth(active.startWidth + event.clientX - active.startX);
    setColumnWidths((current) => ({ ...current, [active.property.id]: nextWidth }));
  }

  function endColumnResize(event: ResizePointerEvent, commit: boolean) {
    const active = resizeRef.current;
    if (!active || active.pointerId !== event.pointerId) return;
    const nextWidth = clampColumnWidth(active.startWidth + event.clientX - active.startX);
    const nextWidths = { ...columnWidthsRef.current, [active.property.id]: nextWidth };
    resizeRef.current = null;
    active.fallbackCleanup?.();
    setResizingPropertyId(null);
    if (!commit) {
      setColumnWidths((current) => ({ ...current, [active.property.id]: active.startWidth }));
      return;
    }
    setColumnWidths(nextWidths);
    void saveColumnWidth(active.property.id, nextWidth);
  }

  function resizeColumnByKeyboard(property: Property, amount: number) {
    const nextWidths = {
      ...columnWidthsRef.current,
      [property.id]: clampColumnWidth((columnWidthsRef.current[property.id] ?? (property.isTitle ? 280 : 180)) + amount),
    };
    setColumnWidths(nextWidths);
    void saveColumnWidth(property.id, nextWidths[property.id]);
  }

  async function changePropertyType(property: Property, type: (typeof propertyTypes)[number]) {
    if (property.type === type) return;
    if (type === "RELATION" || property.type === "RELATION") {
      setError("Relationstypen werden über die Relationskonfiguration erstellt und können nicht in skalare Properties umgewandelt werden.");
      return;
    }
    setError(null);
    try {
      const result = asRecord(await request(`/api/databases/${initialDatabase.id}/properties/${property.id}`, "PATCH", {
        type,
        config: defaultPropertyConfig(type),
        expectedRevision: property.revision,
      }));
      const updated = asRecord(result?.property);
      if (!updated || typeof updated.id !== "string") throw new Error("Serverantwort ist ungültig.");
      setProperties((current) => current.map((item) => item.id === property.id ? updated as unknown as Property : item));
      router.refresh();
    } catch (updateError) {
      setError(updateError instanceof Error ? updateError.message : "Property-Typ konnte nicht geändert werden.");
    }
  }

  async function deleteProperty(property: Property) {
    if (readOnly || property.isTitle) return;
    try {
      const result = asRecord(await request(`/api/databases/${initialDatabase.id}/properties/${property.id}`, "DELETE", { expectedRevision: property.revision }));
      if (typeof result?.affectedDatabaseId === "string" && result.affectedDatabaseId !== initialDatabase.id) {
        window.dispatchEvent(new CustomEvent(databaseUpdatedEvent, { detail: result.affectedDatabaseId }));
      }
      setProperties((current) => current.filter((item) => item.id !== property.id));
      advanceTableViewRevision((config) => {
        const columnOrder = Array.isArray(config.columnOrder) ? config.columnOrder.filter((id) => id !== property.id) : [];
        const visiblePropertyIds = Array.isArray(config.visiblePropertyIds) ? config.visiblePropertyIds.filter((id) => id !== property.id) : [];
        const columnWidths = { ...(asRecord(config.columnWidths) ?? {}) };
        delete columnWidths[property.id];
        return { ...config, columnOrder, visiblePropertyIds, columnWidths };
      });
      setColumnWidths((current) => {
        const next = { ...current };
        delete next[property.id];
        return next;
      });
      router.refresh();
      setRecords((current) => current.map((row) => {
        const values = { ...row.values };
        delete values[property.id];
        return { ...row, values };
      }));
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : "Property konnte nicht gelöscht werden.");
    }
  }

  async function moveProperty(index: number, offset: -1 | 1) {
    const target = index + offset;
    if (target <= 0 || target >= properties.length) return;
    const next = [...properties];
    [next[index], next[target]] = [next[target], next[index]];
    setProperties(next);
    try {
      await request(`/api/databases/${initialDatabase.id}/properties`, "PATCH", { propertyIds: next.map((property) => property.id) });
      advanceTableViewRevision((config) => ({ ...config, columnOrder: next.map((property) => property.id) }));
      router.refresh();
    } catch (moveError) {
      setProperties(properties);
      setError(moveError instanceof Error ? moveError.message : "Spaltenreihenfolge konnte nicht gespeichert werden.");
    }
  }

  async function deleteDatabasePage() {
    if (embedded || readOnly || busy || pendingWritesRef.current > 0 || title.trim() !== savedTitle) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/pages/${initialDatabase.pageId}`, { method: "DELETE" });
      const result = asRecord(await response.json());
      if (!response.ok) {
        setError(typeof result?.error === "string" ? result.error : "Datenbankseite konnte nicht gelöscht werden.");
        return;
      }
      router.push("/");
      router.refresh();
    } catch {
      setError("Keine Verbindung zur Datenbank. Die Datenbankseite wurde nicht gelöscht.");
    } finally {
      setBusy(false);
    }
  }

  const tableWidth = properties.reduce((total, property) => total + (columnWidths[property.id] ?? (property.isTitle ? 280 : 180)), 0) + 44;

  return (
    <section className={`database-page${embedded ? " database-page-embedded" : ""}`} aria-label={`Datenbank ${title}`} data-read-only={readOnly || undefined}>
      {!embedded && <ConfirmationDialog
        confirmLabel="In den Papierkorb"
        description={`„${title}“ und alle Unterseiten werden in den Papierkorb verschoben.`}
        destructive
        onCancel={() => setDeleteConfirmationOpen(false)}
        onConfirm={() => { setDeleteConfirmationOpen(false); void deleteDatabasePage(); }}
        open={deleteConfirmationOpen}
        title="Datenbank in den Papierkorb verschieben?"
      />}
      <ConfirmationDialog
        confirmLabel="Property löschen"
        description={propertyToDelete?.type === "RELATION" && propertyToDelete.relation?.reciprocalPropertyId
          ? `Relation „${propertyToDelete.name}“ und die Gegenproperty „${propertyToDelete.relation.reciprocalPropertyName ?? "Relation"}“ samt Verknüpfungen löschen?`
          : `Property „${propertyToDelete?.name ?? ""}“ und alle zugehörigen Werte löschen?`}
        destructive
        onCancel={() => setPropertyToDelete(null)}
        onConfirm={() => { if (propertyToDelete) { const property = propertyToDelete; setPropertyToDelete(null); void deleteProperty(property); } }}
        open={propertyToDelete !== null}
        title="Property löschen?"
      />
      <header className={`database-heading${embedded ? " database-heading-embedded" : ""}`}>
        <div>
          {embedded ? <Link className="database-embedded-title" href={`/${initialDatabase.pageId}`}>{title}</Link> : (
            <>
              <p className="database-kicker">Datenbank</p>
              <input aria-label="Datenbanktitel" className="database-title-input" maxLength={160} readOnly={readOnly} onBlur={() => { if (!readOnly) void saveDatabaseTitle(); }} onChange={(event) => setTitle(event.currentTarget.value)} onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }} value={title} />
            </>
          )}
        </div>
        <div className="database-toolbar">
          {activeView?.type === "TABLE" && <button className="database-action" disabled={readOnly || busy} onClick={() => void addRecord()} type="button"><Plus aria-hidden="true" size={15} /> Neuer Eintrag</button>}
          {!embedded && commentUserId && <PageComments pageId={initialDatabase.pageId} userId={commentUserId} readOnly={readOnly} />}
          {!embedded && canManageGrants && <PageShareControl pageId={initialDatabase.pageId} />}
          {!embedded && <button aria-label="Datenbankseite in den Papierkorb verschieben" className="icon-button" disabled={readOnly || busy || pendingWrites > 0 || title.trim() !== savedTitle} onClick={() => setDeleteConfirmationOpen(true)} title={pendingWrites > 0 || title.trim() !== savedTitle ? "Erst Änderungen speichern" : "In den Papierkorb verschieben"} type="button"><Trash2 aria-hidden="true" size={16} /></button>}
        </div>
      </header>
      {error && <p className="database-error" role="alert">{error}</p>}
      <DatabaseViewTabs
        activeViewId={activeView?.id ?? ""}
        databaseId={initialDatabase.id}
        onError={setError}
        onSelect={selectView}
        onViewsChange={replaceViews}
        views={views}
        readOnly={readOnly}
      />
      {activeView && !readOnly && <DatabaseQueryToolbar key={activeView.id} view={activeView} properties={properties} count={initialDatabase.queryViewId ? queryMeta.count : records.length} total={initialDatabase.queryViewId ? queryMeta.total : initialDatabase.records.length} warning={queryMeta.warning} onSave={saveActiveViewConfig} />}
      {queryMeta.warning && <p className="database-error" role="alert">{queryMeta.warning}</p>}
      {queryLoading && <p className="database-query-loading" role="status">Ansicht wird aktualisiert …</p>}
      <div aria-busy={queryLoading} aria-labelledby={activeView ? `database-view-tab-${activeView.id}` : undefined} className="database-view-panel" id={activeView ? `database-view-panel-${activeView.id}` : undefined} role="tabpanel">
      {activeView?.type === "CALENDAR" && <DatabaseCalendar readOnly={readOnly} busy={busy} key={activeView.id} view={activeView} properties={properties} records={records} onCreate={(date, title) => addRecord({ date, title })} onDateChange={(row, date) => {
        const config = asRecord(activeView.config);
        const property = properties.find((item) => item.id === config?.datePropertyId && item.type === "DATE");
        return property ? saveRecordValue(row, property, date) : Promise.resolve(false);
      }} onUpdateConfig={saveActiveViewConfig} />}
      {activeView?.type === "GALLERY" && <DatabaseGallery readOnly={readOnly} busy={busy} key={activeView.id} view={activeView} properties={properties} records={records} onCreate={async (groupId) => { await addRecord(groupId ? { groupId, title: "Unbenannte Seite" } : undefined); }} onUpdateConfig={saveActiveViewConfig} />}
      {activeView?.type === "BOARD" && <DatabaseBoard
        readOnly={readOnly}
        busy={busy}
        onCreate={addBoardRecord}
        onMove={moveBoardRecord}
        onUpdateConfig={saveActiveViewConfig}
        properties={properties}
        records={records}
        view={activeView}
      />}
      {activeView?.type === "TABLE" && <div
        className="database-table-scroll"
        data-resizing={resizingPropertyId !== null}
        onKeyDownCapture={(event) => {
          if (event.key === "Escape" && resizeRef.current) {
            event.preventDefault();
            cancelColumnResize();
          }
        }}
      >
        <table className="database-table" style={{ width: `${tableWidth}px` }}>
          <thead><tr>
            {properties.map((property, index) => {
              const PropertyIcon = propertyTypeIcons[property.type] ?? Type;
              return (
              <th data-property-id={property.id} key={property.id} scope="col" style={{ width: `${columnWidths[property.id] ?? (property.isTitle ? 280 : 180)}px` }}>
                <div className="database-column-heading">
                  <PropertyIcon aria-hidden="true" className="database-column-property-icon" size={14} />
                    <input aria-label={`${property.name} umbenennen`} className="database-column-name" disabled={readOnly} maxLength={80} onBlur={(event) => { if (!readOnly) void renameProperty(property, event.currentTarget.value); }} defaultValue={property.name} />
                    {!readOnly && !property.isTitle && property.type !== "RELATION" && (
                    <PropertyTypePicker ariaLabel={`${property.name} Typ`} className="database-column-type-picker" onChange={(type) => void changePropertyType(property, type)} types={propertyTypes.filter((type) => type !== "RELATION")} value={property.type as (typeof propertyTypes)[number]} />
                  )}
                  {!property.isTitle && property.type === "RELATION" && <span className="database-column-type-label">Relation</span>}
                  {!readOnly && !property.isTitle && <div className="database-column-actions">
                    {(property.type === "SELECT" || property.type === "MULTI_SELECT" || property.type === "STATUS") && <DatabasePropertyPopover mode="manage" onUpdateConfig={(config) => updatePropertyConfig(property, config)} property={property} rowTitle="" value={null} />}
                    {property.type === "RELATION" && property.relation && <DatabaseRelationSettings databaseId={initialDatabase.id} onUpdated={(updated) => setProperties((current) => current.map((item) => item.id === property.id ? { ...item, ...updated } : item))} property={property as Property & { relation: NonNullable<Property["relation"]> }} />}
                    <button aria-label={`${property.name} nach links verschieben`} className="icon-button" disabled={index <= 1} onClick={() => void moveProperty(index, -1)} title="Nach links" type="button"><ArrowLeft aria-hidden="true" size={13} /></button>
                    <button aria-label={`${property.name} nach rechts verschieben`} className="icon-button" disabled={index === properties.length - 1} onClick={() => void moveProperty(index, 1)} title="Nach rechts" type="button"><ArrowRight aria-hidden="true" size={13} /></button>
                    <button aria-label={`${property.name} löschen`} className="icon-button" onClick={() => setPropertyToDelete(property)} title="Property löschen" type="button"><Trash2 aria-hidden="true" size={13} /></button>
                  </div>}
                </div>
                <div
                  aria-label={`Breite der Spalte ${property.name} ändern`}
                  aria-orientation="vertical"
                  aria-valuemax={800}
                  aria-valuemin={120}
                  aria-valuenow={columnWidths[property.id] ?? (property.isTitle ? 280 : 180)}
                  aria-disabled={readOnly || undefined}
                  className="database-column-resize-handle"
                  data-resizing={resizingPropertyId === property.id}
                  onKeyDown={(event) => {
                    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
                      event.preventDefault();
                      resizeColumnByKeyboard(property, event.key === "ArrowRight" ? 12 : -12);
                    } else if (event.key === "Home") {
                      event.preventDefault();
                      resizeColumnByKeyboard(property, 120 - (columnWidthsRef.current[property.id] ?? (property.isTitle ? 280 : 180)));
                    } else if (event.key === "End") {
                      event.preventDefault();
                      resizeColumnByKeyboard(property, 800 - (columnWidthsRef.current[property.id] ?? (property.isTitle ? 280 : 180)));
                    } else if (event.key === "Escape") {
                      event.preventDefault();
                      cancelColumnResize();
                    }
                  }}
                  onLostPointerCapture={(event) => endColumnResize(event, false)}
                  onPointerCancel={(event) => endColumnResize(event, false)}
                  onPointerDown={(event) => beginColumnResize(event, property)}
                  onPointerMove={moveColumnResize}
                  onPointerUp={(event) => endColumnResize(event, true)}
                  role="separator"
                  tabIndex={readOnly ? -1 : 0}
                  title={readOnly ? "Nur lesbar" : "Spaltenbreite ändern"}
                />
              </th>
              );
            })}
            {!readOnly && <th className="database-add-property-column" scope="col" style={{ width: "44px" }}>
              <Popover open={propertyFormOpen} onOpenChange={setPropertyFormOpen}>
                <PopoverTrigger asChild>
                  <button aria-expanded={propertyFormOpen} aria-label="Property hinzufügen" className="database-add-property-button" title="Property hinzufügen" type="button">
                    <Plus aria-hidden="true" size={16} />
                  </button>
                </PopoverTrigger>
                <PopoverContent
                  align="end"
                  className="database-property-create-popover"
                  onCloseAutoFocus={(event) => {
                    const propertyId = focusPropertyAfterCreateRef.current;
                    if (!propertyId) return;
                    event.preventDefault();
                    focusPropertyAfterCreateRef.current = null;
                    window.setTimeout(() => {
                      const elements = [...document.querySelectorAll<HTMLElement>("[data-property-id]")];
                      const cell = elements.find((element) => element.tagName === "TD" && element.dataset.propertyId === propertyId);
                      const header = elements.find((element) => element.tagName === "TH" && element.dataset.propertyId === propertyId);
                      (cell?.querySelector<HTMLElement>("input, button, select") ?? header?.querySelector<HTMLElement>("input, button, select, [tabindex]") ?? null)?.focus();
                    }, 0);
                  }}
                  side="bottom"
                  sideOffset={5}
                >
                  <form className="database-property-create-form" onSubmit={(event) => void addProperty(event)}>
                    <label htmlFor="database-property-name">Property-Name</label>
                    <input id="database-property-name" autoFocus maxLength={80} onChange={(event) => setPropertyName(event.currentTarget.value)} placeholder="Name eingeben" value={propertyName} />
                    <label htmlFor="database-property-type">Typ</label>
                    <PropertyTypePicker ariaLabel="Property-Typ" className="database-property-type-control" onChange={setPropertyType} value={propertyType} />
                    {propertyType === "RELATION" && <div className="database-relation-config">
                      <label htmlFor="database-relation-target-search">Zieldatenbank</label>
                      <input aria-label="Zieldatenbank suchen" id="database-relation-target-search" onChange={(event) => setRelationTargetQuery(event.currentTarget.value)} placeholder="Datenbanken suchen" value={relationTargetQuery} />
                      {relationTargetId && <p className="database-relation-target-selected">Ausgewählt: {relationTargetTitle ?? "Zieldatenbank"}</p>}
                      <div aria-label="Zieldatenbanken" className="database-relation-target-list" role="listbox">
                        {relationTargets.map((database) => <button aria-selected={relationTargetId === database.id} className="database-relation-target-option" key={database.id} onClick={() => { setRelationTargetId(database.id); setRelationTargetTitle(database.title); }} role="option" type="button">{database.title}{relationTargetId === database.id && <Check aria-hidden="true" size={13} />}</button>)}
                        {relationTargetLoading && <p role="status">Datenbanken werden geladen …</p>}
                        {!relationTargetLoading && !relationTargets.length && <p>Keine aktiven Zieldatenbanken gefunden</p>}
                      </div>
                      {relationTargetNextOffset !== null && <button className="database-relation-more" disabled={relationTargetLoading} onClick={() => void loadMoreRelationDatabases()} type="button">Weitere Datenbanken</button>}
                      <label className="database-relation-setting"><input checked={relationMultiple} onChange={(event) => setRelationMultiple(event.currentTarget.checked)} type="checkbox" /><span>Mehrere Seiten zulassen</span></label>
                      <label className="database-relation-setting"><input checked={relationReciprocal} onChange={(event) => setRelationReciprocal(event.currentTarget.checked)} type="checkbox" /><span>Gegenrelation erstellen</span></label>
                      {relationReciprocal && <>
                        <label htmlFor="database-relation-reciprocal-name">Name der Gegenproperty<input autoComplete="off" id="database-relation-reciprocal-name" maxLength={80} onChange={(event) => setRelationReciprocalName(event.currentTarget.value)} placeholder="z. B. Aufgaben" value={relationReciprocalName} /></label>
                        <label className="database-relation-setting"><input checked={relationReciprocalMultiple} onChange={(event) => setRelationReciprocalMultiple(event.currentTarget.checked)} type="checkbox" /><span>Mehrere Seiten auf der Gegenseite zulassen</span></label>
                      </>}
                    </div>}
                    <button className="database-popover-primary" disabled={busy || !propertyName.trim() || propertyType === "RELATION" && (!relationTargetId || relationReciprocal && !relationReciprocalName.trim())} type="submit">Hinzufügen</button>
                  </form>
                </PopoverContent>
              </Popover>
            </th>}
          </tr></thead>
          <tbody>
            {groups.map((group) => <Fragment key={group.id}>
              {groupProperty && <tr className="database-table-group-heading"><th colSpan={properties.length + 1}><div><button aria-label={`${group.name} ${group.records.length}`} aria-expanded={!viewQuery.collapsedGroups.includes(group.id)} disabled={readOnly} onClick={() => void saveActiveViewConfig({ ...asRecord(activeView.config), query: { ...viewQuery, collapsedGroups: viewQuery.collapsedGroups.includes(group.id) ? viewQuery.collapsedGroups.filter((id) => id !== group.id) : [...viewQuery.collapsedGroups, group.id] } })} type="button"><ChevronDown aria-hidden="true" size={14} /><span data-color={group.color}>{group.name}</span><span>{group.records.length}</span></button><button aria-label={`Eintrag in ${group.name} erstellen`} title="Eintrag in Gruppe erstellen" disabled={readOnly || busy} onClick={() => void addRecord({ groupId: group.id, title: "Unbenannte Seite" })} type="button"><Plus aria-hidden="true" size={14} /></button></div></th></tr>}
            {(!groupProperty || !viewQuery.collapsedGroups.includes(group.id)) && group.records.map((row) => (
              <tr key={row.id}>
                {properties.map((property) => (
                  <td data-property-id={property.id} key={property.id} style={{ width: `${columnWidths[property.id] ?? (property.isTitle ? 280 : 180)}px` }}>
                    <PropertyValue databaseId={initialDatabase.id} property={property} row={row} readOnly={readOnly} onSave={saveRecordValue} onSaveRelation={saveRecordRelation} onUpdateConfig={(config) => updatePropertyConfig(property, config)} />
                  </td>
                ))}
                <td aria-hidden="true" className="database-add-property-cell" />
              </tr>
            ))}
            </Fragment>)}
          </tbody>
        </table>
        {records.length === 0 && <p className="database-empty">{viewQuery.filter.children.length ? "Keine passenden Einträge" : "Noch keine Einträge"}</p>}
      </div>}
      {!activeView && <p className="database-error" role="alert">Für diese Datenbank ist keine Ansicht verfügbar.</p>}
      {activeView && !["TABLE", "BOARD", "CALENDAR", "GALLERY"].includes(activeView.type) && <p className="database-empty">Dieser Ansichtstyp wird nicht unterstützt.</p>}
      </div>
    </section>
  );
}