"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { DndContext, DragOverlay, KeyboardSensor, PointerSensor, pointerWithin, closestCenter, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { ArrowLeft, ArrowRight, CalendarDays, GripVertical, Plus } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { validatePropertyValue } from "@/features/databases/database-validation";
import type { DatabaseTableData } from "@/features/databases/database-table";

type Row = DatabaseTableData["records"][number];
type View = DatabaseTableData["views"][number];
type Property = DatabaseTableData["properties"][number];

export function calendarDate(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 && validatePropertyValue("DATE", { includeTime: false }, value).ok ? value : null;
}

export function calendarDays(month: string) {
  const first = new Date(`${month}-01T12:00:00.000Z`);
  const offset = (first.getUTCDay() + 6) % 7;
  const lastDay = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return Array.from({ length: Math.ceil((offset + lastDay) / 7) * 7 }, (_, index) => {
    const day = new Date(first);
    day.setUTCDate(1 - offset + index);
    return day.toISOString().slice(0, 10);
  });
}

function localToday() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function CalendarEntry({ record, date, enabled, onDateChange }: { record: Row; date: string | null; enabled: boolean; onDateChange: (record: Row, date: string | null) => Promise<boolean> }) {
  const drag = useDraggable({ id: record.id, disabled: !enabled });
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(date ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  async function save(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    const saved = await onDateChange(record, draft || null);
    setSaving(false);
    setError(!saved);
    if (saved) setOpen(false);
  }
  return <article className="database-calendar-entry" data-dragging={drag.isDragging || undefined} ref={drag.setNodeRef}>
    <button aria-label={`${record.title} verschieben`} title="Eintrag verschieben" className="database-calendar-drag" {...drag.attributes} {...drag.listeners} ref={drag.setActivatorNodeRef} disabled={!enabled} style={{ touchAction: "none" }} type="button"><GripVertical aria-hidden="true" size={12} /></button>
    <Link href={`/${record.pageId}`} title={record.title || "Unbenannte Seite"}>{record.title || "Unbenannte Seite"}</Link>
    <Popover open={open} onOpenChange={(next) => { setOpen(next); if (next) { setDraft(date ?? ""); setError(false); } }}>
      <PopoverTrigger asChild><button aria-label={`Datum ändern: ${record.title}`} title="Datum ändern" className="database-calendar-date-action" disabled={!enabled} type="button"><CalendarDays aria-hidden="true" size={13} /></button></PopoverTrigger>
      <PopoverContent aria-label="Datum ändern" className="database-calendar-date-popover" sideOffset={4}>
        <form onSubmit={(event) => void save(event)}>
          <label>Datum<input aria-label={`Datum für ${record.title}`} onChange={(event) => setDraft(event.currentTarget.value)} type="date" value={draft} /></label>
          <button className="database-popover-primary" disabled={saving} type="submit">Speichern</button>
          <button className="database-popover-secondary" disabled={saving} onClick={() => setDraft("")} type="button">Datum entfernen</button>
          {error && <p role="alert">Das Datum wurde nicht gespeichert.</p>}
        </form>
      </PopoverContent>
    </Popover>
  </article>;
}

function CalendarDay({ date, month, today, records, enabled, onCreate, onDateChange }: { date: string; month: string; today: string; records: Row[]; enabled: boolean; onCreate: (date: string) => void; onDateChange: (record: Row, date: string | null) => Promise<boolean> }) {
  const drop = useDroppable({ id: date, disabled: !enabled, data: { date } });
  return <section aria-label={date} className="database-calendar-day" data-date={date} data-outside={!date.startsWith(month) || undefined} data-drop-active={drop.isOver || undefined} ref={drop.setNodeRef}>
    <header><time dateTime={date} aria-current={date === today ? "date" : undefined}>{Number(date.slice(-2))}</time><button aria-label={`Eintrag am ${date} erstellen`} title="Eintrag erstellen" className="database-calendar-add" disabled={!enabled} onClick={() => onCreate(date)} type="button"><Plus aria-hidden="true" size={13} /></button></header>
    <div className="database-calendar-day-entries">{records.map((record) => <CalendarEntry date={date} enabled={enabled} key={record.id} onDateChange={onDateChange} record={record} />)}</div>
  </section>;
}

export function DatabaseCalendar({ view, properties, records, onCreate, onDateChange, onUpdateConfig, busy = false, readOnly = false }: { view: View; properties: readonly Property[]; records: readonly Row[]; onCreate: (date: string, title: string) => Promise<boolean>; onDateChange: (record: Row, date: string | null) => Promise<boolean>; onUpdateConfig: (config: Record<string, unknown>) => Promise<boolean>; busy?: boolean; readOnly?: boolean }) {
  const config = typeof view.config === "object" && view.config !== null && !Array.isArray(view.config) ? view.config as Record<string, unknown> : {};
  const dateProperty = properties.find((property) => property.id === config.datePropertyId && property.type === "DATE");
  const [today] = useState(localToday);
  const [month, setMonth] = useState(() => today.slice(0, 7));
  const [creatingDate, setCreatingDate] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [dragging, setDragging] = useState<string | null>(null);
  const [writeError, setWriteError] = useState(false);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 8 } }), useSensor(KeyboardSensor));
  const byDate = new Map<string, Row[]>();
  const unscheduled: Row[] = [];
  for (const record of records) {
    const date = dateProperty ? calendarDate(record.values[dateProperty.id]) : null;
    if (!date) unscheduled.push(record);
    else {
      const group = byDate.get(date);
      if (group) group.push(record);
      else byDate.set(date, [record]);
    }
  }
  function navigate(direction: number) {
    const next = new Date(`${month}-01T12:00:00.000Z`);
    next.setUTCMonth(next.getUTCMonth() + direction);
    setMonth(next.toISOString().slice(0, 7));
  }
  async function move(record: Row, date: string | null) {
    const saved = await onDateChange(record, date);
    setWriteError(!saved);
    return saved;
  }
  async function drop(event: DragEndEvent) {
    setDragging(null);
    const record = records.find((item) => item.id === event.active.id);
    const date = event.over?.data.current?.date;
    if (record && typeof date === "string" && dateProperty && date !== record.values[dateProperty.id]) await move(record, date);
  }
  async function create(event: FormEvent) {
    event.preventDefault();
    if (!creatingDate || !title.trim()) return;
    const saved = await onCreate(creatingDate, title.trim());
    setWriteError(!saved);
    if (saved) { setCreatingDate(null); setTitle(""); }
  }
  return <section aria-label={`Kalender ${view.name}`} className="database-calendar">
    <div className="database-calendar-toolbar">
      <h2 aria-live="polite">{new Intl.DateTimeFormat("de-DE", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}-01T12:00:00Z`))}</h2>
      <div className="database-calendar-navigation">
        <button aria-label="Vorheriger Monat" title="Vorheriger Monat" onClick={() => navigate(-1)} type="button"><ArrowLeft aria-hidden="true" size={15} /></button>
        <button onClick={() => setMonth(today.slice(0, 7))} type="button">Heute</button>
        <button aria-label="Nächster Monat" title="Nächster Monat" onClick={() => navigate(1)} type="button"><ArrowRight aria-hidden="true" size={15} /></button>
      </div>
      <label className="database-view-select-label">Datum<select aria-label="Kalender-Datumsproperty" disabled={readOnly || busy} onChange={(event) => void onUpdateConfig({ ...config, datePropertyId: event.currentTarget.value || null })} value={dateProperty?.id ?? ""}><option value="">Keine Datumsproperty</option>{properties.filter((property) => property.type === "DATE").map((property) => <option key={property.id} value={property.id}>{property.name}</option>)}</select></label>
    </div>
    {!readOnly && <Popover open={creatingDate !== null} onOpenChange={(open) => { if (!open) setCreatingDate(null); }}>
      <PopoverTrigger asChild><button className="database-calendar-create-anchor" aria-label="Kalendereintrag erstellen" disabled={!dateProperty || busy} onClick={() => setCreatingDate(today)} type="button"><Plus aria-hidden="true" size={14} /> Neuer Eintrag</button></PopoverTrigger>
      <PopoverContent className="database-calendar-date-popover" sideOffset={4}><form onSubmit={(event) => void create(event)}><label>Titel<input aria-label="Titel für Kalendereintrag" autoFocus maxLength={160} onChange={(event) => setTitle(event.currentTarget.value)} value={title} /></label><label>Datum<input aria-label="Datum für neuen Eintrag" onChange={(event) => setCreatingDate(event.currentTarget.value)} type="date" value={creatingDate ?? ""} /></label><button className="database-popover-primary" disabled={busy || !title.trim() || !creatingDate} type="submit">Erstellen</button></form></PopoverContent>
    </Popover>}
    {writeError && <p role="alert">Änderung nicht gespeichert. Der bestätigte Datenstand bleibt erhalten.</p>}
    <DndContext collisionDetection={(args) => { const collisions = pointerWithin(args); return collisions.length ? collisions : closestCenter(args); }} onDragStart={(event) => setDragging(String(event.active.id))} onDragCancel={() => setDragging(null)} onDragEnd={(event) => void drop(event)} sensors={sensors}>
      <div aria-label="Monatskalender" className="database-calendar-scroll" tabIndex={0}>
        <div className="database-calendar-weekdays">{["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"].map((day) => <span key={day}>{day}</span>)}</div>
        <div className="database-calendar-grid">{calendarDays(month).map((date) => <CalendarDay date={date} month={month} today={today} records={byDate.get(date) ?? []} enabled={!readOnly && Boolean(dateProperty) && !busy} key={date} onCreate={(day) => { setTitle(""); setCreatingDate(day); }} onDateChange={move} />)}</div>
      </div>
      <details className="database-calendar-unscheduled" open><summary>Ohne Datum <span>{unscheduled.length}</span></summary><div>{unscheduled.map((record) => <CalendarEntry date={null} enabled={!readOnly && Boolean(dateProperty) && !busy} key={record.id} onDateChange={move} record={record} />)}</div></details>
      <DragOverlay>{dragging && <div className="database-calendar-drag-overlay">{records.find((record) => record.id === dragging)?.title}</div>}</DragOverlay>
    </DndContext>
  </section>;
}