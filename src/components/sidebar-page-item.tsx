"use client";

import Link from "next/link";
import { ChevronDown, ChevronRight, CopyPlus, FilePlus2, GripVertical, Star } from "lucide-react";
import { useSortable } from "@dnd-kit/sortable";
import type { CSSProperties } from "react";
import type { PageSummary } from "@/features/pages/page-data";
import { getChildPages } from "@/features/pages/page-navigation";
import { PageIcon } from "@/components/page-icon";

type SidebarPageItemProps = {
  page: PageSummary;
  pages: readonly PageSummary[];
  activePageId?: string;
  favoriteIds: readonly string[];
  expandedPageIds: readonly string[];
  showChildren?: boolean;
  onToggleExpanded: (pageId: string) => void;
  onToggleFavorite: (pageId: string) => void;
  onNavigate: () => void;
  onCreatePage?: (parentId: string | null) => void;
  onDuplicatePage?: (pageId: string) => void;
  onMovePage?: (pageId: string, parentId: string | null, targetIndex: number) => void;
  dragEnabled?: boolean;
};

export function SidebarPageItem({
  page,
  pages,
  activePageId,
  favoriteIds,
  expandedPageIds,
  showChildren = true,
  onToggleExpanded,
  onToggleFavorite,
  onNavigate,
  onCreatePage,
  onDuplicatePage,
  onMovePage,
  dragEnabled = false,
}: SidebarPageItemProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: page.id, disabled: !dragEnabled });
  const style: CSSProperties = {
    transform: transform ? `translate3d(${transform.x}px, ${transform.y}px, 0)` : undefined,
    transition,
    opacity: isDragging ? 0.45 : undefined,
  };
  const children = showChildren ? getChildPages(pages, page.id) : [];
  const hasChildren = children.length > 0;
  const expanded = expandedPageIds.includes(page.id);
  const favorite = favoriteIds.includes(page.id);
  const active = activePageId === page.id;

  return (
    <li className="sidebar-page-node">
      <div className="sidebar-page-row" data-active={active} ref={setNodeRef} style={style}>
        {hasChildren ? (
          <button
            aria-label={`${expanded ? "Unterseiten einklappen" : "Unterseiten ausklappen"}: ${page.title}`}
            aria-expanded={expanded}
            className="sidebar-tree-toggle"
            onClick={() => onToggleExpanded(page.id)}
            title={`${expanded ? "Unterseiten einklappen" : "Unterseiten ausklappen"}: ${page.title}`}
            type="button"
          >
            {expanded ? <ChevronDown aria-hidden="true" size={13} /> : <ChevronRight aria-hidden="true" size={13} />}
          </button>
        ) : <span aria-hidden="true" className="sidebar-tree-spacer" />}
        <Link
          aria-current={active ? "page" : undefined}
          className="sidebar-page-link"
          href={`/${page.id}`}
          onClick={onNavigate}
          title={page.title}
        >
          <PageIcon className="sidebar-page-icon" name={page.icon ?? "file-text"} />
          <span className="sidebar-page-title">{page.title}</span>
        </Link>
        <button
          aria-label={`Seite verschieben: ${page.title}`}
          className="sidebar-drag-handle"
          disabled={!dragEnabled}
          ref={setActivatorNodeRef}
          title="Ziehen oder mit der Tastatur verschieben"
          type="button"
          {...attributes}
          {...listeners}
        >
          <GripVertical aria-hidden="true" size={13} />
        </button>
        <button
          aria-label={`Unterseite erstellen: ${page.title}`}
          className="sidebar-create-child-button"
          onClick={() => onCreatePage?.(page.id)}
          title={`Unterseite erstellen: ${page.title}`}
          type="button"
        >
          <FilePlus2 aria-hidden="true" size={13} strokeWidth={1.8} />
        </button>
        <button
          aria-label={`Seite duplizieren: ${page.title}`}
          className="sidebar-duplicate-button"
          onClick={() => onDuplicatePage?.(page.id)}
          title="Seite duplizieren"
          type="button"
        >
          <CopyPlus aria-hidden="true" size={13} strokeWidth={1.8} />
        </button>
        <button
          aria-label={`${favorite ? "Aus Favoriten entfernen" : "Zu Favoriten hinzufügen"}: ${page.title}`}
          aria-pressed={favorite}
          className="sidebar-favorite-button"
          onClick={() => onToggleFavorite(page.id)}
          title={`${favorite ? "Aus Favoriten entfernen" : "Zu Favoriten hinzufügen"}: ${page.title}`}
          type="button"
        >
          <Star aria-hidden="true" fill={favorite ? "currentColor" : "none"} size={13} strokeWidth={1.8} />
        </button>
      </div>
      {hasChildren && expanded && (
        <ul className="sidebar-page-children">
          {children.map((child) => (
            <SidebarPageItem
              activePageId={activePageId}
              expandedPageIds={expandedPageIds}
              favoriteIds={favoriteIds}
              key={child.id}
              onNavigate={onNavigate}
              onCreatePage={onCreatePage}
              onDuplicatePage={onDuplicatePage}
              onMovePage={onMovePage}
              dragEnabled={dragEnabled}
              onToggleExpanded={onToggleExpanded}
              onToggleFavorite={onToggleFavorite}
              page={child}
              pages={pages}
            />
          ))}
        </ul>
      )}
    </li>
  );
}