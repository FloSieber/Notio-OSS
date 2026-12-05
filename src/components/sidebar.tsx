"use client";

import Link from "next/link";
import { useState } from "react";
import { FilePlus2, House, Plus, Search, Settings2, Table2, Trash2, UserRound, UsersRound } from "lucide-react";
import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useDroppable, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, sortableKeyboardCoordinates, verticalListSortingStrategy } from "@dnd-kit/sortable";
import type { ReactNode } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { PageSummary } from "@/features/pages/page-data";
import { getChildPages } from "@/features/pages/page-navigation";
import { SidebarPageItem } from "@/components/sidebar-page-item";
import { SidebarSection } from "@/components/sidebar-section";
import { WorkspaceSwitcher } from "@/components/workspace-switcher";
import type { WorkspaceRole } from "@/server/workspace-context";

type SidebarProps = {
  pages: readonly PageSummary[];
  activePageId?: string;
  isSettings: boolean;
  isAccount: boolean;
  isMembers: boolean;
  isTrash: boolean;
  sidebarCollapsed: boolean;
  mobileOpen: boolean;
  searchShortcutLabel: string | null;
  favoriteIds: readonly string[];
  expandedPageIds: readonly string[];
  expandedSectionIds: readonly string[];
  onToggleSidebar: () => void;
  onCloseMobile: () => void;
  onOpenSearch: () => void;
  onToggleFavorite: (pageId: string) => void;
  onTogglePage: (pageId: string) => void;
  onToggleSection: (sectionId: string) => void;
  onCreatePage: (parentId: string | null) => void;
  onCreateDatabase?: (title: string) => void;
  onDuplicatePage: (pageId: string) => void;
  navigationError?: string | null;
  onMovePage: (pageId: string, parentId: string | null, targetIndex: number) => void;
  workspaces: readonly { id: string; name: string; role: WorkspaceRole }[];
  activeWorkspaceId: string;
  workspaceRole: WorkspaceRole;
};

function RootPageDropArea({ children }: { children: ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: "root-pages" });
  return <ul className="sidebar-page-list" data-drop-active={isOver} ref={setNodeRef}>{children}</ul>;
}

export function Sidebar({
  pages,
  activePageId,
  isSettings,
  isAccount,
  isMembers,
  isTrash,
  sidebarCollapsed,
  mobileOpen,
  searchShortcutLabel,
  favoriteIds,
  expandedPageIds,
  expandedSectionIds,
  onToggleSidebar,
  onCloseMobile,
  onOpenSearch,
  onToggleFavorite,
  onTogglePage,
  onToggleSection,
  onCreatePage,
  onCreateDatabase,
  onDuplicatePage,
  navigationError,
  onMovePage,
  workspaces,
  activeWorkspaceId,
  workspaceRole,
}: SidebarProps) {
  const homePage = pages.find((page) => page.parentId === null) ?? pages[0];
  const favoritePages = pages.filter((page) => favoriteIds.includes(page.id));
  const rootPages = getChildPages(pages, null);
  const favoritesExpanded = expandedSectionIds.includes("favorites");
  const privateExpanded = expandedSectionIds.includes("private");
  const [createMenuOpen, setCreateMenuOpen] = useState(false);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  function handleDragEnd(event: DragEndEvent) {
    if (!event.over) return;
    const movingPageId = String(event.active.id);
    const movingPage = pages.find((page) => page.id === movingPageId);
    if (!movingPage) return;
    if (event.over.id === "root-pages") {
      onMovePage(movingPageId, null, rootPages.filter((page) => page.id !== movingPageId).length);
      return;
    }

    const target = pages.find((page) => page.id === String(event.over?.id));
    if (!target || target.id === movingPageId) return;
    if (event.delta.x > 64) {
      onMovePage(movingPageId, target.id, getChildPages(pages, target.id).filter((page) => page.id !== movingPageId).length);
      return;
    }

    const siblings = getChildPages(pages, target.parentId).filter((page) => page.id !== movingPageId);
    const targetIndex = siblings.findIndex((page) => page.id === target.id);
    if (targetIndex < 0) return;
    onMovePage(movingPageId, target.parentId, targetIndex + (event.delta.y > 0 ? 1 : 0));
  }

  return (
    <DndContext id="workspace-page-tree-dnd" collisionDetection={closestCenter} onDragEnd={handleDragEnd} sensors={sensors}>
    <aside
      aria-label="Arbeitsbereich-Navigation"
      className="workspace-sidebar"
      data-collapsed={sidebarCollapsed}
      data-mobile-open={mobileOpen}
    >
      <div className="sidebar-inner">
        <WorkspaceSwitcher
          activeWorkspaceId={activeWorkspaceId}
          onCloseMobile={onCloseMobile}
          onToggleSidebar={onToggleSidebar}
          sidebarCollapsed={sidebarCollapsed}
          workspaces={workspaces}
          workspaceRole={workspaceRole}
        />
        <div className="sidebar-scroll-area">
          <nav aria-label="Hauptnavigation" className="sidebar-primary-nav">
            <button className="sidebar-nav-item" onClick={onOpenSearch} type="button">
              <Search aria-hidden="true" size={16} strokeWidth={1.8} />
              <span>Suche</span>
              {searchShortcutLabel && <kbd className="sidebar-shortcut">{searchShortcutLabel}</kbd>}
            </button>
            <Link
              aria-current={homePage && activePageId === homePage.id ? "page" : undefined}
              className="sidebar-nav-item"
              href={homePage ? `/${homePage.id}` : "/settings"}
              onClick={onCloseMobile}
            >
              <House aria-hidden="true" size={16} strokeWidth={1.8} />
              <span>Startseite</span>
            </Link>
            {workspaceRole === "OWNER" || workspaceRole === "ADMIN" ? (
              <Link
                aria-current={isMembers ? "page" : undefined}
                className="sidebar-nav-item"
                href="/settings/members"
                onClick={onCloseMobile}
              >
                <UsersRound aria-hidden="true" size={16} strokeWidth={1.8} />
                <span>Mitglieder</span>
              </Link>
            ) : (
              <button aria-disabled="true" className="sidebar-nav-item sidebar-nav-item-disabled" disabled title="Nur Owner und Admins verwalten Mitglieder" type="button">
                <UsersRound aria-hidden="true" size={16} strokeWidth={1.8} />
                <span>Mitglieder</span>
              </button>
            )}
            <Link
              aria-current={isSettings ? "page" : undefined}
              className="sidebar-nav-item"
              href="/settings"
              onClick={onCloseMobile}
            >
              <Settings2 aria-hidden="true" size={16} strokeWidth={1.8} />
              <span>Einstellungen</span>
            </Link>
            <Link
              aria-current={isAccount ? "page" : undefined}
              className="sidebar-nav-item"
              href="/settings/account"
              onClick={onCloseMobile}
            >
              <UserRound aria-hidden="true" size={16} strokeWidth={1.8} />
              <span>Konto</span>
            </Link>
          </nav>

          <Popover open={createMenuOpen} onOpenChange={setCreateMenuOpen}>
            <PopoverTrigger asChild>
              <button aria-expanded={createMenuOpen} aria-haspopup="menu" className="sidebar-nav-item" type="button">
                <Plus aria-hidden="true" size={16} strokeWidth={1.8} />
                <span>Erstellen</span>
              </button>
            </PopoverTrigger>
            <PopoverContent align="start" className="sidebar-create-menu" side="right" sideOffset={6}>
              <div aria-label="Neu erstellen" role="menu">
                <button onClick={() => { setCreateMenuOpen(false); onCloseMobile(); onCreatePage(null); }} role="menuitem" type="button">
                  <FilePlus2 aria-hidden="true" size={15} />
                  <span>Seite</span>
                </button>
                {onCreateDatabase && (
                  <button onClick={() => { setCreateMenuOpen(false); onCloseMobile(); onCreateDatabase("Neue Datenbank"); }} role="menuitem" type="button">
                    <Table2 aria-hidden="true" size={15} />
                    <span>Datenbank: Tabelle</span>
                  </button>
                )}
              </div>
            </PopoverContent>
          </Popover>
          {navigationError && <p className="sidebar-error" role="alert">{navigationError}</p>}

          <div className="sidebar-sections">
            <SidebarSection
              expanded={favoritesExpanded}
              id="favorites"
              onToggle={onToggleSection}
              title="Favoriten"
            >
              {favoritePages.length ? (
                <ul className="sidebar-page-list">
                  {favoritePages.map((page) => (
                    <SidebarPageItem
                      activePageId={activePageId}
                      expandedPageIds={expandedPageIds}
                      favoriteIds={favoriteIds}
                      key={page.id}
                      onNavigate={onCloseMobile}
                      onCreatePage={onCreatePage}
                      onDuplicatePage={onDuplicatePage}
                      onMovePage={onMovePage}
                      onToggleExpanded={onTogglePage}
                      onToggleFavorite={onToggleFavorite}
                      page={page}
                      pages={pages}
                      showChildren={false}
                      dragEnabled={false}
                    />
                  ))}
                </ul>
              ) : <p className="sidebar-empty-section">Noch keine Favoriten</p>}
            </SidebarSection>

            <SidebarSection expanded={privateExpanded} id="private" onToggle={onToggleSection} title="Privat">
              <SortableContext items={pages.map((page) => page.id)} strategy={verticalListSortingStrategy}>
                <RootPageDropArea>
                  {rootPages.map((page) => (
                    <SidebarPageItem
                      activePageId={activePageId}
                      expandedPageIds={expandedPageIds}
                      favoriteIds={favoriteIds}
                      key={page.id}
                      onNavigate={onCloseMobile}
                      onCreatePage={onCreatePage}
                      onDuplicatePage={onDuplicatePage}
                      onMovePage={onMovePage}
                      onToggleExpanded={onTogglePage}
                      onToggleFavorite={onToggleFavorite}
                      page={page}
                      pages={pages}
                      dragEnabled
                    />
                  ))}
                </RootPageDropArea>
              </SortableContext>
            </SidebarSection>
          </div>
        </div>
        <div className="sidebar-bottom">
          <Link
            aria-current={isTrash ? "page" : undefined}
            className="sidebar-nav-item"
            href="/trash"
            onClick={onCloseMobile}
          >
            <Trash2 aria-hidden="true" size={16} strokeWidth={1.8} />
            <span>Papierkorb</span>
          </Link>
        </div>
      </div>
    </aside>
    </DndContext>
  );
}