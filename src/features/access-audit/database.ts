import type { AuditSnapshot } from "./inventory";

type Row = Record<string, unknown>;
export type AuditConnection = { query: (sql: string) => Promise<{ rows: Row[] }> };

const requiredTables = [
  "workspaces", "auth_users", "workspace_memberships", "pages", "page_grants", "databases", "database_records",
  "media_assets", "page_media_references", "page_database_references", "page_comment_threads", "page_comments",
  "comment_mentions", "comment_notifications", "collaboration_documents", "collaboration_updates", "page_versions",
];

const roleCheck = `
  SELECT current_setting('transaction_read_only') = 'on' AS readonly,
    NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_roles r
      WHERE pg_catalog.pg_has_role(current_user, r.oid, 'MEMBER')
        AND (r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication OR r.rolbypassrls
          OR pg_catalog.has_database_privilege(r.oid, current_database(), 'CREATE,TEMPORARY')
          OR EXISTS (
            SELECT 1 FROM pg_catalog.pg_namespace n
            WHERE n.nspname NOT LIKE 'pg_%' AND n.nspname <> 'information_schema'
              AND pg_catalog.has_schema_privilege(r.oid, n.oid, 'CREATE')
          )
          OR EXISTS (
            SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname NOT LIKE 'pg_%' AND n.nspname <> 'information_schema'
              AND CASE WHEN c.relkind IN ('r', 'p', 'v', 'm', 'f')
                THEN pg_catalog.has_table_privilege(r.oid, c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
                ELSE false END
          )
          OR EXISTS (
            SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname NOT LIKE 'pg_%' AND n.nspname <> 'information_schema'
              AND CASE WHEN c.relkind = 'S'
                THEN pg_catalog.has_sequence_privilege(r.oid, c.oid, 'USAGE,UPDATE')
                ELSE false END
          ))
    ) AS restricted
`;

const tableCheck = `
  SELECT c.relname AS name, c.relkind AS kind, c.relrowsecurity AS rls,
    CASE WHEN c.relkind IN ('r', 'p')
      THEN pg_catalog.has_table_privilege(current_user, c.oid, 'SELECT')
      ELSE false END AS readable
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relname IN (${requiredTables.map((name) => `'${name}'`).join(", ")})
`;

const statements = {
  workspaces: `SELECT id::text AS id, owner_user_id::text AS "ownerUserId" FROM public.workspaces`,
  memberships: `SELECT m.workspace_id::text AS "workspaceId", m.user_id::text AS "userId", m.role::text AS role, COALESCE(u.account_status, 'MISSING') AS "accountStatus"
    FROM public.workspace_memberships m LEFT JOIN public.auth_users u ON u.id = m.user_id`,
  pages: `SELECT id::text AS id, workspace_id::text AS "workspaceId", parent_id::text AS "parentId", deleted_at IS NOT NULL AS deleted FROM public.pages`,
  grants: `SELECT workspace_id::text AS "workspaceId", page_id::text AS "pageId", user_id::text AS "userId", permission::text AS permission FROM public.page_grants`,
  databases: `SELECT id::text AS id, workspace_id::text AS "workspaceId", page_id::text AS "pageId", deleted_at IS NOT NULL AS deleted FROM public.databases`,
  records: `SELECT id::text AS id, workspace_id::text AS "workspaceId", page_id::text AS "pageId", database_id::text AS "databaseId" FROM public.database_records`,
  referenceCounts: `
    SELECT workspace_id::text AS "workspaceId", kind, count(*)::int AS count FROM (
      SELECT workspace_id, 'media_assets' AS kind FROM public.media_assets
      UNION ALL SELECT workspace_id, 'media_references' FROM public.page_media_references
      UNION ALL SELECT workspace_id, 'page_covers' FROM public.pages WHERE cover_media_id IS NOT NULL
      UNION ALL SELECT workspace_id, 'database_embeds' FROM public.page_database_references
      UNION ALL SELECT workspace_id, 'comment_threads' FROM public.page_comment_threads
      UNION ALL SELECT workspace_id, 'comments' FROM public.page_comments
      UNION ALL SELECT workspace_id, 'mentions' FROM public.comment_mentions
      UNION ALL SELECT workspace_id, 'notifications' FROM public.comment_notifications
      UNION ALL SELECT workspace_id, 'collaboration_documents' FROM public.collaboration_documents
      UNION ALL SELECT workspace_id, 'collaboration_updates' FROM public.collaboration_updates
      UNION ALL SELECT workspace_id, 'page_versions' FROM public.page_versions
    ) refs GROUP BY workspace_id, kind`,
  pageReferenceCounts: `
    SELECT workspace_id::text AS "workspaceId", page_id::text AS "pageId", kind, count(*)::int AS count FROM (
      SELECT workspace_id, page_id, 'comment_threads' AS kind FROM public.page_comment_threads
      UNION ALL SELECT workspace_id, page_id, 'comments' FROM public.page_comments
      UNION ALL SELECT workspace_id, page_id, 'mentions' FROM public.comment_mentions
      UNION ALL SELECT workspace_id, page_id, 'notifications' FROM public.comment_notifications
      UNION ALL SELECT workspace_id, page_id, 'collaboration_documents' FROM public.collaboration_documents
      UNION ALL SELECT workspace_id, page_id, 'collaboration_updates' FROM public.collaboration_updates
      UNION ALL SELECT workspace_id, page_id, 'page_versions' FROM public.page_versions
    ) refs GROUP BY workspace_id, page_id, kind`,
  mediaReferences: `
    SELECT workspace_id::text AS "workspaceId", page_id::text AS "pageId", media_id::text AS "mediaId", 'REFERENCE' AS kind FROM public.page_media_references
    UNION ALL SELECT workspace_id::text, id::text, cover_media_id::text, 'COVER' FROM public.pages WHERE cover_media_id IS NOT NULL`,
  databaseReferences: `SELECT workspace_id::text AS "workspaceId", page_id::text AS "pageId", database_id::text AS "databaseId" FROM public.page_database_references`,
};

function assertStrings(row: Row, fields: string[]) {
  return fields.every((field) => typeof row[field] === "string");
}

function validate(snapshot: AuditSnapshot) {
  if (!snapshot.workspaces.every((row) => assertStrings(row, ["id"]) && (row.ownerUserId === null || typeof row.ownerUserId === "string")) ||
      !snapshot.memberships.every((row) => assertStrings(row, ["workspaceId", "userId", "accountStatus"]) && ["OWNER", "ADMIN", "EDITOR", "VIEWER"].includes(row.role)) ||
      !snapshot.pages.every((row) => assertStrings(row, ["id", "workspaceId"]) && (row.parentId === null || typeof row.parentId === "string") && typeof row.deleted === "boolean") ||
      !snapshot.grants.every((row) => assertStrings(row, ["workspaceId", "pageId", "userId"]) && ["READ", "EDIT"].includes(row.permission)) ||
      !snapshot.databases.every((row) => assertStrings(row, ["id", "workspaceId", "pageId"]) && typeof row.deleted === "boolean") ||
      !snapshot.records.every((row) => assertStrings(row, ["id", "workspaceId", "pageId", "databaseId"])) ||
      !snapshot.referenceCounts.every((row) => assertStrings(row, ["workspaceId", "kind"]) && Number.isSafeInteger(row.count) && row.count >= 0) ||
      !snapshot.pageReferenceCounts.every((row) => assertStrings(row, ["workspaceId", "pageId", "kind"]) && Number.isSafeInteger(row.count) && row.count >= 0) ||
      !snapshot.mediaReferences.every((row) => assertStrings(row, ["workspaceId", "pageId", "mediaId", "kind"]) && ["REFERENCE", "COVER"].includes(row.kind)) ||
      !snapshot.databaseReferences.every((row) => assertStrings(row, ["workspaceId", "pageId", "databaseId"]))) {
    throw new Error("Die Datenbank lieferte ein ungültiges Inventar.");
  }
}

export async function readAuditSnapshot(connection: AuditConnection): Promise<AuditSnapshot> {
  await connection.query("BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
  try {
    const role = (await connection.query(roleCheck)).rows[0];
    if (role?.readonly !== true || role.restricted !== true) throw new Error("Eine technisch schreibgeschützte, unprivilegierte Datenbankrolle ist erforderlich.");
    const tables = (await connection.query(tableCheck)).rows;
    if (tables.length !== requiredTables.length || tables.some((table) => !requiredTables.includes(String(table.name)) ||
      !["r", "p"].includes(String(table.kind)) || table.rls !== false || table.readable !== true)) {
      throw new Error("Audit-Tabellen fehlen, sind nicht lesbar oder verwenden nicht unterstützte RLS/Views.");
    }
    const snapshot: AuditSnapshot = {
      workspaces: (await connection.query(statements.workspaces)).rows as AuditSnapshot["workspaces"],
      memberships: (await connection.query(statements.memberships)).rows as AuditSnapshot["memberships"],
      pages: (await connection.query(statements.pages)).rows as AuditSnapshot["pages"],
      grants: (await connection.query(statements.grants)).rows as AuditSnapshot["grants"],
      databases: (await connection.query(statements.databases)).rows as AuditSnapshot["databases"],
      records: (await connection.query(statements.records)).rows as AuditSnapshot["records"],
      referenceCounts: (await connection.query(statements.referenceCounts)).rows as AuditSnapshot["referenceCounts"],
      pageReferenceCounts: (await connection.query(statements.pageReferenceCounts)).rows as AuditSnapshot["pageReferenceCounts"],
      mediaReferences: (await connection.query(statements.mediaReferences)).rows as AuditSnapshot["mediaReferences"],
      databaseReferences: (await connection.query(statements.databaseReferences)).rows as AuditSnapshot["databaseReferences"],
    };
    validate(snapshot);
    return snapshot;
  } finally {
    await connection.query("ROLLBACK");
  }
}
