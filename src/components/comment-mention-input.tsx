"use client";

import { useEffect, useRef, useState } from "react";
import type { CommentMention } from "@/features/comments/mention-validation";

type Candidate = { id: string; name: string; image: string | null };
type Query = { start: number; text: string };

function isCandidate(value: unknown): value is Candidate {
  if (typeof value !== "object" || value === null) return false;
  const item = value as Record<string, unknown>;
  return typeof item.id === "string" && typeof item.name === "string" &&
    (typeof item.image === "string" || item.image === null);
}

function updateMentions(before: string, after: string, mentions: CommentMention[]) {
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start += 1;
  let oldEnd = before.length;
  let newEnd = after.length;
  while (oldEnd > start && newEnd > start && before[oldEnd - 1] === after[newEnd - 1]) {
    oldEnd -= 1;
    newEnd -= 1;
  }
  const delta = newEnd - oldEnd;
  return mentions.flatMap((mention) => {
    if (mention.end <= start) return [mention];
    if (mention.start >= oldEnd) return [{ ...mention, start: mention.start + delta, end: mention.end + delta }];
    return [];
  });
}

function findQuery(value: string, cursor: number): Query | null {
  const match = /(?:^|\s)@([^@\r\n]*)$/u.exec(value.slice(0, cursor));
  if (!match) return null;
  return { start: cursor - match[1].length - 1, text: match[1] };
}

export function CommentMentionInput({
  pageId,
  value,
  mentions,
  onChange,
  label,
  id,
  placeholder,
  autoFocus,
}: {
  pageId: string;
  value: string;
  mentions: CommentMention[];
  onChange: (value: string, mentions: CommentMention[]) => void;
  label: string;
  id?: string;
  placeholder?: string;
  autoFocus?: boolean;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [query, setQuery] = useState<Query | null>(null);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [selected, setSelected] = useState(0);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("ready");
  const listId = `${id ?? label.replace(/\s+/g, "-")}-mentions`;

  function updateQuery(text: string, cursor: number, currentMentions: CommentMention[]) {
    let next = findQuery(text, cursor);
    if (next && currentMentions.some((mention) => mention.start === next?.start)) next = null;
    if (next?.start === query?.start && next?.text === query?.text) return;
    setQuery(next);
    setCandidates([]);
    setStatus(next ? "loading" : "ready");
  }

  useEffect(() => {
    if (!query) return;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => {
      setStatus("loading");
      void fetch(`/api/pages/${pageId}/comment-mention-candidates?q=${encodeURIComponent(query.text)}`, {
        cache: "no-store",
        signal: controller.signal,
      }).then(async (response) => {
        const result: unknown = await response.json();
        if (!response.ok || typeof result !== "object" || result === null || !("candidates" in result) ||
          !Array.isArray(result.candidates) || !result.candidates.every(isCandidate)) throw new Error("Invalid response");
        if (controller.signal.aborted) return;
        setCandidates(result.candidates);
        setSelected(0);
        setStatus("ready");
      }).catch(() => {
        if (!controller.signal.aborted) setStatus("error");
      });
    }, 180);
    return () => { window.clearTimeout(timeout); controller.abort(); };
  }, [pageId, query]);

  function choose(candidate: Candidate) {
    if (!query || !ref.current) return;
    const cursor = ref.current.selectionStart;
    const labelText = `@${candidate.name}`;
    const next = value.slice(0, query.start) + labelText + " " + value.slice(cursor);
    const updated = updateMentions(value, next, mentions.filter((mention) =>
      mention.end <= query.start || mention.start >= cursor));
    updated.push({ userId: candidate.id, start: query.start, end: query.start + labelText.length });
    updated.sort((left, right) => left.start - right.start);
    onChange(next, updated);
    setQuery(null);
    requestAnimationFrame(() => {
      if (ref.current?.value !== next) return;
      ref.current?.focus();
      ref.current?.setSelectionRange(query.start + labelText.length + 1, query.start + labelText.length + 1);
    });
  }

  return (
    <div className="comment-mention-input">
      <textarea
        aria-activedescendant={query && candidates[selected] ? `${listId}-${selected}` : undefined}
        aria-autocomplete="list"
        aria-controls={query ? listId : undefined}
        aria-label={label}
        autoFocus={autoFocus}
        id={id}
        maxLength={10_000}
        onChange={(event) => {
          const next = event.currentTarget.value;
          const updated = updateMentions(value, next, mentions);
          onChange(next, updated);
          updateQuery(next, event.currentTarget.selectionStart, updated);
        }}
        onSelect={(event) => updateQuery(value, event.currentTarget.selectionStart, mentions)}
        onKeyDown={(event) => {
          if (!query || event.nativeEvent.isComposing) return;
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            setQuery(null);
          } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            if (candidates.length) setSelected((index) => (index + (event.key === "ArrowDown" ? 1 : -1) + candidates.length) % candidates.length);
          } else if (event.key === "Enter" && status === "ready" && candidates[selected]) {
            event.preventDefault();
            choose(candidates[selected]);
          }
        }}
        placeholder={placeholder}
        ref={ref}
        value={value}
      />
      {query && (
        <div className="comment-mention-picker">
          {status === "loading" && <p role="status">Personen werden geladen …</p>}
          {status === "error" && <p role="alert">Personen konnten nicht geladen werden.</p>}
          {status === "ready" && candidates.length === 0 && <p>Keine passenden Personen.</p>}
          <div id={listId} role="listbox" aria-label="Personen erwähnen">
            {status === "ready" && candidates.map((candidate, index) => (
              <button
                aria-selected={index === selected}
                className="comment-mention-option"
                id={`${listId}-${index}`}
                key={candidate.id}
                onClick={() => choose(candidate)}
                onMouseDown={(event) => event.preventDefault()}
                role="option"
                type="button"
              >
                <span className="comment-mention-avatar" aria-hidden="true">{candidate.name.trim().slice(0, 1).toLocaleUpperCase("de-DE") || "?"}</span>
                <span>{candidate.name}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
