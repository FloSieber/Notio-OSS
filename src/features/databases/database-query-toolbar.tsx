"use client";

import { useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, Filter, Layers3, MoreHorizontal, Plus, Trash2 } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { SelectMenu } from "@/components/ui/select-menu";
import { getPropertyOptions, isImplementedPropertyType } from "./database-validation";
import { emptyQuery, isFilterGroup, operatorLabels, operatorsFor, queryFromConfig, recordGroups, validateViewQuery, type FilterGroup, type FilterRule, type QueryProperty, type ViewQuery } from "./database-query";

type View = { id: string; name: string; type: string; config: unknown; revision: number };
function configRecord(value: unknown): Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {}; }
function newRule(property: QueryProperty, operator = operatorsFor(property.type)[0]): FilterRule {
  if (["empty", "not_empty", "checked", "unchecked"].includes(operator)) return { propertyId: property.id, operator };
  const options = isImplementedPropertyType(property.type) ? getPropertyOptions(property.type, property.config) : [];
  const value = property.type === "NUMBER" ? 0 : property.type === "DATE" ? new Date().toISOString().slice(0, 10) : ["STATUS", "SELECT", "MULTI_SELECT"].includes(property.type) ? options[0]?.id ?? "" : "";
  return { propertyId: property.id, operator, value: operator === "any" ? value ? [String(value)] : [] : value };
}
function FilterValue({ rule, property, onChange }: { rule: FilterRule; property: QueryProperty | undefined; onChange: (rule: FilterRule) => void }) {
  if (!property || ["empty", "not_empty", "checked", "unchecked"].includes(rule.operator)) return null;
  const options = isImplementedPropertyType(property.type) ? getPropertyOptions(property.type, property.config) : [];
  if (["STATUS", "SELECT", "MULTI_SELECT"].includes(property.type)) {
    const multiple = rule.operator === "any";
    return <SelectMenu ariaLabel="Filterwert" multiple={multiple} onValueChange={(value) => onChange({ ...rule, value })} options={[
      ...(!multiple ? [{ value: "", label: "Wert wählen" }] : []),
      ...options.map((option) => ({ value: option.id, label: option.name })),
    ]} value={multiple ? Array.isArray(rule.value) ? rule.value.map(String) : [] : String(rule.value ?? "")} />;
  }
  return <input aria-label="Filterwert" maxLength={1000} onChange={(event) => onChange({ ...rule, value: property.type === "NUMBER" && event.currentTarget.value !== "" ? Number(event.currentTarget.value) : event.currentTarget.value })} type={property.type === "NUMBER" ? "number" : property.type === "DATE" ? "date" : "text"} value={String(rule.value ?? "")} />;
}
function FilterEditor({ group, properties, depth, onChange }: { group: FilterGroup; properties: readonly QueryProperty[]; depth: number; onChange: (group: FilterGroup) => void }) {
  const usable = properties.filter((property) => operatorsFor(property.type).length > 0);
  function replace(index: number, child: FilterRule | FilterGroup) { onChange({ ...group, children: group.children.map((item, itemIndex) => itemIndex === index ? child : item) }); }
  return <fieldset className="database-filter-group">
    <legend>Filtergruppe</legend>
    <SelectMenu ariaLabel={`Verknüpfung Ebene ${depth}`} onValueChange={(value) => onChange({ ...group, conjunction: String(value) as "and" | "or" })} options={[{ value: "and", label: "Alle Bedingungen (UND)" }, { value: "or", label: "Eine Bedingung (ODER)" }]} value={group.conjunction} />
    {group.children.map((child, index) => <div className="database-filter-item" key={index}>
      {isFilterGroup(child) ? <FilterEditor depth={depth + 1} group={child} onChange={(next) => replace(index, next)} properties={properties} /> : <div className="database-filter-rule">
        <SelectMenu ariaLabel="Filter-Property" onValueChange={(value) => { const property = usable.find((item) => item.id === value); if (property) replace(index, newRule(property)); }} options={[
          ...(!usable.some((property) => property.id === child.propertyId) ? [{ value: child.propertyId, label: "Entfernte Property", disabled: true }] : []),
          ...usable.map((property) => ({ value: property.id, label: property.name ?? property.id })),
        ]} value={child.propertyId} />
        <SelectMenu ariaLabel="Filteroperator" onValueChange={(value) => { const property = usable.find((item) => item.id === child.propertyId); if (property) replace(index, newRule(property, String(value))); }} options={operatorsFor(usable.find((property) => property.id === child.propertyId)?.type ?? "").map((operator) => ({ value: operator, label: operatorLabels[operator] }))} value={child.operator} />
        <FilterValue onChange={(next) => replace(index, next)} property={usable.find((property) => property.id === child.propertyId)} rule={child} />
      </div>}
      <button aria-label={isFilterGroup(child) ? "Filtergruppe entfernen" : "Filter entfernen"} title="Entfernen" className="database-query-icon" onClick={() => onChange({ ...group, children: group.children.filter((_, itemIndex) => itemIndex !== index) })} type="button"><Trash2 aria-hidden="true" size={14} /></button>
    </div>)}
    <div className="database-query-additions">
      <button disabled={!usable.length || group.children.length >= 32} onClick={() => onChange({ ...group, children: [...group.children, newRule(usable[0])] })} type="button"><Plus aria-hidden="true" size={13} /> Bedingung</button>
      <button disabled={depth >= 3 || group.children.length >= 32} onClick={() => onChange({ ...group, children: [...group.children, { conjunction: "or", children: [] }] })} type="button"><Plus aria-hidden="true" size={13} /> Gruppe</button>
    </div>
  </fieldset>;
}

export function DatabaseQueryToolbar({ view, properties, count, total, warning, onSave }: { view: View; properties: readonly QueryProperty[]; count: number; total: number; warning?: string | null; onSave: (config: Record<string, unknown>) => Promise<boolean> }) {
  const [open, setOpen] = useState<"filter" | "sort" | "group" | null>(null);
  const [draft, setDraft] = useState<ViewQuery>(() => queryFromConfig(view.config));
  const [boardGroupBy, setBoardGroupBy] = useState<string>(String(configRecord(view.config).groupBy ?? ""));
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const current = queryFromConfig(view.config);
  const groupingProperties = properties.filter((property) => (view.type === "BOARD" ? ["STATUS", "SELECT"] : ["STATUS", "SELECT", "CHECKBOX"]).includes(property.type));
  const sortProperties = properties.filter((property) => operatorsFor(property.type).length > 0 && property.type !== "MULTI_SELECT");
  const hasNestedFilters = (group: FilterGroup): boolean => group.children.some((child) => isFilterGroup(child) && (child.children.length > 0 || hasNestedFilters(child)));
  const wideFilter = draft.filter.children.length > 1 || hasNestedFilters(draft.filter);
  async function apply() {
    setSaving(true);
    const previous = configRecord(view.config);
    const saved = await onSave({ ...previous, query: draft, queryInvalid: false, ...(view.type === "BOARD" && open === "group" ? { groupBy: boardGroupBy || null, ...(boardGroupBy !== previous.groupBy ? { cardOrder: {} } : {}) } : {}) });
    setSaving(false); setFailed(!saved);
    if (saved) setOpen(null);
  }
  function reorderSort(index: number, direction: number) { const sorts = [...draft.sorts]; const target = index + direction; if (target < 0 || target >= sorts.length) return; [sorts[index], sorts[target]] = [sorts[target], sorts[index]]; setDraft({ ...draft, sorts }); }
  return <div className="database-query-toolbar">
    {([["filter", "Filter", Filter, current.filter.children.length > 0], ["sort", "Sortieren", ArrowUpDown, current.sorts.length > 0], ["group", "Gruppieren", Layers3, view.type === "BOARD" ? Boolean(configRecord(view.config).groupBy) : Boolean(current.groupBy)]] as const).map(([kind, label, Icon, active]) => <Popover key={kind} open={open === kind} onOpenChange={(next) => { setOpen(next ? kind : null); if (next) { setDraft(queryFromConfig(view.config)); setBoardGroupBy(String(configRecord(view.config).groupBy ?? "")); setFailed(false); } }}>
      <PopoverTrigger asChild><button aria-label={label} data-active={active || undefined} disabled={kind === "group" && view.type === "CALENDAR"} title={kind === "group" && view.type === "CALENDAR" ? "Kalender gruppiert nach Datum" : label} type="button"><Icon aria-hidden="true" size={14} />{label}{active && <span className="database-query-active-dot" />}</button></PopoverTrigger>
      <PopoverContent
        align="start"
        aria-label={`${label} verwalten`}
        className={`database-query-popover database-query-popover-${kind}${kind === "filter" && wideFilter ? " database-query-popover-complex" : ""}`}
        sideOffset={4}
      >
        <header><h3>{label}</h3><button className="database-query-text-button" onClick={() => { if (kind === "group") setBoardGroupBy(""); setDraft({ ...draft, ...(kind === "filter" ? { filter: emptyQuery().filter } : kind === "sort" ? { sorts: [] } : { groupBy: null, groupOrder: [], collapsedGroups: [] }) }); }} type="button">Zurücksetzen</button></header>
        <div className="database-query-popover-body">
          {kind === "filter" && <FilterEditor depth={0} group={draft.filter} onChange={(filter) => setDraft({ ...draft, filter })} properties={properties} />}
          {kind === "sort" && <div className="database-sort-rules">{draft.sorts.map((sort, index) => <div className="database-sort-rule" key={index}>
            <SelectMenu ariaLabel="Sortier-Property" onValueChange={(value) => setDraft({ ...draft, sorts: draft.sorts.map((item, itemIndex) => itemIndex === index ? { ...item, propertyId: String(value) } : item) })} options={sortProperties.map((property) => ({ value: property.id, label: property.name ?? property.id }))} value={sort.propertyId} />
            <SelectMenu ariaLabel="Sortierrichtung" onValueChange={(value) => setDraft({ ...draft, sorts: draft.sorts.map((item, itemIndex) => itemIndex === index ? { ...item, direction: String(value) as "asc" | "desc" } : item) })} options={[{ value: "asc", label: "Aufsteigend" }, { value: "desc", label: "Absteigend" }]} value={sort.direction} />
            <button aria-label="Sortierung nach oben" className="database-query-icon" disabled={index === 0} onClick={() => reorderSort(index, -1)} title="Nach oben" type="button"><ArrowUp size={13} /></button><button aria-label="Sortierung nach unten" className="database-query-icon" disabled={index === draft.sorts.length - 1} onClick={() => reorderSort(index, 1)} title="Nach unten" type="button"><ArrowDown size={13} /></button><button aria-label="Sortierung entfernen" className="database-query-icon" onClick={() => setDraft({ ...draft, sorts: draft.sorts.filter((_, itemIndex) => itemIndex !== index) })} title="Entfernen" type="button"><Trash2 size={13} /></button>
          </div>)}<button className="database-query-text-button" disabled={draft.sorts.length >= 5 || sortProperties.every((property) => draft.sorts.some((sort) => sort.propertyId === property.id))} onClick={() => { const property = sortProperties.find((item) => !draft.sorts.some((sort) => sort.propertyId === item.id)); if (property) setDraft({ ...draft, sorts: [...draft.sorts, { propertyId: property.id, direction: "asc" }] }); }} type="button"><Plus size={13} /> Sortierung hinzufügen</button></div>}
          {kind === "group" && <>
            <div className="database-view-select-label"><span>Property</span><SelectMenu ariaLabel="Gruppierungs-Property" onValueChange={(value) => { const id = String(value); if (view.type === "BOARD") setBoardGroupBy(id); else setDraft((currentDraft) => ({ ...currentDraft, groupBy: id || null, groupOrder: [], collapsedGroups: [] })); }} options={[{ value: "", label: "Ohne Gruppierung" }, ...groupingProperties.map((property) => ({ value: property.id, label: property.name ?? property.id }))]} value={view.type === "BOARD" ? boardGroupBy : draft.groupBy ?? ""} /></div>
            {view.type !== "BOARD" && draft.groupBy && <div className="database-group-order">{recordGroups([], properties.find((property) => property.id === draft.groupBy), draft).map((group, index, groups) => <div key={group.id}><span>{group.name}</span><button aria-label={`${group.name} nach oben`} className="database-query-icon" disabled={index === 0} onClick={() => { const order = groups.map((item) => item.id); [order[index], order[index - 1]] = [order[index - 1], order[index]]; setDraft({ ...draft, groupOrder: order }); }} type="button"><ArrowUp size={13} /></button><button aria-label={`${group.name} nach unten`} className="database-query-icon" disabled={index === groups.length - 1} onClick={() => { const order = groups.map((item) => item.id); [order[index], order[index + 1]] = [order[index + 1], order[index]]; setDraft({ ...draft, groupOrder: order }); }} type="button"><ArrowDown size={13} /></button></div>)}</div>}
          </>}
        </div>
        {warning && <p role="alert">{warning}</p>}{failed && <p role="alert">Nicht gespeichert. Bitte Konflikt prüfen und erneut öffnen.</p>}
        <footer><button className="database-popover-secondary" onClick={() => setOpen(null)} type="button">Abbrechen</button><button className="database-popover-primary" disabled={saving || !validateViewQuery(draft, properties)} onClick={() => void apply()} type="button">Anwenden</button></footer>
      </PopoverContent>
    </Popover>)}
    <button aria-label="Ansichtsoptionen öffnen" title="Ansichtsoptionen" onClick={(event) => { const root = event.currentTarget.closest(".database-page"); const trigger = [...(root?.querySelectorAll<HTMLButtonElement>(".database-view-actions-trigger") ?? [])].find((button) => button.getAttribute("aria-label") === `${view.name} Ansichtsoptionen`); trigger?.click(); }} type="button"><MoreHorizontal aria-hidden="true" size={15} /></button>
    <span className="database-query-count" role="status">{count} von {total}</span>
  </div>;
}