"use client";

import { useId } from "react";
import { useTheme } from "next-themes";

export function ThemeSettings() {
  const labelId = useId();
  const { theme, setTheme } = useTheme();

  return (
    <article aria-labelledby="settings-title" className="document-page settings-page">
      <p className="document-preview-label">ARBEITSBEREICH</p>
      <h1 className="document-title" id="settings-title">Einstellungen</h1>
      <p className="document-description">Passe die Darstellung dieses Arbeitsbereichs an.</p>
      <section aria-labelledby={labelId} className="settings-section">
        <div>
          <h2 className="settings-section-title" id={labelId}>Erscheinungsbild</h2>
          <p className="settings-section-description">Wähle ein helles oder dunkles Farbschema.</p>
        </div>
        <select
          aria-labelledby={labelId}
          className="theme-select"
          onChange={(event) => setTheme(event.currentTarget.value)}
          value={theme ?? "system"}
        >
          <option value="system">System</option>
          <option value="light">Hell</option>
          <option value="dark">Dunkel</option>
        </select>
      </section>
    </article>
  );
}