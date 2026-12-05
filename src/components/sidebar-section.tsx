"use client";

import type { ReactNode } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";

type SidebarSectionProps = {
  id: string;
  title: string;
  expanded: boolean;
  onToggle: (sectionId: string) => void;
  children: ReactNode;
};

export function SidebarSection({ id, title, expanded, onToggle, children }: SidebarSectionProps) {
  return (
    <section className="sidebar-section" aria-labelledby={`section-${id}`}>
      <button
        aria-controls={`section-content-${id}`}
        aria-expanded={expanded}
        className="sidebar-section-toggle"
        id={`section-${id}`}
        onClick={() => onToggle(id)}
        type="button"
      >
        {expanded ? <ChevronDown aria-hidden="true" size={13} /> : <ChevronRight aria-hidden="true" size={13} />}
        <span>{title}</span>
      </button>
      <div hidden={!expanded} id={`section-content-${id}`}>{children}</div>
    </section>
  );
}