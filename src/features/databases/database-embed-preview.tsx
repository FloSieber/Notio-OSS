"use client";

import { useEffect, useState } from "react";
import { DatabaseTable, type DatabaseTableData } from "./database-table";
import { databaseUpdatedEvent } from "./database-events";

export function DatabaseEmbedPreview({ databaseId, viewId, onViewChange }: { databaseId: string; viewId: string; onViewChange?: (viewId: string) => void }) {
  const [database, setDatabase] = useState<DatabaseTableData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const refresh = async () => {
      try {
        let response = await fetch(`/api/databases/${databaseId}${viewId ? `?viewId=${encodeURIComponent(viewId)}` : ""}`, { cache: "no-store" });
        if (response.status === 404 && viewId) response = await fetch(`/api/databases/${databaseId}`, { cache: "no-store" });
        if (!response.ok) throw new Error("Eingebettete Datenbank ist nicht verfügbar.");
        const result = await response.json() as { database: DatabaseTableData };
        if (active) {
          setDatabase(result.database);
          setError(null);
        }
      } catch (reason) {
        if (active) setError(reason instanceof Error ? reason.message : "Datenbank konnte nicht geladen werden.");
      }
    };
    const onDatabaseUpdated = (event: Event) => {
      if (event instanceof CustomEvent && event.detail === databaseId) void refresh();
    };
    const onVisible = () => { if (document.visibilityState === "visible") void refresh(); };
    setError(null);
    void refresh();
    window.addEventListener(databaseUpdatedEvent, onDatabaseUpdated);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      active = false;
      window.removeEventListener(databaseUpdatedEvent, onDatabaseUpdated);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [databaseId, viewId]);

  if (error) return <p className="database-embed-error" role="alert">{error}</p>;
  if (!database) return <p className="database-embed-loading" role="status">Datenbank wird geladen …</p>;

  return (
    <DatabaseTable database={database} embedded onViewChange={onViewChange} viewId={viewId} />
  );
}
