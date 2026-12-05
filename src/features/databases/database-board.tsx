"use client";

import { useMemo, useState, type FormEvent } from "react";
import Link from "next/link";
import {
  closestCenter,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  pointerWithin,
  PointerSensor,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Check, ChevronDown, Columns3, GripVertical, Plus, Settings2 } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { DatabasePropertyPopover } from "@/features/databases/database-property-popover";
import type { DatabaseTableData } from "@/features/databases/database-table";
import { queryFromConfig } from "./database-query";

type Property = DatabaseTableData["properties"][number];
type RecordRow = DatabaseTableData["records"][number];
type View = DatabaseTableData["views"][number];
type BoardGroup = { id: string; name: string; color: string; statusGroup?: string };
type DragData = { kind: "card" | "group"; groupId: string; recordId?: string };
type CardOrder = Record<string, string[]>;

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function boardOptions(property: Property): Array<{ id: string; name: string; color: string; statusGroup?: string }> {
  const config = asRecord(property.config);
  if (property.type === "SELECT") {
    return (Array.isArray(config?.options) ? config.options : []).flatMap((item) => {
      const option = asRecord(item);
      return option && typeof option.id === "string" && typeof option.name === "string" && typeof option.color === "string"
        ? [{ id: option.id, name: option.name, color: option.color }]
        : [];
    });
  }
  if (property.type === "STATUS") {
    return (Array.isArray(config?.groups) ? config.groups : []).flatMap((item) => {
      const group = asRecord(item);
      if (!group || typeof group.name !== "string" || !Array.isArray(group.options)) return [];
      return group.options.flatMap((rawOption) => {
        const option = asRecord(rawOption);
        return option && typeof option.id === "string" && typeof option.name === "string" && typeof option.color === "string"
          ? [{ id: option.id, name: option.name, color: option.color, statusGroup: group.name as string }]
          : [];
      });
    });
  }
  return [];
}

export function displayPropertyValue(property: Property, value: unknown) {
  if (value === null || value === undefined || value === "") return "";
  if (property.type === "CHECKBOX") return value === true ? "Ja" : value === false ? "Nein" : "";
  if (property.type === "SELECT" || property.type === "STATUS") {
    return boardOptions(property).find((option) => option.id === value)?.name ?? "";
  }
  if (property.type === "MULTI_SELECT" && Array.isArray(value)) {
    const options = boardOptions({ ...property, type: "SELECT" });
    return value.map((id) => options.find((option) => option.id === id)?.name).filter(Boolean).join(", ");
  }
  return typeof value === "string" || typeof value === "number" ? String(value) : "";
}

function groupRecords(
  records: readonly RecordRow[],
  groupingProperty: Property | null,
  groups: readonly BoardGroup[],
  order: CardOrder,
  sorted = false,
) {
  const knownIds = new Set(groups.map((group) => group.id));
  const members = new Map(groups.map((group) => [group.id, [] as RecordRow[]]));
  for (const record of records) {
    const value = groupingProperty ? record.values[groupingProperty.id] : null;
    const groupId = typeof value === "string" && knownIds.has(value) ? value : "unassigned";
    members.get(groupId)?.push(record);
  }
  return groups.map((group) => {
    const rows = members.get(group.id) ?? [];
      if (sorted) return { ...group, records: rows };
    const byId = new Map(rows.map((record) => [record.id, record]));
    const seen = new Set<string>();
    const persisted = Array.isArray(order[group.id]) ? order[group.id] : [];
    const ordered = persisted.flatMap((id) => {
      const record = byId.get(id);
      if (!record || seen.has(id)) return [];
      seen.add(id);
      return [record];
    });
    ordered.push(...rows.filter((record) => !seen.has(record.id)).sort((left, right) => left.position - right.position || left.id.localeCompare(right.id)));
    return { ...group, records: ordered };
  });
}

function BoardCard({
  record,
  group,
  groupProperty,
  cardProperties,
  dragging,
  sorted,
  readOnly,
  onMove,
}: {
  record: RecordRow;
  group: BoardGroup;
  groupProperty: Property | null;
  cardProperties: readonly Property[];
  dragging: boolean;
  sorted: boolean;
  readOnly: boolean;
  onMove: (record: RecordRow, targetGroupId: string) => Promise<boolean>;
}) {
  const sortable = useSortable({
    disabled: readOnly || sorted,
    id: `record:${record.id}`,
    data: { kind: "card", groupId: group.id, recordId: record.id } satisfies DragData,
  });
  const style = {
    transform: CSS.Transform.toString(sortable.transform),
    transition: sortable.transition,
  };
  const groupValue = groupProperty ? record.values[groupProperty.id] : null;

  return (
    <article
      className="database-board-card"
      data-dragging={dragging || undefined}
      ref={sortable.setNodeRef}
      style={style}
    >
      <div className="database-board-card-topline">
        <button
          aria-label={`${record.title} verschieben`}
          className="database-board-drag-handle"
          title={sorted ? "Manuelle Reihenfolge bei aktiver Sortierung deaktiviert" : "Karte verschieben"}
          disabled={readOnly || sorted}
          {...sortable.attributes}
          {...sortable.listeners}
          ref={sortable.setActivatorNodeRef}
          style={{ touchAction: "none" }}
          type="button"
        >
          <GripVertical aria-hidden="true" size={14} />
        </button>
        <Link className="database-board-card-title" href={`/${record.pageId}`}>{record.title || "Unbenannte Seite"}</Link>
        {groupProperty && !readOnly ? (
          <DatabasePropertyPopover
            compact
            onSelect={async (value) => {
              const nextGroupId = typeof value === "string" ? value : "unassigned";
              const currentGroupId = typeof groupValue === "string" ? groupValue : "unassigned";
              return nextGroupId === currentGroupId ? true : onMove(record, nextGroupId);
            }}
            property={groupProperty}
            rowTitle={record.title}
            value={groupValue}
          />
        ) : null}
      </div>
      {cardProperties.some((property) => property.type === "RELATION" ? (record.relations?.[property.id]?.length ?? 0) > 0 : displayPropertyValue(property, record.values[property.id])) && <dl className="database-board-card-properties">
        {cardProperties.map((property) => {
          if (property.type === "RELATION") {
            const relatedPages = record.relations?.[property.id] ?? [];
            if (!relatedPages.length) return null;
            return <div key={property.id}><dt>{property.name}</dt><dd className="database-relation-inline-list">{relatedPages.slice(0, 3).map((page) => <Link href={`/${page.pageId}`} key={page.recordId}>{page.title}</Link>)}{relatedPages.length > 3 && <span>+{relatedPages.length - 3}</span>}</dd></div>;
          }
          const value = displayPropertyValue(property, record.values[property.id]);
          if (!value) return null;
          const option = boardOptions(property).find((item) => item.id === record.values[property.id]);
          return <div key={property.id}><dt>{property.name}</dt><dd>{option ? <span className="database-option-tag" data-color={option.color}>{value}</span> : value}</dd></div>;
        })}
      </dl>}
    </article>
  );
}

function BoardColumn({
  group,
  groupProperty,
  cardProperties,
  draggingRecordId,
  onCreate,
  onMove,
  busy,
  sorted,
  readOnly,
}: {
  group: BoardGroup & { records: RecordRow[] };
  groupProperty: Property | null;
  cardProperties: readonly Property[];
  draggingRecordId: string | null;
  onCreate: (groupId: string, title: string) => Promise<boolean>;
  onMove: (record: RecordRow, targetGroupId: string, beforeRecordId?: string | null) => Promise<boolean>;
  busy: boolean;
  sorted: boolean;
  readOnly: boolean;
}) {
  const [creating, setCreating] = useState(false);
  const [title, setTitle] = useState("");
  const drop = useDroppable({ id: `group:${group.id}`, disabled: readOnly || sorted, data: { kind: "group", groupId: group.id } satisfies DragData });

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const cleanTitle = title.trim();
    if (!cleanTitle) return;
    if (await onCreate(group.id, cleanTitle)) {
      setTitle("");
      setCreating(false);
    }
  }

  return (
    <section aria-label={group.name} className="database-board-column" data-dragging={Boolean(draggingRecordId) || undefined} data-drop-active={drop.isOver || undefined} ref={drop.setNodeRef}>
      <header className="database-board-column-header">
        <div className="database-board-column-title">
          <span aria-hidden="true" className="database-board-color-dot" data-color={group.color} />
          <h3>{group.name}</h3>
          <span aria-label={`${group.records.length} Karten`} className="database-board-count">{group.records.length}</span>
        </div>
        {!readOnly && <button aria-label={`Karte zu ${group.name} hinzufügen`} title="Karte hinzufügen" className="database-board-add-card" onClick={() => setCreating(true)} type="button">
          <Plus aria-hidden="true" size={14} />
        </button>}
      </header>
      <SortableContext items={group.records.map((record) => `record:${record.id}`)} strategy={verticalListSortingStrategy}>
        <div className="database-board-card-list">
          {group.records.map((record) => (
            <BoardCard
              cardProperties={cardProperties}
                            sorted={sorted}
              dragging={draggingRecordId === record.id}
              group={group}
              groupProperty={groupProperty}
              readOnly={readOnly}
              key={record.id}
              onMove={async (movingRecord, targetGroupId) => onMove(movingRecord, targetGroupId)}
              record={record}
            />
          ))}
        </div>
      </SortableContext>
      {creating && <form className="database-board-create-card" onSubmit={(event) => void submit(event)}>
        <input aria-label={`Titel für Karte in ${group.name}`} autoFocus maxLength={160} onChange={(event) => setTitle(event.currentTarget.value)} placeholder="Kartenname" value={title} />
        <div>
          <button className="database-popover-primary" disabled={busy || !title.trim()} type="submit">Erstellen</button>
          <button className="database-popover-secondary" onClick={() => { setCreating(false); setTitle(""); }} type="button">Abbrechen</button>
        </div>
      </form>}
    </section>
  );
}

export function DatabaseBoard({
  view,
  properties,
  records,
  onCreate,
  onMove,
  onUpdateConfig,
  busy = false,
  readOnly = false,
}: {
  view: View;
  properties: readonly Property[];
  records: readonly RecordRow[];
  onCreate: (groupId: string, title: string) => Promise<boolean>;
  onMove: (record: RecordRow, targetGroupId: string, beforeRecordId?: string | null) => Promise<boolean>;
  onUpdateConfig: (config: Record<string, unknown>) => Promise<boolean>;
  busy?: boolean;
  readOnly?: boolean;
}) {
  const [draggingRecordId, setDraggingRecordId] = useState<string | null>(null);
  const config = asRecord(view.config) ?? {};
  const groupById = typeof config.groupBy === "string" ? config.groupBy : null;
  const groupProperty = properties.find((property) => property.id === groupById && (property.type === "STATUS" || property.type === "SELECT")) ?? null;
  const options = groupProperty ? boardOptions(groupProperty) : [];
  const groups: BoardGroup[] = groupProperty
    ? [...options, { id: "unassigned", name: groupProperty.type === "STATUS" ? "Ohne Status" : "Ohne Auswahl", color: "gray" }]
    : [{ id: "unassigned", name: "Ohne Status", color: "gray" }];
  const cardOrder = asRecord(config.cardOrder) as CardOrder | null;
  const sorted = queryFromConfig(config).sorts.length > 0;
  const columns = useMemo(() => groupRecords(records, groupProperty, groups, cardOrder ?? {}, sorted), [records, groupProperty, groups, cardOrder, sorted]);
  const cardProperties = properties.filter((property) => !property.isTitle &&
    Array.isArray(config.cardPropertyIds) && config.cardPropertyIds.includes(property.id));
  const groupingProperties = properties.filter((property) => property.type === "STATUS" || property.type === "SELECT");
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const draggingRecord = records.find((record) => record.id === draggingRecordId) ?? null;

  function onDragStart(event: DragStartEvent) {
    const data = event.active.data.current as DragData | undefined;
    if (data?.kind === "card" && data.recordId) setDraggingRecordId(data.recordId);
  }

  async function onDragEnd(event: DragEndEvent) {
    setDraggingRecordId(null);
    if (readOnly) return;
    const active = event.active.data.current as DragData | undefined;
    const over = event.over?.data.current as DragData | undefined;
    if (active?.kind !== "card" || !active.recordId || !over) return;
    const record = records.find((item) => item.id === active.recordId);
    if (!record) return;
    const targetGroupId = over.groupId;
    const targetColumn = columns.find((column) => column.id === targetGroupId);
    if (!targetColumn) return;
    const targetRows = targetColumn.records.filter((item) => item.id !== record.id);
    let beforeRecordId: string | null = null;
    if (over.kind === "card" && over.recordId !== record.id) {
      const overIndex = targetRows.findIndex((item) => item.id === over.recordId);
      if (overIndex < 0) return;
      const insertionIndex = overIndex + (event.delta.y > 0 ? 1 : 0);
      beforeRecordId = targetRows[insertionIndex]?.id ?? null;
    }
    await onMove(record, targetGroupId, beforeRecordId);
  }

  async function updateGrouping(propertyId: string | null) {
    if (propertyId === groupById) return;
    await onUpdateConfig({ ...config, groupBy: propertyId, cardOrder: {} });
  }

  async function toggleCardProperty(propertyId: string) {
    const currentIds = Array.isArray(config.cardPropertyIds) ? config.cardPropertyIds.filter((id): id is string => typeof id === "string") : [];
    const nextIds = currentIds.includes(propertyId) ? currentIds.filter((id) => id !== propertyId) : [...currentIds, propertyId];
    await onUpdateConfig({ ...config, cardPropertyIds: nextIds });
  }

  return (
    <section aria-label={`Board ${view.name}`} className="database-board">
      <div className="database-board-toolbar">
        <div className="database-board-grouping-label">
          <Columns3 aria-hidden="true" size={14} />
          <span>Gruppieren nach</span>
          <span className="database-board-current-group">{groupProperty?.name ?? "Ohne Property"}</span>
        </div>
        {!readOnly && <Popover>
          <PopoverTrigger asChild>
            <button aria-label="Board-Einstellungen" className="database-board-settings-button" type="button">
              <Settings2 aria-hidden="true" size={14} />
              <span>Einstellungen</span>
              <ChevronDown aria-hidden="true" size={12} />
            </button>
          </PopoverTrigger>
          <PopoverContent align="end" className="database-board-settings-popover" side="bottom" sideOffset={5}>
            <fieldset>
              <legend>Gruppieren nach</legend>
              <button aria-pressed={groupById === null} className="database-board-setting-option" onClick={() => void updateGrouping(null)} type="button">
                <span>Ohne Gruppierung</span>{groupById === null && <Check aria-hidden="true" size={14} />}
              </button>
              {groupingProperties.map((property) => (
                <button aria-pressed={groupById === property.id} className="database-board-setting-option" key={property.id} onClick={() => void updateGrouping(property.id)} type="button">
                  <span>{property.name}</span>{groupById === property.id && <Check aria-hidden="true" size={14} />}
                </button>
              ))}
            </fieldset>
            <fieldset>
              <legend>Karten-Properties</legend>
              {properties.filter((property) => !property.isTitle).map((property) => (
                <label className="database-board-card-property-toggle" key={property.id}>
                  <input checked={cardProperties.some((item) => item.id === property.id)} onChange={() => void toggleCardProperty(property.id)} type="checkbox" />
                  <span>{property.name}</span>
                </label>
              ))}
              {properties.every((property) => property.isTitle) && <p className="database-board-settings-empty">Keine weiteren Properties</p>}
            </fieldset>
          </PopoverContent>
        </Popover>}
      </div>
      {!groupProperty && groupingProperties.length === 0 && <p className="database-board-configure-hint">Erstelle zuerst eine Status- oder Auswahl-Property, um das Board zu gruppieren.</p>}
        {sorted && <p className="database-board-configure-hint" role="status">Sortierung aktiv. Manuelle Kartenreihenfolge ist deaktiviert.</p>}
      <DndContext
        collisionDetection={(args) => {
          const pointerCollisions = pointerWithin(args);
          return pointerCollisions.length ? pointerCollisions : closestCenter(args);
        }}
        onDragCancel={() => setDraggingRecordId(null)}
        onDragEnd={(event) => void onDragEnd(event)}
        onDragStart={onDragStart}
        sensors={sensors}
      >
        <div aria-label="Kanban-Spalten" className="database-board-scroll">
          <div className="database-board-columns">
            {columns.map((group) => (
              <BoardColumn
                busy={busy}
                sorted={sorted}
                readOnly={readOnly}
                cardProperties={cardProperties}
                group={group}
                groupProperty={groupProperty}
                key={group.id}
                onCreate={onCreate}
                onMove={onMove}
                draggingRecordId={draggingRecordId}
              />
            ))}
          </div>
        </div>
        <DragOverlay>{draggingRecord && <article className="database-board-card database-board-card-overlay">{draggingRecord.title}</article>}</DragOverlay>
      </DndContext>
    </section>
  );
}