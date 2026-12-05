"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { BreadcrumbNavigation } from "@/components/breadcrumb-navigation";
import { NotificationCenter } from "@/components/notification-center";
import { SearchDialog } from "@/components/search-dialog";
import { Sidebar } from "@/components/sidebar";
import type { PageSummary } from "@/features/pages/page-data";
import type { WorkspaceRole } from "@/server/workspace-context";
import { detectShortcutPlatform, getSearchShortcutLabel, matchesSearchShortcut, type ShortcutPlatform } from "@/lib/keyboard-shortcuts";
import {
  getBreadcrumbs,
  getPageById,
  getPageIdFromPathname,
  toggleFavorite,
} from "@/features/pages/page-navigation";

const favoriteStorageKey = "notio-oss:favorites";
const expandedPagesStorageKey = "notio-oss:expanded-pages";
const expandedSectionsStorageKey = "notio-oss:expanded-sections";
const sidebarStorageKey = "notio-oss:sidebar-collapsed";

function readStoredIds(key: string, fallback: string[]) {
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(key) ?? "null");
    if (!Array.isArray(value) || !value.every((item) => typeof item === "string")) return fallback;
    return value;
  } catch {
    return fallback;
  }
}

type WorkspaceSummary = { id: string; name: string; role: WorkspaceRole };

export function WorkspaceLayout({
  children,
  pages,
  workspaces = [],
  activeWorkspaceId = "",
  workspaceRole = "VIEWER",
}: {
  children: ReactNode;
  pages: readonly PageSummary[];
  workspaces?: readonly WorkspaceSummary[];
  activeWorkspaceId?: string;
  workspaceRole?: WorkspaceRole;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const pageId = getPageIdFromPathname(pathname);
  const activePage = pageId ? getPageById(pages, pageId) : undefined;
  const breadcrumbs = activePage ? getBreadcrumbs(pages, activePage.id) : [];
  const workspaceHomeId = pages.find((page) => page.parentId === null)?.id ?? pages[0]?.id;
  const isSettings = pathname === "/settings";
  const isAccount = pathname === "/settings/account";
  const isTrash = pathname === "/trash";
  const isMembers = pathname === "/settings/members";
  const defaultFavorites = pages.filter((page) => page.defaultFavorite).map((page) => page.id);
  const defaultExpandedPages = pages
    .filter((page) => pages.some((candidate) => candidate.parentId === page.id))
    .map((page) => page.id);
  const [favoriteIds, setFavoriteIds] = useState(defaultFavorites);
  const [expandedPageIds, setExpandedPageIds] = useState(defaultExpandedPages);
  const [expandedSectionIds, setExpandedSectionIds] = useState(["favorites", "private"]);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [shortcutPlatform, setShortcutPlatform] = useState<ShortcutPlatform>("unknown");
  const [hasRestoredState, setHasRestoredState] = useState(false);
  const [navigationError, setNavigationError] = useState<string | null>(null);
  const databaseCreationInFlightRef = useRef(false);

  useEffect(() => {
    const validIds = new Set(pages.map((page) => page.id));
    setFavoriteIds(readStoredIds(favoriteStorageKey, defaultFavorites).filter((id) => validIds.has(id)));
    setExpandedPageIds(readStoredIds(expandedPagesStorageKey, defaultExpandedPages).filter((id) => validIds.has(id)));
    setExpandedSectionIds(readStoredIds(expandedSectionsStorageKey, ["favorites", "private"]));
    try {
      setSidebarCollapsed(window.localStorage.getItem(sidebarStorageKey) === "true");
    } catch {
      setSidebarCollapsed(false);
    }
    setHasRestoredState(true);
  }, [pages]);

  useEffect(() => {
    setShortcutPlatform(detectShortcutPlatform(navigator));
  }, []);

  useEffect(() => {
    if (!hasRestoredState) return;
    try {
      window.localStorage.setItem(favoriteStorageKey, JSON.stringify(favoriteIds));
      window.localStorage.setItem(expandedPagesStorageKey, JSON.stringify(expandedPageIds));
      window.localStorage.setItem(expandedSectionsStorageKey, JSON.stringify(expandedSectionIds));
      window.localStorage.setItem(sidebarStorageKey, String(sidebarCollapsed));
    } catch {
      // The in-memory controls remain usable when browser storage is unavailable.
    }
  }, [expandedPageIds, expandedSectionIds, favoriteIds, hasRestoredState, sidebarCollapsed]);

  useEffect(() => {
    setMobileSidebarOpen(false);
  }, [pathname]);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (matchesSearchShortcut(event, shortcutPlatform)) {
        event.preventDefault();
        setSearchOpen(true);
      }
      if (event.key === "Escape") {
        setSearchOpen(false);
        setMobileSidebarOpen(false);
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [shortcutPlatform]);

  function handleToggleFavorite(targetPageId: string) {
    setFavoriteIds((currentIds) => toggleFavorite(currentIds, targetPageId));
  }

  function handleTogglePage(targetPageId: string) {
    setExpandedPageIds((currentIds) => toggleFavorite(currentIds, targetPageId));
  }

  function handleToggleSection(sectionId: string) {
    setExpandedSectionIds((currentIds) => toggleFavorite(currentIds, sectionId));
  }

  async function handleCreatePage(parentId: string | null) {
    setNavigationError(null);
    try {
      const response = await fetch("/api/pages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ parentId }),
      });
      const result: unknown = await response.json();
      if (!response.ok || typeof result !== "object" || result === null || !("page" in result)) {
        const message = typeof result === "object" && result !== null && "error" in result && typeof result.error === "string"
          ? result.error
          : "Seite konnte nicht erstellt werden.";
        setNavigationError(message);
        return;
      }
      const createdPage = result.page;
      if (typeof createdPage !== "object" || createdPage === null || !("id" in createdPage) || typeof createdPage.id !== "string") {
        setNavigationError("Die Serverantwort für die neue Seite war ungültig.");
        return;
      }
      router.push(`/${createdPage.id}`);
      router.refresh();
    } catch {
      setNavigationError("Keine Verbindung zur Datenbank. Die Seite wurde nicht erstellt.");
    }
  }

  async function handleCreateDatabase(title: string) {
    if (databaseCreationInFlightRef.current) return;
    databaseCreationInFlightRef.current = true;
    setNavigationError(null);
    try {
      const response = await fetch("/api/databases", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, parentId: null }),
      });
      const result: unknown = await response.json();
      const payload = typeof result === "object" && result !== null ? result : null;
      if (!response.ok || typeof payload !== "object" || payload === null || !("pageId" in payload) || typeof payload.pageId !== "string") {
        const message = typeof result === "object" && result !== null && "error" in result && typeof result.error === "string"
          ? result.error
          : "Datenbank konnte nicht erstellt werden.";
        setNavigationError(message);
        return;
      }
      router.push(`/${payload.pageId}`);
      router.refresh();
    } catch {
      setNavigationError("Keine Verbindung zur Datenbank. Die Datenbank wurde nicht erstellt.");
    } finally {
      databaseCreationInFlightRef.current = false;
    }
  }

  async function handleMovePage(targetPageId: string, parentId: string | null, targetIndex: number) {
    setNavigationError(null);
    try {
      const response = await fetch(`/api/pages/${targetPageId}/move`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ parentId, targetIndex }),
      });
      const result: unknown = await response.json();
      if (!response.ok) {
        setNavigationError(typeof result === "object" && result !== null && "error" in result && typeof result.error === "string"
          ? result.error
          : "Seite konnte nicht verschoben werden.");
        return;
      }
      router.refresh();
    } catch {
      setNavigationError("Keine Verbindung zur Datenbank. Die Seitenreihenfolge wurde nicht geändert.");
    }
  }

  async function handleDuplicatePage(targetPageId: string) {
    const includeChildren = window.confirm("Unterseiten ebenfalls duplizieren?");
    setNavigationError(null);
    try {
      const response = await fetch(`/api/pages/${targetPageId}/duplicate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ includeChildren }),
      });
      const result: unknown = await response.json();
      if (!response.ok || typeof result !== "object" || result === null || !("page" in result) ||
        typeof result.page !== "object" || result.page === null || !("id" in result.page) || typeof result.page.id !== "string") {
        setNavigationError(typeof result === "object" && result !== null && "error" in result && typeof result.error === "string"
          ? result.error
          : "Seite konnte nicht dupliziert werden.");
        return;
      }
      router.push(`/${result.page.id}`);
      router.refresh();
    } catch {
      setNavigationError("Keine Verbindung zur Datenbank. Die Seite wurde nicht dupliziert.");
    }
  }

  return (
    <div className="workspace-frame">
      <Sidebar
        activePageId={activePage?.id}
        expandedPageIds={expandedPageIds}
        expandedSectionIds={expandedSectionIds}
        favoriteIds={favoriteIds}
        isSettings={isSettings}
        isAccount={isAccount}
        isMembers={isMembers}
        isTrash={isTrash}
        mobileOpen={mobileSidebarOpen}
        onCloseMobile={() => setMobileSidebarOpen(false)}
        onOpenSearch={() => setSearchOpen(true)}
        onToggleFavorite={handleToggleFavorite}
        onTogglePage={handleTogglePage}
        onToggleSection={handleToggleSection}
        onCreatePage={handleCreatePage}
        onCreateDatabase={handleCreateDatabase}
        navigationError={navigationError}
        onMovePage={handleMovePage}
        onDuplicatePage={handleDuplicatePage}
        onToggleSidebar={() => setSidebarCollapsed((isCollapsed) => !isCollapsed)}
        pages={pages}
        workspaces={workspaces}
        activeWorkspaceId={activeWorkspaceId}
        workspaceRole={workspaceRole}
        sidebarCollapsed={sidebarCollapsed}
        searchShortcutLabel={getSearchShortcutLabel(shortcutPlatform)}
      />
      {mobileSidebarOpen && (
        <button
          aria-label="Navigation schließen"
          className="sidebar-scrim"
          onClick={() => setMobileSidebarOpen(false)}
          type="button"
        />
      )}
      <div className="workspace-main">
        <BreadcrumbNavigation
          actions={activeWorkspaceId ? <NotificationCenter key={activeWorkspaceId} /> : null}
          activeFavorite={activePage ? favoriteIds.includes(activePage.id) : false}
          breadcrumbs={breadcrumbs}
          isSettings={isSettings}
          isTrash={isTrash}
          onNavigate={() => setMobileSidebarOpen(false)}
          onOpenMobileSidebar={() => setMobileSidebarOpen(true)}
          onOpenSidebar={() => setSidebarCollapsed(false)}
          onToggleFavorite={() => { if (activePage) handleToggleFavorite(activePage.id); }}
          workspaceHomeId={workspaceHomeId}
          sidebarCollapsed={sidebarCollapsed}
        />
        <main className="workspace-content">{children}</main>
      </div>
      <SearchDialog
        onClose={() => setSearchOpen(false)}
        onNavigate={() => {
          setSearchOpen(false);
          setMobileSidebarOpen(false);
        }}
        open={searchOpen}
      />
    </div>
  );
}