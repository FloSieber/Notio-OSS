"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ArrowRightLeft, Check, ChevronDown, Plus, Search, SlidersHorizontal, Trash2, X } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

type Option = { id: string; name: string; color: string };
type Group = { id: string; name: string; color: string; options: Option[] };
type Property = { id: string; name: string; type: string; config: unknown };

const colors = [
  { id: "gray", label: "Grau" },
  { id: "brown", label: "Braun" },
  { id: "orange", label: "Orange" },
  { id: "yellow", label: "Gelb" },
  { id: "green", label: "Grün" },
  { id: "blue", label: "Blau" },
  { id: "purple", label: "Lila" },
  { id: "pink", label: "Rosa" },
  { id: "red", label: "Rot" },
] as const;

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function optionFrom(value: unknown): Option | null {
  const option = asRecord(value);
  return option && typeof option.id === "string" && typeof option.name === "string" && typeof option.color === "string"
    ? { id: option.id, name: option.name, color: option.color }
    : null;
}

function getGroups(property: Property, config = property.config): Group[] {
  const root = asRecord(config);
  if (property.type === "STATUS") {
    const rawGroups = Array.isArray(root?.groups) ? root.groups : [];
    return rawGroups.flatMap((value) => {
      const group = asRecord(value);
      if (!group || typeof group.id !== "string" || typeof group.name !== "string" || typeof group.color !== "string") return [];
      const options = Array.isArray(group.options) ? group.options.map(optionFrom).filter((option): option is Option => option !== null) : [];
      return [{ id: group.id, name: group.name, color: group.color, options }];
    });
  }
  const rawOptions = Array.isArray(root?.options) ? root.options : [];
  return [{
    id: "options",
    name: "",
    color: "gray",
    options: rawOptions.map(optionFrom).filter((option): option is Option => option !== null),
  }];
}

function setGroupsConfig(property: Property, groups: Group[]) {
  return property.type === "STATUS" ? { groups } : { options: groups.flatMap((group) => group.options) };
}

function ColorChoices({ color, label, onChange }: { color: string; label: string; onChange: (color: string) => void }) {
  const swatches = useRef<Array<HTMLButtonElement | null>>([]);

  return (
    <div aria-label={label} className="database-color-choices" role="radiogroup">
      {colors.map((item, index) => (
        <button
          aria-checked={color === item.id}
          aria-label={item.label}
          className="database-color-swatch"
          data-color={item.id}
          key={item.id}
          onClick={() => onChange(item.id)}
          onKeyDown={(event) => {
            const direction = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
            if (!direction) return;
            event.preventDefault();
            const nextIndex = (index + direction + colors.length) % colors.length;
            swatches.current[nextIndex]?.focus();
            onChange(colors[nextIndex].id);
          }}
          role="radio"
          ref={(element) => { swatches.current[index] = element; }}
          tabIndex={color === item.id ? 0 : -1}
          title={item.label}
          type="button"
        />
      ))}
    </div>
  );
}

export function DatabasePropertyPopover({
  property,
  rowTitle,
  value,
  onSelect,
  onUpdateConfig,
  mode = "cell",
  compact = false,
}: {
  property: Property;
  rowTitle: string;
  value: unknown;
  onSelect?: (value: unknown) => Promise<boolean>;
  onUpdateConfig?: (config: unknown) => Promise<boolean>;
  mode?: "cell" | "manage";
  compact?: boolean;
}) {
  const isMulti = property.type === "MULTI_SELECT";
  const isStatus = property.type === "STATUS";
  const isManage = mode === "manage";
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState(false);
  const [draftConfig, setDraftConfig] = useState<unknown>(property.config);
  const [error, setError] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const searchRef = useRef<HTMLInputElement>(null);
  const editorInputRef = useRef<HTMLInputElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const listId = useId();
  const groups = getGroups(property);
  const options = groups.flatMap((group) => group.options);
  const selectedIds = isMulti
    ? Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []
    : typeof value === "string" ? [value] : [];
  const selectedOptions = selectedIds.map((id) => options.find((option) => option.id === id)).filter((option): option is Option => option !== undefined);
  const filteredGroups = getGroups(property).map((group) => ({
    ...group,
    options: group.options.filter((option) => option.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())),
  })).filter((group) => group.options.length > 0);
  const filteredOptions = filteredGroups.flatMap((group) => group.options);
  const normalizedQuery = query.trim();
  const canCreate = Boolean(normalizedQuery) && !options.some((option) => option.name.toLocaleLowerCase() === normalizedQuery.toLocaleLowerCase());

  useEffect(() => {
    if (!open || !editing) return;
    const frame = requestAnimationFrame(() => editorInputRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [editing, open]);

  function close() {
    setOpen(false);
    setQuery("");
    setEditing(false);
    setError(null);
    setActiveIndex(0);
  }

  function moveActive(nextIndex: number) {
    if (filteredOptions.length === 0) return;
    const index = (nextIndex + filteredOptions.length) % filteredOptions.length;
    setActiveIndex(index);
    optionRefs.current[index]?.focus();
  }

  async function choose(option: Option) {
    if (!onSelect) return;
    setError(null);
    const nextValue = isMulti
      ? selectedIds.includes(option.id) ? selectedIds.filter((id) => id !== option.id) : [...selectedIds, option.id]
      : option.id;
    const saved = await onSelect(nextValue);
    if (!saved) {
      setError("Der Wert wurde nicht gespeichert. Die Ansicht wurde aktualisiert.");
      return;
    }
    if (!isMulti) close();
  }

  async function createOption() {
    if (!onUpdateConfig || !normalizedQuery) return;
    const option: Option = { id: crypto.randomUUID(), name: normalizedQuery, color: "gray" };
    const nextGroups = isStatus
      ? groups.length
        ? groups.map((group, index) => index === groups.length - 1 ? { ...group, options: [...group.options, option] } : group)
        : [{ id: crypto.randomUUID(), name: "In Arbeit", color: "blue", options: [option] }]
      : [{ id: "options", name: "", color: "gray", options: [...options, option] }];
    const saved = await onUpdateConfig(setGroupsConfig(property, nextGroups));
    if (!saved) {
      setError("Die Option kann nicht entfernt oder geändert werden, solange gespeicherte Werte davon abhängen.");
      return;
    }
    await choose(option);
    setQuery("");
  }

  function beginEditing() {
    setDraftConfig(property.config);
    setEditing(true);
    setError(null);
  }

  function updateDraftOption(optionId: string, changes: Partial<Option>) {
    const nextGroups = getGroups(property, draftConfig).map((group) => ({
      ...group,
      options: group.options.map((option) => option.id === optionId ? { ...option, ...changes } : option),
    }));
    setDraftConfig(setGroupsConfig(property, nextGroups));
  }

  function removeDraftOption(optionId: string) {
    const nextGroups = getGroups(property, draftConfig).map((group) => ({
      ...group,
      options: group.options.filter((option) => option.id !== optionId),
    }));
    setDraftConfig(setGroupsConfig(property, nextGroups));
  }

  function updateDraftGroup(groupId: string, changes: Partial<Group>) {
    const nextGroups = getGroups(property, draftConfig).map((group) => group.id === groupId ? { ...group, ...changes } : group);
    setDraftConfig(setGroupsConfig(property, nextGroups));
  }

  function removeDraftGroup(groupId: string) {
    const nextGroups = getGroups(property, draftConfig).filter((group) => group.id !== groupId);
    setDraftConfig(setGroupsConfig(property, nextGroups));
  }

  function addDraftOption(groupId: string) {
    const option: Option = { id: crypto.randomUUID(), name: "Neue Option", color: "gray" };
    const nextGroups = getGroups(property, draftConfig).map((group) => group.id === groupId ? { ...group, options: [...group.options, option] } : group);
    setDraftConfig(setGroupsConfig(property, nextGroups));
  }

  function addDraftGroup() {
    const nextGroups = getGroups(property, draftConfig);
    nextGroups.push({ id: crypto.randomUUID(), name: "Neue Gruppe", color: "gray", options: [] });
    setDraftConfig(setGroupsConfig(property, nextGroups));
  }

  async function saveDraftConfig() {
    if (!onUpdateConfig) return;
    setError(null);
    const saved = await onUpdateConfig(draftConfig);
    if (!saved) {
      setError("Konfiguration wurde nicht gespeichert. Bestehende Werte dürfen nicht verloren gehen.");
      return;
    }
    setEditing(false);
  }

  function handleOptionKeyDown(event: React.KeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      moveActive(index + 1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      moveActive(index - 1);
    } else if (event.key === "Home") {
      event.preventDefault();
      moveActive(0);
    } else if (event.key === "End") {
      event.preventDefault();
      moveActive(filteredOptions.length - 1);
    } else if (event.key === "Escape") {
      event.preventDefault();
      close();
    }
  }

  return (
    <Popover open={open} onOpenChange={(nextOpen) => {
      setOpen(nextOpen);
      if (nextOpen) {
        setQuery("");
        setEditing(isManage);
        setDraftConfig(property.config);
        setActiveIndex(0);
        setError(null);
      } else {
        setQuery("");
        setEditing(false);
      }
    }}>
      <PopoverTrigger asChild>
        <button
          aria-expanded={open}
          aria-haspopup="dialog"
          aria-label={isManage ? `${property.name} Optionen bearbeiten` : `${property.name}: ${rowTitle}`}
          className={isManage ? "database-property-manage-trigger icon-button" : compact ? "database-board-status-action" : "database-option-trigger"}
          title={compact ? `${property.name} ändern` : undefined}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown" || event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              setOpen(true);
            }
          }}
          type="button"
        >
          {isManage ? <SlidersHorizontal aria-hidden="true" size={14} /> : compact ? <ArrowRightLeft aria-hidden="true" size={14} /> : selectedOptions.length ? (
            <span className="database-option-tags">
              {selectedOptions.slice(0, isMulti ? 2 : 1).map((option) => <span className="database-option-tag" data-color={option.color} key={option.id}>{option.name}</span>)}
              {isMulti && selectedOptions.length > 2 && <span className="database-option-overflow">+{selectedOptions.length - 2}</span>}
            </span>
          ) : <span className="database-option-placeholder">Auswählen</span>}
          {!compact && <ChevronDown aria-hidden="true" className="database-option-chevron" size={13} />}
        </button>
      </PopoverTrigger>
      <PopoverContent
        aria-label={`${property.name} Optionen`}
        className="database-option-popover"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          requestAnimationFrame(() => searchRef.current?.focus());
        }}
        side="bottom"
        sideOffset={4}
      >
        {!editing ? <div className="database-popover-heading">
          <label className="database-popover-search" htmlFor={listId}>
            <Search aria-hidden="true" size={14} />
            <input
              aria-autocomplete="list"
              aria-controls={`${listId}-options`}
              aria-expanded="true"
              autoComplete="off"
              id={listId}
              onChange={(event) => { setQuery(event.currentTarget.value); setActiveIndex(0); }}
              onKeyDown={(event) => {
                if (event.key === "ArrowDown") {
                  event.preventDefault();
                  moveActive(0);
                } else if (event.key === "Enter") {
                  event.preventDefault();
                  if (filteredOptions[activeIndex]) void choose(filteredOptions[activeIndex]);
                  else if (canCreate) void createOption();
                }
              }}
              placeholder={`Suchen in ${property.name}`}
              ref={searchRef}
              role="combobox"
              value={query}
            />
          </label>
          {onUpdateConfig && (
            <button aria-label="Optionen verwalten" className="database-popover-icon-button" onClick={beginEditing} title="Optionen verwalten" type="button">
              <SlidersHorizontal aria-hidden="true" size={14} />
            </button>
          )}
        </div> : (
          <div className="database-option-editor">
            <div className="database-option-editor-title">
              <span>{property.name} Optionen</span>
              {!isManage && <button aria-label="Optionen schließen" className="database-popover-icon-button" onClick={() => setEditing(false)} type="button"><X aria-hidden="true" size={14} /></button>}
            </div>
            {getGroups(property, draftConfig).map((group, groupIndex) => (
              <section className="database-option-editor-group" key={group.id}>
                {isStatus && (
                  <div className="database-option-editor-group-heading">
                    <input aria-label={`Gruppe ${group.name} umbenennen`} maxLength={80} onChange={(event) => updateDraftGroup(group.id, { name: event.currentTarget.value })} ref={groupIndex === 0 ? editorInputRef : undefined} value={group.name} />
                    <ColorChoices color={group.color} label={`Farbe für Gruppe ${group.name}`} onChange={(color) => updateDraftGroup(group.id, { color })} />
                    <button aria-label={`Gruppe ${group.name} entfernen`} className="database-popover-icon-button" onClick={() => removeDraftGroup(group.id)} title="Gruppe entfernen" type="button"><Trash2 aria-hidden="true" size={13} /></button>
                  </div>
                )}
                {group.options.map((option, optionIndex) => (
                  <div className="database-option-editor-row" key={option.id}>
                    <input aria-label={`Option ${option.name} umbenennen`} maxLength={80} onChange={(event) => updateDraftOption(option.id, { name: event.currentTarget.value })} ref={groupIndex === 0 && optionIndex === 0 ? editorInputRef : undefined} value={option.name} />
                    <ColorChoices color={option.color} label={`Farbe für ${option.name}`} onChange={(color) => updateDraftOption(option.id, { color })} />
                    <button aria-label={`Option ${option.name} entfernen`} className="database-popover-icon-button" onClick={() => removeDraftOption(option.id)} title="Option entfernen" type="button"><Trash2 aria-hidden="true" size={13} /></button>
                  </div>
                ))}
                {isStatus && <button className="database-popover-add-option" onClick={() => addDraftOption(group.id)} type="button"><Plus aria-hidden="true" size={13} /> Option hinzufügen</button>}
              </section>
            ))}
            {isStatus && <button className="database-popover-add-option" onClick={addDraftGroup} type="button"><Plus aria-hidden="true" size={13} /> Gruppe hinzufügen</button>}
            <div className="database-popover-footer">
              <button className="database-popover-secondary" onClick={isManage ? close : () => setEditing(false)} type="button">Abbrechen</button>
              <button className="database-popover-primary" onClick={() => void saveDraftConfig()} type="button">Speichern</button>
            </div>
          </div>
        )}
        {!editing && (
          <>
            <div aria-label={`${property.name} Auswahl`} className="database-option-list" id={`${listId}-options`} role="listbox" aria-multiselectable={isMulti}>
              {filteredGroups.map((group) => (
                <div className="database-option-group" key={group.id}>
                  {isStatus && <p className="database-option-group-label">{group.name}</p>}
                  {group.options.map((option) => {
                    const index = filteredOptions.findIndex((item) => item.id === option.id);
                    const selected = selectedIds.includes(option.id);
                    return (
                      <button
                        aria-selected={selected}
                        className="database-option-item"
                        data-active={activeIndex === index}
                        key={option.id}
                        onClick={() => void choose(option)}
                        onFocus={() => setActiveIndex(index)}
                        onKeyDown={(event) => handleOptionKeyDown(event, index)}
                        ref={(element) => { optionRefs.current[index] = element; }}
                        role="option"
                        type="button"
                      >
                        <span className="database-option-tag" data-color={option.color}>{option.name}</span>
                        {selected && <Check aria-hidden="true" className="database-option-check" size={14} />}
                      </button>
                    );
                  })}
                </div>
              ))}
              {filteredOptions.length === 0 && !canCreate && <p className="database-option-empty">Keine Optionen gefunden</p>}
            </div>
            {canCreate && onUpdateConfig && <button className="database-option-create" onClick={() => void createOption()} type="button"><Plus aria-hidden="true" size={14} /> „{normalizedQuery}“ erstellen</button>}
            {!isManage && onSelect && selectedIds.length > 0 && <button className="database-option-clear" onClick={() => void onSelect(isMulti ? [] : null)} type="button">Auswahl leeren</button>}
          </>
        )}
        {error && <p className="database-option-error" role="alert">{error}</p>}
      </PopoverContent>
    </Popover>
  );
}