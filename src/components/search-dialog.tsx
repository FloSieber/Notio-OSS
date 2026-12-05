"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import Link from "next/link";
import { Database, FileText, Search, Table2, X } from "lucide-react";
import type { GlobalSearchResult } from "@/features/search/search-types";

type SearchDialogProps = {
  open: boolean;
  onClose: () => void;
  onNavigate: () => void;
};

function isSearchResponse(value: unknown): value is { results: GlobalSearchResult[] } {
  if (typeof value !== "object" || value === null || !("results" in value) || !Array.isArray(value.results)) return false;
  return value.results.every((result: unknown) =>
    typeof result === "object" && result !== null &&
    "id" in result && typeof result.id === "string" &&
    "title" in result && typeof result.title === "string" &&
    "context" in result && typeof result.context === "string" &&
    "snippet" in result && typeof result.snippet === "string" &&
    "href" in result && typeof result.href === "string" &&
    "kind" in result && ["page", "database", "record"].includes(String(result.kind)),
  );
}

function Highlight({ text, query }: { text: string; query: string }) {
  const trimmedQuery = query.trim();
  if (!trimmedQuery) return text;
  const escapedQuery = trimmedQuery.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const parts = text.split(new RegExp(`(${escapedQuery})`, "ig"));
  return parts.map((part, index) =>
    part.toLocaleLowerCase() === trimmedQuery.toLocaleLowerCase()
      ? <mark key={`${part}-${index}`}>{part}</mark>
      : part,
  );
}

export function SearchDialog({ open, onClose, onNavigate }: SearchDialogProps) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<GlobalSearchResult[]>([]);
  const [selectedIndex, setSelectedIndex] = useState(-1);
  const [loading, setLoading] = useState(false);
  const [hasError, setHasError] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const resultRefs = useRef<Array<HTMLAnchorElement | null>>([]);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setResults([]);
    setSelectedIndex(-1);
    setHasError(false);
    inputRef.current?.focus();
  }, [open]);

  useEffect(() => {
    const trimmedQuery = query.trim();
    if (!open || trimmedQuery.length < 3) {
      setResults([]);
      setLoading(false);
      setHasError(false);
      return;
    }

    setResults([]);
    setSelectedIndex(-1);
    setLoading(true);
    setHasError(false);
    const controller = new AbortController();
    let active = true;
    const timeout = window.setTimeout(async () => {
      try {
        const response = await fetch(`/api/search?q=${encodeURIComponent(trimmedQuery)}`, {
          signal: controller.signal,
          headers: { Accept: "application/json" },
        });
        if (!response.ok) throw new Error("Search request failed.");
        const payload: unknown = await response.json();
        if (!isSearchResponse(payload)) throw new Error("Search response was invalid.");
        if (active) {
          setResults(payload.results);
          setSelectedIndex(-1);
        }
      } catch {
        if (active && !controller.signal.aborted) {
          setResults([]);
          setHasError(true);
        }
      } finally {
        if (active) setLoading(false);
      }
    }, 180);

    return () => {
      active = false;
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [open, query]);

  useEffect(() => {
    resultRefs.current[selectedIndex]?.scrollIntoView?.({ block: "nearest" });
  }, [selectedIndex, results]);

  if (!open) return null;

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
    } else if (event.key === "ArrowDown" && results.length > 0) {
      event.preventDefault();
      setSelectedIndex((current) => Math.min(Math.max(current + 1, 0), results.length - 1));
    } else if (event.key === "ArrowUp" && results.length > 0) {
      event.preventDefault();
      setSelectedIndex((current) => Math.max(current === -1 ? results.length - 1 : current - 1, 0));
    } else if (event.key === "Enter" && results[selectedIndex === -1 ? 0 : selectedIndex]) {
      event.preventDefault();
      resultRefs.current[selectedIndex === -1 ? 0 : selectedIndex]?.click();
    }
  }

  return (
    <div
      className="search-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section aria-labelledby="search-dialog-title" aria-modal="true" className="search-dialog" role="dialog">
        <h2 className="sr-only" id="search-dialog-title">Suche</h2>
        <div className="search-input-row">
          <Search aria-hidden="true" className="search-input-icon" size={18} />
          <input
            ref={inputRef}
            aria-activedescendant={selectedIndex >= 0 && results[selectedIndex] ? `search-result-${results[selectedIndex].id}` : undefined}
            aria-controls={results.length > 0 ? "search-results-list" : undefined}
            aria-expanded={results.length > 0}
            aria-label="Seiten und Datenbanken durchsuchen"
            className="search-input"
            onChange={(event) => setQuery(event.currentTarget.value)}
            onKeyDown={handleKeyDown}
            placeholder="Seiten und Datenbanken durchsuchen …"
            role="combobox"
            type="search"
            value={query}
          />
          <button aria-label="Suche schließen" className="icon-button" onClick={onClose} type="button">
            <X aria-hidden="true" size={16} />
          </button>
        </div>
        <div className="search-results" aria-live="polite">
          {!query.trim() ? (
            <p className="search-message">Seiten, Inhalte und Datenbankeinträge finden.</p>
          ) : query.trim().length < 3 ? (
            <p className="search-message">Mindestens 3 Zeichen eingeben.</p>
          ) : loading ? (
            <p className="search-message" role="status">Suche läuft …</p>
          ) : hasError ? (
            <p className="search-message" role="alert">Die Suche ist fehlgeschlagen. Bitte versuche es erneut.</p>
          ) : results.length ? (
            <ul id="search-results-list" role="listbox">
              {results.map((result, index) => {
                const Icon = result.kind === "database" ? Database : result.kind === "record" ? Table2 : FileText;
                return (
                  <li key={result.id} role="presentation">
                    <Link
                      ref={(element) => { resultRefs.current[index] = element; }}
                      aria-selected={selectedIndex === index}
                      className={`search-result${selectedIndex === index ? " is-active" : ""}`}
                      href={result.href}
                      id={`search-result-${result.id}`}
                      onClick={onNavigate}
                      onMouseEnter={() => setSelectedIndex(index)}
                      role="option"
                    >
                      <Icon aria-hidden="true" className="search-result-icon" size={17} />
                      <span className="search-result-copy">
                        <span className="search-result-title"><Highlight text={result.title} query={query} /></span>
                        {result.context && (
                          <span className="search-result-description">
                            <Highlight text={result.context} query={query} />
                          </span>
                        )}
                        {result.snippet && (
                          <span className="search-result-snippet">
                            <Highlight text={result.snippet} query={query} />
                          </span>
                        )}
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="search-message">Keine passenden Ergebnisse gefunden.</p>
          )}
        </div>
        <div className="search-footer">
          <span>Seiten und Datenbanken</span>
          <span><kbd>↑</kbd><kbd>↓</kbd> Navigieren <kbd>Enter</kbd> Öffnen <kbd>Esc</kbd> Schließen</span>
        </div>
      </section>
    </div>
  );
}
