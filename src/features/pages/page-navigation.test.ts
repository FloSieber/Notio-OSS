import { describe, expect, it } from "vitest";
import { examplePages } from "./page-data";
import {
  getBreadcrumbs,
  getChildPages,
  getPageIdFromPathname,
  searchPages,
  toggleFavorite,
} from "./page-navigation";

describe("example page navigation", () => {
  it("derives nested pages from parent IDs", () => {
    expect(getChildPages(examplePages, "projects").map((page) => page.id)).toEqual([
      "product-development",
      "ideas-notes",
      "tasks",
      "knowledge-base",
    ]);
  });

  it("builds breadcrumbs from the root to a nested page", () => {
    expect(getBreadcrumbs(examplePages, "documentation").map((page) => page.title)).toEqual([
      "Projekte",
      "Wissensdatenbank",
      "Dokumentation",
    ]);
  });

  it("returns no breadcrumbs for an unknown page", () => {
    expect(getBreadcrumbs(examplePages, "missing-page")).toEqual([]);
  });

  it("searches titles and descriptions without case sensitivity", () => {
    expect(searchPages(examplePages, "  DOKUMENTATION ").map((page) => page.id)).toEqual([
      "knowledge-base",
      "documentation",
    ]);
    expect(searchPages(examplePages, "   ")).toEqual([]);
  });

  it("toggles a favorite without duplicating IDs", () => {
    expect(toggleFavorite(["welcome"], "welcome")).toEqual([]);
    expect(toggleFavorite(["welcome"], "projects")).toEqual(["welcome", "projects"]);
  });

  it("maps a single URL segment to a page ID", () => {
    expect(getPageIdFromPathname("/welcome")).toBe("welcome");
    expect(getPageIdFromPathname("/")).toBeUndefined();
    expect(getPageIdFromPathname("/projects/child")).toBeUndefined();
  });
});