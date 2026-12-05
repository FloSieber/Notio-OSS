import { createHmac } from "node:crypto";
import { capPagePermissionForRole, type PagePermission } from "@/server/page-permission";
import type { WorkspaceRole } from "@/server/workspace-context";

export type AuditSnapshot = {
  workspaces: { id: string; ownerUserId: string | null }[];
  memberships: { workspaceId: string; userId: string; role: WorkspaceRole; accountStatus: string }[];
  pages: { id: string; workspaceId: string; parentId: string | null; deleted: boolean }[];
  grants: { workspaceId: string; pageId: string; userId: string; permission: PagePermission }[];
  databases: { id: string; workspaceId: string; pageId: string; deleted: boolean }[];
  records: { id: string; workspaceId: string; pageId: string; databaseId: string }[];
  referenceCounts: { workspaceId: string; kind: string; count: number }[];
  pageReferenceCounts: { workspaceId: string; pageId: string; kind: string; count: number }[];
  mediaReferences: { workspaceId: string; pageId: string; mediaId: string; kind: string }[];
  databaseReferences: { workspaceId: string; pageId: string; databaseId: string }[];
};

export type AuditPermission = PagePermission | "NONE";

function createPermissionEvaluator(snapshot: AuditSnapshot) {
  const pair = (...parts: string[]) => JSON.stringify(parts);
  const workspaces = new Map(snapshot.workspaces.map((item) => [item.id, item]));
  const members = new Map(snapshot.memberships.map((item) => [pair(item.workspaceId, item.userId), item]));
  const pages = new Map(snapshot.pages.map((item) => [pair(item.workspaceId, item.id), item]));
  const grants = new Map(snapshot.grants.map((item) => [pair(item.workspaceId, item.pageId, item.userId), item]));
  const records = new Map(snapshot.records.map((item) => [pair(item.workspaceId, item.pageId), item]));
  const databases = new Map(snapshot.databases.map((item) => [pair(item.workspaceId, item.id), item]));
  return (workspaceId: string, userId: string, pageId: string, includeDeleted = false): AuditPermission => {
    const workspace = workspaces.get(workspaceId);
    const membership = members.get(pair(workspaceId, userId));
    const owner = members.get(pair(workspaceId, workspace?.ownerUserId ?? ""));
    const page = pages.get(pair(workspaceId, pageId));
    if (!workspace?.ownerUserId || owner?.role !== "OWNER" || !membership || membership.accountStatus !== "ACTIVE" ||
        membership.role === "OWNER" && workspace.ownerUserId !== userId || !page || page.deleted && !includeDeleted) return "NONE";
    if (membership.role === "OWNER" || membership.role === "ADMIN") return "EDIT";
    const direct = grants.get(pair(workspaceId, pageId, userId));
    if (direct) return capPagePermissionForRole(direct.permission, membership.role) ?? "NONE";
    const record = records.get(pair(workspaceId, pageId));
    const database = databases.get(pair(workspaceId, record?.databaseId ?? ""));
    const container = pages.get(pair(workspaceId, database?.pageId ?? ""));
    if (!record || !database || database.deleted || !container || container.deleted || page.deleted) return "NONE";
    const inherited = grants.get(pair(workspaceId, container.id, userId));
    return capPagePermissionForRole(inherited?.permission ?? null, membership.role) ?? "NONE";
  };
}

export function currentPermission(snapshot: AuditSnapshot, workspaceId: string, userId: string, pageId: string, includeDeleted = false) {
  return createPermissionEvaluator(snapshot)(workspaceId, userId, pageId, includeDeleted);
}

function pseudonym(key: Buffer, kind: string, id: string) {
  return createHmac("sha256", key).update(kind).update("\0").update(id).digest("hex");
}

export function buildInventory(snapshot: AuditSnapshot, key: Buffer) {
  if (key.length !== 32) throw new Error("Der Berichtsschlüssel muss 32 Byte lang sein.");
  const entries = snapshot.workspaces.reduce((count, workspace) => count +
    snapshot.memberships.filter((member) => member.workspaceId === workspace.id).length *
    snapshot.pages.filter((page) => page.workspaceId === workspace.id).length, 0);
  if (entries > 1_000_000) throw new Error("Das Inventar überschreitet die sichere Grenze von einer Million Berechtigungskombinationen.");
  const pseudonymKey = createHmac("sha256", key).update("notio-access-audit-pseudonym-v1").digest();
  const id = (kind: string, value: string) => pseudonym(pseudonymKey, kind, value);
  const permissionFor = createPermissionEvaluator(snapshot);

  const workspaces = snapshot.workspaces.map((workspace) => {
    const members = snapshot.memberships.filter((member) => member.workspaceId === workspace.id);
    const pages = snapshot.pages.filter((page) => page.workspaceId === workspace.id);
    const databases = snapshot.databases.filter((database) => database.workspaceId === workspace.id);
    const records = snapshot.records.filter((record) => record.workspaceId === workspace.id);
    const grants = snapshot.grants.filter((grant) => grant.workspaceId === workspace.id);
    const pageById = new Map(pages.map((page) => [page.id, page]));
    const databaseById = new Map(databases.map((database) => [database.id, database]));
    const memberById = new Map(members.map((member) => [member.userId, member]));
    const owner = workspace.ownerUserId ? memberById.get(workspace.ownerUserId) : undefined;
    const anomalies: { kind: string; page?: string }[] = [];
    if (!workspace.ownerUserId || owner?.role !== "OWNER") anomalies.push({ kind: "invalid-workspace-owner" });
    if (members.some((member) => member.role === "OWNER" && member.userId !== workspace.ownerUserId)) anomalies.push({ kind: "conflicting-workspace-owner" });
    if (members.some((member) => member.accountStatus === "MISSING")) anomalies.push({ kind: "membership-without-user" });
    for (const grant of grants) {
      if (!pageById.has(grant.pageId) || !memberById.has(grant.userId)) anomalies.push({ kind: "orphan-grant", page: id("page", grant.pageId) });
    }
    for (const page of pages) {
      const visited = new Set([page.id]);
      let parentId = page.parentId;
      while (parentId) {
        if (visited.has(parentId)) {
          anomalies.push({ kind: "hierarchy-cycle", page: id("page", page.id) });
          break;
        }
        visited.add(parentId);
        const parent = pageById.get(parentId);
        if (!parent) {
          anomalies.push({ kind: "missing-or-cross-workspace-parent", page: id("page", page.id) });
          break;
        }
        if (!page.deleted && parent.deleted) anomalies.push({ kind: "active-page-under-deleted-parent", page: id("page", page.id) });
        parentId = parent.parentId;
      }
    }
    for (const record of records) {
      const page = pageById.get(record.pageId);
      const database = databaseById.get(record.databaseId);
      const container = database && pageById.get(database.pageId);
      if (!page || !database || !container) anomalies.push({ kind: "invalid-record-association", page: id("page", record.pageId) });
      else if (!page.deleted && (database.deleted || container.deleted)) anomalies.push({ kind: "active-record-under-deleted-database", page: id("page", record.pageId) });
    }
    for (const database of databases) {
      if (!pageById.has(database.pageId)) anomalies.push({ kind: "invalid-database-container", page: id("page", database.pageId) });
    }

    return {
      workspace: id("workspace", workspace.id),
      membersByRole: Object.fromEntries((["OWNER", "ADMIN", "EDITOR", "VIEWER"] as const).map((role) => [role, members.filter((member) => member.role === role).length])),
      inactiveMembers: members.filter((member) => member.accountStatus !== "ACTIVE").length,
      activePages: pages.filter((page) => !page.deleted).length,
      deletedPages: pages.filter((page) => page.deleted).length,
      rootPages: pages.filter((page) => !page.parentId).length,
      childPages: pages.filter((page) => Boolean(page.parentId)).length,
      pagesWithoutKnownOwner: pages.length,
      databasePages: databases.length,
      databaseRecords: records.length,
      directGrants: grants.length,
      references: snapshot.referenceCounts.filter((item) => item.workspaceId === workspace.id).map(({ kind, count }) => ({ kind, count })),
      databases: databases.map((database) => ({
        database: id("database", database.id),
        page: id("page", database.pageId),
        deleted: database.deleted,
      })),
      records: records.map((record) => ({
        record: id("record", record.id),
        page: id("page", record.pageId),
        database: id("database", record.databaseId),
      })),
      mediaReferences: snapshot.mediaReferences.filter((item) => item.workspaceId === workspace.id).map((reference) => ({
        page: id("page", reference.pageId), media: id("media", reference.mediaId), kind: reference.kind,
      })),
      databaseReferences: snapshot.databaseReferences.filter((item) => item.workspaceId === workspace.id).map((reference) => ({
        page: id("page", reference.pageId), database: id("database", reference.databaseId),
      })),
      pages: pages.map((page) => ({
        page: id("page", page.id),
        parent: page.parentId ? id("page", page.parentId) : null,
        deleted: page.deleted,
        ownership: "UNRESOLVED" as const,
        database: databases.some((database) => database.pageId === page.id),
        record: records.some((record) => record.pageId === page.id),
        references: snapshot.pageReferenceCounts.filter((item) => item.workspaceId === workspace.id && item.pageId === page.id).map(({ kind, count }) => ({ kind, count })),
      })),
      grants: grants.map((grant) => ({ page: id("page", grant.pageId), user: id("user", grant.userId), permission: grant.permission })),
      permissions: members.flatMap((member) => pages.map((page) => ({
        user: id("user", member.userId),
        page: id("page", page.id),
        role: member.role,
        accountActive: member.accountStatus === "ACTIVE",
        active: permissionFor(workspace.id, member.userId, page.id),
        includingDeleted: permissionFor(workspace.id, member.userId, page.id, true),
      }))),
      anomalies,
    };
  });
  const knownWorkspaces = new Set(snapshot.workspaces.map((workspace) => workspace.id));
  const orphanedRows = [
    ...snapshot.memberships, ...snapshot.pages, ...snapshot.grants, ...snapshot.databases, ...snapshot.records,
    ...snapshot.referenceCounts, ...snapshot.pageReferenceCounts, ...snapshot.mediaReferences, ...snapshot.databaseReferences,
  ].filter((row) => !knownWorkspaces.has(row.workspaceId)).length;
  return { schemaVersion: 1, policy: "current-workspace-page-access", ownership: "not-stored-unresolved", orphanedRows, workspaces };
}
