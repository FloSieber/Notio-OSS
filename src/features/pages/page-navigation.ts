import type { PageSummary } from "./page-data";

export function getPageById(pages: readonly PageSummary[], pageId: string) {
  return pages.find((page) => page.id === pageId);
}

export function getChildPages(pages: readonly PageSummary[], parentId: string | null) {
  return pages.filter((page) => page.parentId === parentId);
}

export function getBreadcrumbs(pages: readonly PageSummary[], pageId: string) {
  const breadcrumbs: PageSummary[] = [];
  const visited = new Set<string>();
  let page = getPageById(pages, pageId);

  while (page && !visited.has(page.id)) {
    visited.add(page.id);
    breadcrumbs.unshift(page);
    page = page.parentId ? getPageById(pages, page.parentId) : undefined;
  }

  return breadcrumbs;
}

export function searchPages(pages: readonly PageSummary[], query: string) {
  const normalizedQuery = query.trim().toLocaleLowerCase();
  if (!normalizedQuery) return [];

  return pages.filter((page) =>
    `${page.title} ${page.description}`.toLocaleLowerCase().includes(normalizedQuery),
  );
}

export function toggleFavorite(favoriteIds: readonly string[], pageId: string) {
  return favoriteIds.includes(pageId)
    ? favoriteIds.filter((favoriteId) => favoriteId !== pageId)
    : [...favoriteIds, pageId];
}

export function getPageIdFromPathname(pathname: string) {
  const segments = pathname.split("/").filter(Boolean);
  return segments.length === 1 ? segments[0] : undefined;
}