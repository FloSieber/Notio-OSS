"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { ChevronRight, Menu, PanelLeftOpen, Star } from "lucide-react";
import type { PageSummary } from "@/features/pages/page-data";
import { PageIcon } from "@/components/page-icon";

type BreadcrumbNavigationProps = {
  breadcrumbs: readonly PageSummary[];
  isSettings: boolean;
  isTrash: boolean;
  sidebarCollapsed: boolean;
  activeFavorite: boolean;
  onOpenSidebar: () => void;
  onOpenMobileSidebar: () => void;
  onToggleFavorite: () => void;
  onNavigate: () => void;
  workspaceHomeId?: string;
  actions?: ReactNode;
};

export function BreadcrumbNavigation({
  breadcrumbs,
  isSettings,
  isTrash,
  sidebarCollapsed,
  activeFavorite,
  onOpenSidebar,
  onOpenMobileSidebar,
  onToggleFavorite,
  onNavigate,
  workspaceHomeId,
  actions,
}: BreadcrumbNavigationProps) {
  return (
    <div className="workspace-topbar">
      <button aria-label="Seitenleiste öffnen" className="icon-button mobile-sidebar-open" onClick={onOpenMobileSidebar} type="button">
        <Menu aria-hidden="true" size={17} />
      </button>
      {sidebarCollapsed && (
        <button aria-label="Seitenleiste einblenden" className="icon-button desktop-sidebar-open" onClick={onOpenSidebar} type="button">
          <PanelLeftOpen aria-hidden="true" size={16} />
        </button>
      )}
      <nav aria-label="Brotkrumennavigation" className="breadcrumb-navigation">
        <Link className="breadcrumb-workspace" href={workspaceHomeId ? `/${workspaceHomeId}` : "/settings"} onClick={onNavigate}>My Workspace</Link>
        <ChevronRight aria-hidden="true" className="breadcrumb-separator" size={13} />
        {isSettings ? (
          <span aria-current="page" className="breadcrumb-current">Einstellungen</span>
        ) : isTrash ? (
          <span aria-current="page" className="breadcrumb-current">Papierkorb</span>
        ) : breadcrumbs.map((page, index) => {
          const current = index === breadcrumbs.length - 1;
          return (
            <span className="breadcrumb-item" key={page.id}>
              {index > 0 && <ChevronRight aria-hidden="true" className="breadcrumb-separator" size={13} />}
              {current ? (
                <span aria-current="page" className="breadcrumb-current">
                  <PageIcon className="breadcrumb-page-icon" name={page.icon ?? "file-text"} />
                  {page.title}
                </span>
              ) : <Link className="breadcrumb-link" href={`/${page.id}`} onClick={onNavigate}>{page.title}</Link>}
            </span>
          );
        })}
      </nav>
      {!isSettings && !isTrash && breadcrumbs.length > 0 && (
        <button
          aria-label={`${activeFavorite ? "Aus Favoriten entfernen" : "Zu Favoriten hinzufügen"}: ${breadcrumbs.at(-1)?.title}`}
          aria-pressed={activeFavorite}
          className="icon-button page-favorite-toggle"
          onClick={onToggleFavorite}
          title={activeFavorite ? "Aus Favoriten entfernen" : "Zu Favoriten hinzufügen"}
          type="button"
        >
          <Star aria-hidden="true" fill={activeFavorite ? "currentColor" : "none"} size={16} strokeWidth={1.8} />
        </button>
      )}
      {actions}
    </div>
  );
}