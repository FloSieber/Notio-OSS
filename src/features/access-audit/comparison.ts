import type { AuditPermission } from "./inventory";

export type AccessEntry = { workspace: string; user: string; page: string; permission: AuditPermission };
export type HypotheticalEntry = Omit<AccessEntry, "permission"> & { permission: AuditPermission | "UNRESOLVED" };
export type MappingConflict = { workspace: string; page: string; kind: "PARENT_SCOPE" | "RECORD_SCOPE" | "MISSING_PARENT" | "MISSING_CONTAINER" | "INVALID_ASSIGNMENT" };
export type HypotheticalMapping = {
  workspace: string;
  page: string;
  parent: string | null;
  databasePage: string | null;
  scope: "PRIVATE" | "WORKSPACE" | "TEAMSPACE" | "UNRESOLVED";
  owner: string | null;
  teamspace: string | null;
};

export function inspectHypotheticalMappings(mappings: HypotheticalMapping[]) {
  const key = (workspace: string, page: string) => JSON.stringify([workspace, page]);
  const index = new Map<string, HypotheticalMapping>();
  for (const mapping of mappings) {
    const id = key(mapping.workspace, mapping.page);
    if (index.has(id)) throw new Error("Doppelte hypothetische Seitenzuordnung.");
    index.set(id, mapping);
  }
  const conflicts: MappingConflict[] = [];
  const unresolved: { workspace: string; page: string }[] = [];
  const comparable = (a: HypotheticalMapping, b: HypotheticalMapping) =>
    a.scope === b.scope && a.owner === b.owner && a.teamspace === b.teamspace;
  for (const item of mappings) {
    if (item.scope === "UNRESOLVED") {
      unresolved.push({ workspace: item.workspace, page: item.page });
      if (item.owner !== null || item.teamspace !== null) conflicts.push({ workspace: item.workspace, page: item.page, kind: "INVALID_ASSIGNMENT" });
    }
    else if (item.scope === "PRIVATE" ? !item.owner || item.teamspace !== null :
      item.scope === "TEAMSPACE" ? !item.teamspace || item.owner !== null : item.owner !== null || item.teamspace !== null) {
      conflicts.push({ workspace: item.workspace, page: item.page, kind: "INVALID_ASSIGNMENT" });
    }
    for (const [relatedId, missing, mismatch] of [
      [item.parent, "MISSING_PARENT", "PARENT_SCOPE"],
      [item.databasePage, "MISSING_CONTAINER", "RECORD_SCOPE"],
    ] as const) {
      if (!relatedId) continue;
      const related = index.get(key(item.workspace, relatedId));
      if (!related) conflicts.push({ workspace: item.workspace, page: item.page, kind: missing });
      else if (item.scope !== "UNRESOLVED" && related.scope !== "UNRESOLVED" && !comparable(item, related)) {
        conflicts.push({ workspace: item.workspace, page: item.page, kind: mismatch });
      }
    }
  }
  return { model: "HYPOTHETICAL_NOT_PRODUCTION" as const, unresolved, conflicts, blocked: unresolved.length > 0 || conflicts.length > 0 };
}

export function compareHypotheticalAccess(before: AccessEntry[], target: HypotheticalEntry[], conflicts: MappingConflict[] = []) {
  const key = (entry: Pick<AccessEntry, "workspace" | "user" | "page">) => JSON.stringify([entry.workspace, entry.user, entry.page]);
  const previous = new Map<string, AccessEntry>();
  const next = new Map<string, HypotheticalEntry>();
  for (const entry of before) {
    if (!entry.workspace || !entry.user || !entry.page || !["NONE", "READ", "EDIT"].includes(entry.permission)) throw new Error("Ungültige Ausgangsberechtigung.");
    if (previous.has(key(entry))) throw new Error("Doppelte Ausgangsberechtigung.");
    previous.set(key(entry), entry);
  }
  for (const entry of target) {
    if (!entry.workspace || !entry.user || !entry.page || !["NONE", "READ", "EDIT", "UNRESOLVED"].includes(entry.permission)) throw new Error("Ungültige Zielberechtigung.");
    if (next.has(key(entry))) throw new Error("Doppelte hypothetische Zielberechtigung.");
    next.set(key(entry), entry);
  }
  const rank = { NONE: 0, READ: 1, EDIT: 2 } as const;
  const changes = [...new Set([...previous.keys(), ...next.keys()])].map((entryKey) => {
    const old = previous.get(entryKey);
    const proposed = next.get(entryKey);
    const identity = old ?? proposed;
    if (!identity) throw new Error("Ungültige Vergleichsidentität.");
    const from = old?.permission ?? "UNRESOLVED";
    const to = proposed?.permission ?? "UNRESOLVED";
    const kind = from === "UNRESOLVED" || to === "UNRESOLVED" ? "UNRESOLVED" : rank[to] > rank[from] ? "EXPANDED" : rank[to] < rank[from] ? "REVOKED" : "UNCHANGED";
    return { workspace: identity.workspace, user: identity.user, page: identity.page, from, to, kind };
  });
  return {
    model: "HYPOTHETICAL_NOT_PRODUCTION" as const,
    critical: changes.some((change) => change.kind === "EXPANDED"),
    blocked: changes.some((change) => change.kind === "EXPANDED" || change.kind === "UNRESOLVED") || conflicts.length > 0,
    changes,
    conflicts,
  };
}
