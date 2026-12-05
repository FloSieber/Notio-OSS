import { describe, expect, it } from "vitest";
import { buildInventory, currentPermission, type AuditSnapshot } from "./inventory";
import { compareHypotheticalAccess, inspectHypotheticalMappings } from "./comparison";

const snapshot: AuditSnapshot = {
  workspaces: [{ id: "w", ownerUserId: "owner" }, { id: "other", ownerUserId: "other-owner" }],
  memberships: [
    { workspaceId: "w", userId: "owner", role: "OWNER", accountStatus: "ACTIVE" },
    { workspaceId: "w", userId: "admin", role: "ADMIN", accountStatus: "ACTIVE" },
    { workspaceId: "w", userId: "editor", role: "EDITOR", accountStatus: "ACTIVE" },
    { workspaceId: "w", userId: "viewer", role: "VIEWER", accountStatus: "ACTIVE" },
    { workspaceId: "w", userId: "inactive", role: "ADMIN", accountStatus: "DISABLED" },
    { workspaceId: "other", userId: "other-owner", role: "OWNER", accountStatus: "ACTIVE" },
  ],
  pages: [
    { id: "root", workspaceId: "w", parentId: null, deleted: false },
    { id: "child", workspaceId: "w", parentId: "root", deleted: false },
    { id: "deleted", workspaceId: "w", parentId: null, deleted: true },
    { id: "container", workspaceId: "w", parentId: null, deleted: false },
    { id: "record", workspaceId: "w", parentId: null, deleted: false },
    { id: "deleted-record", workspaceId: "w", parentId: null, deleted: true },
    { id: "other-page", workspaceId: "other", parentId: null, deleted: false },
  ],
  grants: [
    { workspaceId: "w", pageId: "root", userId: "editor", permission: "READ" },
    { workspaceId: "w", pageId: "container", userId: "editor", permission: "EDIT" },
    { workspaceId: "w", pageId: "container", userId: "viewer", permission: "EDIT" },
    { workspaceId: "w", pageId: "record", userId: "editor", permission: "READ" },
    { workspaceId: "w", pageId: "deleted", userId: "editor", permission: "EDIT" },
  ],
  databases: [{ id: "db", workspaceId: "w", pageId: "container", deleted: false }],
  records: [
    { id: "r", workspaceId: "w", pageId: "record", databaseId: "db" },
    { id: "r2", workspaceId: "w", pageId: "deleted-record", databaseId: "db" },
  ],
  referenceCounts: [{ workspaceId: "w", kind: "comments", count: 2 }],
  pageReferenceCounts: [{ workspaceId: "w", pageId: "root", kind: "comments", count: 2 }],
  mediaReferences: [{ workspaceId: "w", pageId: "root", mediaId: "media", kind: "COVER" }],
  databaseReferences: [{ workspaceId: "w", pageId: "root", databaseId: "db" }],
};

describe("current access inventory", () => {
  it("matches role caps, direct precedence, container inheritance and workspace isolation", () => {
    expect(currentPermission(snapshot, "w", "owner", "child")).toBe("EDIT");
    expect(currentPermission(snapshot, "w", "admin", "child")).toBe("EDIT");
    expect(currentPermission(snapshot, "w", "editor", "root")).toBe("READ");
    expect(currentPermission(snapshot, "w", "editor", "child")).toBe("NONE");
    expect(currentPermission(snapshot, "w", "editor", "record")).toBe("READ");
    expect(currentPermission(snapshot, "w", "viewer", "record")).toBe("READ");
    expect(currentPermission(snapshot, "w", "inactive", "root")).toBe("NONE");
    expect(currentPermission(snapshot, "w", "removed", "root")).toBe("NONE");
    expect(currentPermission(snapshot, "w", "editor", "other-page")).toBe("NONE");
  });

  it("distinguishes active access from includeDeleted and requires active database containers", () => {
    expect(currentPermission(snapshot, "w", "editor", "deleted")).toBe("NONE");
    expect(currentPermission(snapshot, "w", "editor", "deleted", true)).toBe("EDIT");
    expect(currentPermission(snapshot, "w", "viewer", "deleted-record", true)).toBe("NONE");
    expect(currentPermission(snapshot, "w", "owner", "deleted-record", true)).toBe("EDIT");
    const deletedContainer = { ...snapshot, databases: [{ ...snapshot.databases[0], deleted: true }] };
    expect(currentPermission(deletedContainer, "w", "viewer", "record")).toBe("NONE");
    expect(currentPermission(deletedContainer, "w", "editor", "record")).toBe("READ");
  });

  it("fails closed when the owner anchor is missing or inconsistent", () => {
    const broken = { ...snapshot, workspaces: [{ id: "w", ownerUserId: "missing" }] };
    expect(currentPermission(broken, "w", "admin", "root")).toBe("NONE");
    const report = buildInventory(broken, Buffer.alloc(32, 1));
    expect(report.workspaces[0].anomalies).toContainEqual({ kind: "invalid-workspace-owner" });
    expect(report.workspaces[0].pagesWithoutKnownOwner).toBe(6);
  });

  it("reports pseudonymized relationships and hierarchy conflicts without content or raw identifiers", () => {
    const invalid = { ...snapshot, pages: [...snapshot.pages, { id: "orphan", workspaceId: "w", parentId: "missing", deleted: false }] };
    const report = buildInventory(invalid, Buffer.alloc(32, 1));
    expect(report.workspaces[0].anomalies).toContainEqual(expect.objectContaining({ kind: "missing-or-cross-workspace-parent" }));
    expect(report.workspaces[0].permissions).toHaveLength(35);
    expect(report.workspaces[0].pages.every((page) => page.ownership === "UNRESOLVED")).toBe(true);
    expect(report.workspaces[0].pages[0].references).toEqual([{ kind: "comments", count: 2 }]);
    expect(report.workspaces[0].mediaReferences[0].page).toBe(report.workspaces[0].pages[0].page);
    expect(report.workspaces[0].databaseReferences[0].database).toBe(report.workspaces[0].databases[0].database);
    expect(JSON.stringify(report)).not.toContain('"editor"');
    expect(JSON.stringify(report)).not.toContain('"root"');
    expect(JSON.stringify(report)).not.toContain("content");
  });

  it("reports cyclic hierarchies rather than following them indefinitely", () => {
    const cyclic = { ...snapshot, pages: snapshot.pages.map((page) => page.id === "root" ? { ...page, parentId: "child" } : page) };
    const report = buildInventory(cyclic, Buffer.alloc(32, 1));
    expect(report.workspaces[0].anomalies.filter((item) => item.kind === "hierarchy-cycle")).toHaveLength(2);
  });
});

describe("hypothetical migration comparison", () => {
  it("finds unresolved, contradictory and conflicting parent/record mappings without classifying them", () => {
    const common = { workspace: "w", parent: null, databasePage: null, owner: null, teamspace: null };
    const result = inspectHypotheticalMappings([
      { ...common, page: "parent", scope: "PRIVATE", owner: "owner" },
      { ...common, page: "child", parent: "parent", scope: "WORKSPACE" },
      { ...common, page: "record", databasePage: "parent", scope: "WORKSPACE" },
      { ...common, page: "unknown", scope: "UNRESOLVED" },
      { ...common, page: "invalid", scope: "PRIVATE" },
    ]);
    expect(result.blocked).toBe(true);
    expect(result.unresolved).toEqual([{ workspace: "w", page: "unknown" }]);
    expect(result.conflicts.map((item) => item.kind)).toEqual(["PARENT_SCOPE", "RECORD_SCOPE", "INVALID_ASSIGNMENT"]);
  });

  it("blocks expansions, unresolved mappings and hierarchy conflicts", () => {
    const base = [
      { workspace: "w", user: "a", page: "p", permission: "READ" as const },
      { workspace: "w", user: "b", page: "p", permission: "EDIT" as const },
      { workspace: "w", user: "c", page: "p", permission: "NONE" as const },
    ];
    const target = [
      { ...base[0], permission: "EDIT" as const },
      { ...base[1], permission: "READ" as const },
      { ...base[2], permission: "NONE" as const },
    ];
    const result = compareHypotheticalAccess(base, target, [{ workspace: "w", page: "p", kind: "RECORD_SCOPE" }]);
    expect(result).toMatchObject({ model: "HYPOTHETICAL_NOT_PRODUCTION", critical: true, blocked: true });
    expect(result.changes.map((change) => change.kind)).toEqual(["EXPANDED", "REVOKED", "UNCHANGED"]);
    expect(compareHypotheticalAccess(base, []).changes.every((change) => change.kind === "UNRESOLVED")).toBe(true);
    expect(compareHypotheticalAccess([], target).changes.every((change) => change.kind === "UNRESOLVED")).toBe(true);
    expect(() => compareHypotheticalAccess([...base, base[0]], [])).toThrow("Doppelte");
  });
});
