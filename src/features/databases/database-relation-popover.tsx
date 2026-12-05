"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Check, ExternalLink, FileText, LoaderCircle, Plus, Search, Settings2, X } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { databaseUpdatedEvent } from "./database-events";
import type { DatabaseRelationPageData } from "./database-repository";

type Property = { id: string; name: string; relation?: { targetDatabaseId: string; targetDatabaseTitle: string; isMultiple: boolean } };
type RelationOption = DatabaseRelationPageData & { linked: boolean };
type RelationDefinitionProperty = {
  id: string;
  name: string;
  revision: number;
  relation: {
    targetDatabaseId: string;
    targetDatabaseTitle: string;
    isMultiple: boolean;
    reciprocalMultiple: boolean;
    reciprocalPropertyId: string | null;
    reciprocalPropertyName: string | null;
  };
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function parseRelationOptions(value: unknown): RelationOption[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const record = asRecord(item);
    if (!record || typeof record.recordId !== "string" || typeof record.pageId !== "string" || typeof record.title !== "string") return [];
    return [{ recordId: record.recordId, pageId: record.pageId, title: record.title, linked: record.linked === true }];
  });
}

export function DatabaseRelationPopover({
  databaseId,
  recordId,
  expectedRevision,
  rowTitle,
  property,
  value,
  disabled = false,
  onChange,
}: {
  databaseId: string;
  recordId: string;
  expectedRevision: number;
  rowTitle: string;
  property: Property;
  value: readonly DatabaseRelationPageData[];
  disabled?: boolean;
  onChange: (next: DatabaseRelationPageData[], revision: number, affectedDatabaseId: string | null) => void;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [options, setOptions] = useState<RelationOption[]>([]);
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [localValue, setLocalValue] = useState<DatabaseRelationPageData[]>([...value]);
  const searchRef = useRef<HTMLInputElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => setLocalValue([...value]), [value]);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    const params = new URLSearchParams({ recordId, query: query.trim(), offset: "0" });
    void fetch(`/api/databases/${databaseId}/properties/${property.id}/relations?${params}`, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const body: unknown = await response.json();
        const result = asRecord(body);
        if (!response.ok || !result || !Array.isArray(result.records)) {
          throw new Error(typeof result?.error === "string" ? result.error : "Verknüpfbare Seiten konnten nicht geladen werden.");
        }
        if (controller.signal.aborted) return;
        setOptions(parseRelationOptions(result.records));
        setNextOffset(typeof result.nextOffset === "number" ? result.nextOffset : null);
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "Verknüpfbare Seiten konnten nicht geladen werden.");
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [databaseId, open, property.id, query, recordId]);

  async function loadMore() {
    if (nextOffset === null || loadingMore || saving) return;
    setLoadingMore(true);
    setError(null);
    const params = new URLSearchParams({ recordId, query: query.trim(), offset: String(nextOffset) });
    try {
      const response = await fetch(`/api/databases/${databaseId}/properties/${property.id}/relations?${params}`, { cache: "no-store" });
      const body: unknown = await response.json();
      const result = asRecord(body);
      if (!response.ok || !result || !Array.isArray(result.records)) {
        throw new Error(typeof result?.error === "string" ? result.error : "Weitere Seiten konnten nicht geladen werden.");
      }
      const records = parseRelationOptions(result.records);
      setOptions((current) => [...current, ...records.filter((item) => !current.some((existing) => existing.recordId === item.recordId))]);
      setNextOffset(typeof result.nextOffset === "number" ? result.nextOffset : null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Weitere Seiten konnten nicht geladen werden.");
    } finally {
      setLoadingMore(false);
    }
  }

  async function save(next: DatabaseRelationPageData[]) {
    if (saving || disabled) return false;
    setSaving(true);
    setError(null);
    try {
      const response = await fetch(`/api/databases/${databaseId}/properties/${property.id}/relations`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ recordId, expectedRevision, targetRecordIds: next.map((item) => item.recordId) }),
      });
      const body: unknown = await response.json();
      const result = asRecord(body);
      if (response.status === 409) router.refresh();
      if (!response.ok || !result || !Number.isSafeInteger(result.revision)) {
        throw new Error(typeof result?.error === "string" ? result.error : "Relation konnte nicht gespeichert werden.");
      }
      setLocalValue(next);
      onChange(next, result.revision as number, typeof result.affectedDatabaseId === "string" ? result.affectedDatabaseId : null);
      return true;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Relation konnte nicht gespeichert werden.");
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function toggle(option: RelationOption) {
    const selected = localValue.some((item) => item.recordId === option.recordId);
    const page = { recordId: option.recordId, pageId: option.pageId, title: option.title };
    const next = property.relation?.isMultiple
      ? selected ? localValue.filter((item) => item.recordId !== option.recordId) : [...localValue, page]
      : selected ? [] : [page];
    const saved = await save(next);
    if (saved && !property.relation?.isMultiple) setOpen(false);
  }

  async function remove(recordIdToRemove: string) {
    await save(localValue.filter((item) => item.recordId !== recordIdToRemove));
  }

  function focusOption(index: number) {
    if (!options.length) return;
    const nextIndex = Math.max(0, Math.min(options.length - 1, index));
    const option = optionRefs.current[nextIndex];
    option?.focus();
    option?.scrollIntoView?.({ block: "nearest" });
  }

  const selectedIds = new Set(localValue.map((item) => item.recordId));
  return (
    <div className="database-relation-cell">
      {localValue.slice(0, 2).map((item) => (
        <span className="database-relation-chip" key={item.recordId}>
          <FileText aria-hidden="true" size={12} />
          <Link href={`/${item.pageId}`} title={`Seite öffnen: ${item.title}`}>{item.title || "Unbenannte Seite"}</Link>
          <button aria-label={`${item.title} Relation entfernen`} disabled={disabled || saving} onClick={() => void remove(item.recordId)} title="Relation entfernen" type="button"><X aria-hidden="true" size={12} /></button>
        </span>
      ))}
      {localValue.length > 2 && <span className="database-relation-overflow" title={localValue.slice(2).map((item) => item.title).join(", ")}>+{localValue.length - 2}</span>}
      <Popover open={open} onOpenChange={(next) => { setOpen(next); if (next) { setQuery(""); setError(null); } }}>
        <PopoverTrigger asChild>
          <button aria-expanded={open} aria-label={`${property.name}: ${rowTitle} verknüpfte Seiten`} className="database-relation-add" disabled={disabled} title={`${property.relation?.targetDatabaseTitle ?? "Zieldatenbank"} hinzufügen`} type="button"><Plus aria-hidden="true" size={14} /></button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          aria-label={`${property.name} verknüpfte Seiten`}
          className="database-relation-popover"
          onOpenAutoFocus={(event) => { event.preventDefault(); requestAnimationFrame(() => searchRef.current?.focus()); }}
          side="bottom"
          sideOffset={4}
        >
          <header><strong>{property.relation?.targetDatabaseTitle ?? "Zieldatenbank"}</strong><span>{property.relation?.isMultiple ? "Mehrere Seiten" : "Eine Seite"}</span></header>
          <label className="database-relation-search"><Search aria-hidden="true" size={14} /><input aria-label="Seiten suchen" autoComplete="off" onChange={(event) => setQuery(event.currentTarget.value)} onKeyDown={(event) => { if (event.key === "ArrowDown") { event.preventDefault(); focusOption(0); } }} placeholder="Seiten suchen" ref={searchRef} value={query} /></label>
          {error && <p className="database-relation-error" role="alert">{error}</p>}
          <div aria-busy={loading || saving} aria-label="Verknüpfbare Seiten" className="database-relation-options" role="listbox" aria-multiselectable={property.relation?.isMultiple || undefined}>
            {options.map((option) => {
              const selected = selectedIds.has(option.recordId);
              return <button aria-selected={selected} className="database-relation-option" data-selected={selected || undefined} disabled={saving} key={option.recordId} onClick={() => void toggle(option)} onKeyDown={(event) => {
                if (event.key === "ArrowDown") { event.preventDefault(); focusOption(options.findIndex((item) => item.recordId === option.recordId) + 1); }
                else if (event.key === "ArrowUp") { event.preventDefault(); focusOption(options.findIndex((item) => item.recordId === option.recordId) - 1); }
                else if (event.key === "Home") { event.preventDefault(); focusOption(0); }
                else if (event.key === "End") { event.preventDefault(); focusOption(options.length - 1); }
              }} ref={(element) => { optionRefs.current[options.findIndex((item) => item.recordId === option.recordId)] = element; }} role="option" type="button">
                <span className="database-relation-option-title"><span aria-hidden="true" className="database-relation-page-icon"><ExternalLink size={12} /></span><span>{option.title || "Unbenannte Seite"}</span></span>
                {(selected || option.linked) && <Check aria-hidden="true" size={14} />}
              </button>;
            })}
            {loading && <p className="database-relation-loading"><LoaderCircle aria-hidden="true" size={14} /> Laden</p>}
            {!loading && options.length === 0 && <p className="database-relation-empty">Keine passenden Seiten gefunden</p>}
          </div>
          {nextOffset !== null && <button className="database-relation-more" disabled={loadingMore || saving} onClick={() => void loadMore()} type="button">{loadingMore ? "Laden …" : "Weitere Ergebnisse"}</button>}
        </PopoverContent>
      </Popover>
    </div>
  );
}

export function DatabaseRelationSettings({ databaseId, property, onUpdated }: {
  databaseId: string;
  property: RelationDefinitionProperty;
  onUpdated: (property: RelationDefinitionProperty) => void;
}) {
  const [open, setOpen] = useState(false);
  const [reciprocal, setReciprocal] = useState(Boolean(property.relation.reciprocalPropertyId));
  const [reciprocalName, setReciprocalName] = useState(property.relation.reciprocalPropertyName ?? "");
  const [reciprocalMultiple, setReciprocalMultiple] = useState(property.relation.reciprocalMultiple);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setReciprocal(Boolean(property.relation.reciprocalPropertyId));
    setReciprocalName(property.relation.reciprocalPropertyName ?? "");
    setReciprocalMultiple(property.relation.reciprocalMultiple);
  }, [property.revision, property.relation]);

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const response = await fetch(`/api/databases/${databaseId}/properties/${property.id}/relations`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          expectedRevision: property.revision,
          reciprocal,
          ...(reciprocal ? { reciprocalName, reciprocalMultiple } : {}),
        }),
      });
      const body: unknown = await response.json();
      const result = asRecord(body);
      const updated = asRecord(result?.sourceProperty);
      if (!response.ok || !updated || typeof updated.id !== "string" || !Number.isSafeInteger(updated.revision) || !asRecord(updated.relation)) {
        throw new Error(typeof result?.error === "string" ? result.error : "Gegenrelation konnte nicht gespeichert werden.");
      }
      onUpdated(updated as unknown as RelationDefinitionProperty);
      window.dispatchEvent(new CustomEvent(databaseUpdatedEvent, { detail: databaseId }));
      if (typeof result?.affectedDatabaseId === "string" && result.affectedDatabaseId !== databaseId) {
        window.dispatchEvent(new CustomEvent(databaseUpdatedEvent, { detail: result.affectedDatabaseId }));
      }
      setOpen(false);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Gegenrelation konnte nicht gespeichert werden.");
    } finally {
      setSaving(false);
    }
  }

  return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger asChild><button aria-expanded={open} aria-label={`${property.name} Relation bearbeiten`} className="database-property-manage-trigger icon-button" title="Relation verwalten" type="button"><Settings2 aria-hidden="true" size={14} /></button></PopoverTrigger>
    <PopoverContent align="end" aria-label={`${property.name} Relationskonfiguration`} className="database-relation-settings-popover" sideOffset={4}>
      <header><strong>{property.name}</strong><span>Verknüpft mit {property.relation.targetDatabaseTitle}</span></header>
      <label className="database-relation-setting"><input checked={reciprocal} disabled={saving} onChange={(event) => setReciprocal(event.currentTarget.checked)} type="checkbox" /><span>Gegenproperty aktiv</span></label>
      {reciprocal && <>
        <label className="database-relation-config-field">Name der Gegenproperty<input autoComplete="off" maxLength={80} onChange={(event) => setReciprocalName(event.currentTarget.value)} value={reciprocalName} /></label>
        <label className="database-relation-setting"><input checked={reciprocalMultiple} disabled={saving} onChange={(event) => setReciprocalMultiple(event.currentTarget.checked)} type="checkbox" /><span>Mehrere Seiten auf der Gegenseite zulassen</span></label>
      </>}
      {!reciprocal && <p className="database-relation-settings-note">Die gespeicherten Links bleiben erhalten; nur die Gegenproperty wird entfernt.</p>}
      {error && <p className="database-relation-error" role="alert">{error}</p>}
      <footer><button className="database-popover-secondary" disabled={saving} onClick={() => setOpen(false)} type="button">Abbrechen</button><button className="database-popover-primary" disabled={saving || reciprocal && !reciprocalName.trim()} onClick={() => void save()} type="button">Speichern</button></footer>
    </PopoverContent>
  </Popover>;
}
