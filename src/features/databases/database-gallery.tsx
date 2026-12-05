"use client";

import Link from "next/link";
import { useState } from "react";
import { FileText, Plus, Settings2 } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { displayPropertyValue } from "@/features/databases/database-board";
import type { DatabaseTableData } from "@/features/databases/database-table";
import { queryFromConfig, recordGroups } from "./database-query";

type Row = DatabaseTableData["records"][number];

function GalleryPreview({ record, source }: { record: Row; source: string }) {
  const candidate = source === "cover" ? record.coverUrl : source === "content" ? record.contentImageUrl : null;
  const url = typeof candidate === "string" && /^\/api\/media\/[0-9a-f-]{36}$/i.test(candidate) ? candidate : null;
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  if (source === "none") return null;
  return <div className="database-gallery-preview" data-fallback={!url || failedUrl === url || undefined}>
    {url && failedUrl !== url
      // eslint-disable-next-line @next/next/no-img-element
      ? <img alt="" decoding="async" loading="lazy" onError={() => setFailedUrl(url)} src={url} style={{ objectPosition: `center ${(source === "cover" ? record.coverPosition ?? 0.5 : 0.5) * 100}%` }} />
      : <FileText aria-hidden="true" size={24} />}
  </div>;
}

export function DatabaseGallery({ view, records, properties, onCreate, onUpdateConfig, busy = false, readOnly = false }: { view: DatabaseTableData["views"][number]; records: readonly Row[]; properties: readonly DatabaseTableData["properties"][number][]; onCreate: (groupId?: string) => Promise<void>; onUpdateConfig: (config: Record<string, unknown>) => Promise<boolean>; busy?: boolean; readOnly?: boolean }) {
  const config = typeof view.config === "object" && view.config !== null && !Array.isArray(view.config) ? view.config as Record<string, unknown> : {};
  const source = typeof config.imageSource === "string" ? config.imageSource : "cover";
  const size = ["small", "medium", "large"].includes(String(config.cardSize)) ? String(config.cardSize) : "medium";
  const visible = properties.filter((property) => !property.isTitle && Array.isArray(config.cardPropertyIds) && config.cardPropertyIds.includes(property.id));
  const query = queryFromConfig(config);
  const groupProperty = properties.find((property) => property.id === query.groupBy);
  const groups = recordGroups(records, groupProperty, query);
  async function toggle(propertyId: string) {
    const ids = Array.isArray(config.cardPropertyIds) ? config.cardPropertyIds.filter((id): id is string => typeof id === "string") : [];
    await onUpdateConfig({ ...config, cardPropertyIds: ids.includes(propertyId) ? ids.filter((id) => id !== propertyId) : [...ids, propertyId] });
  }
  return <section aria-label={`Galerie ${view.name}`} className="database-gallery">
    <div className="database-gallery-toolbar">
      {!readOnly && <button className="database-action" disabled={busy} onClick={() => void onCreate()} type="button"><Plus aria-hidden="true" size={14} /> Neuer Eintrag</button>}
      {!readOnly && <Popover><PopoverTrigger asChild><button aria-label="Galerie-Einstellungen" className="database-board-settings-button" type="button"><Settings2 aria-hidden="true" size={14} /> Einstellungen</button></PopoverTrigger>
        <PopoverContent align="end" className="database-board-settings-popover" sideOffset={4}>
          <label className="database-view-select-label">Kartenvorschau<select aria-label="Galerie-Bildquelle" disabled={busy} onChange={(event) => void onUpdateConfig({ ...config, imageSource: event.currentTarget.value })} value={source}><option value="cover">Seiten-Cover</option><option value="content">Erstes Inhaltsbild</option><option value="none">Kein Vorschaubild</option></select></label>
          <label className="database-view-select-label">Kartengröße<select aria-label="Galerie-Kartengröße" disabled={busy} onChange={(event) => void onUpdateConfig({ ...config, cardSize: event.currentTarget.value })} value={size}><option value="small">Klein</option><option value="medium">Mittel</option><option value="large">Groß</option></select></label>
          <fieldset><legend>Karten-Properties</legend>{properties.filter((property) => !property.isTitle).map((property) => <label className="database-board-card-property-toggle" key={property.id}><input checked={visible.some((item) => item.id === property.id)} disabled={busy} onChange={() => void toggle(property.id)} type="checkbox" /><span>{property.name}</span></label>)}</fieldset>
        </PopoverContent>
      </Popover>}
    </div>
    {groups.map((group) => <section className="database-gallery-group" key={group.id}>
      {groupProperty && <header>{readOnly ? <h2 className="database-gallery-group-title">{group.name}<span>{group.records.length}</span></h2> : <button aria-label={`${group.name} ${group.records.length}`} aria-expanded={!query.collapsedGroups.includes(group.id)} onClick={() => void onUpdateConfig({ ...config, query: { ...query, collapsedGroups: query.collapsedGroups.includes(group.id) ? query.collapsedGroups.filter((id) => id !== group.id) : [...query.collapsedGroups, group.id] } })} type="button">{group.name}<span>{group.records.length}</span></button>}{!readOnly && <button aria-label={`Eintrag in ${group.name} erstellen`} title="Eintrag erstellen" disabled={busy} onClick={() => void onCreate(group.id)} type="button"><Plus aria-hidden="true" size={14} /></button>}</header>}
    {(!groupProperty || !query.collapsedGroups.includes(group.id)) && <div className="database-gallery-grid" data-size={size}>{group.records.map((record) => <article className="database-gallery-card" key={record.id}>
        <GalleryPreview record={record} source={source} />
        <div className="database-gallery-card-content"><h3><Link href={`/${record.pageId}`}>{record.title || "Unbenannte Seite"}</Link></h3>{visible.some((property) => property.type === "RELATION" ? (record.relations?.[property.id]?.length ?? 0) > 0 : displayPropertyValue(property, record.values[property.id])) && <dl>{visible.map((property) => {
          if (property.type === "RELATION") {
            const relatedPages = record.relations?.[property.id] ?? [];
            return relatedPages.length ? <div key={property.id}><dt>{property.name}</dt><dd className="database-relation-inline-list">{relatedPages.slice(0, 3).map((page) => <Link href={`/${page.pageId}`} key={page.recordId}>{page.title}</Link>)}{relatedPages.length > 3 && <span>+{relatedPages.length - 3}</span>}</dd></div> : null;
          }
          const value = displayPropertyValue(property, record.values[property.id]);
          return value ? <div key={property.id}><dt>{property.name}</dt><dd>{value}</dd></div> : null;
        })}</dl>}</div>
    </article>)}</div>}
    </section>)}
    {!records.length && <p className="database-empty">Keine passenden Einträge</p>}
  </section>;
}