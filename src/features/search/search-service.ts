import "server-only";
import { Prisma } from "@/generated/prisma/client";
import { getWorkspaceContext } from "@/server/workspace-context";
import { prisma } from "@/server/database";
import type { GlobalSearchResult } from "./search-types";

type SearchMatch = {
  id: string;
  title: string;
  context: string;
  snippet: string;
  priority: number;
  similarity: number;
};

const resultLimit = 30;

function makeSearchPattern(query: string) {
  return `%${query.replace(/[!%_]/g, "!$&")}%`;
}

function canReadSql() {
  const context = getWorkspaceContext();
  const workspaceWide = context.role === "OWNER" || context.role === "ADMIN";
  return Prisma.sql`(
    ${workspaceWide}
    OR EXISTS (
      SELECT 1 FROM page_grants direct_grant
      WHERE direct_grant.workspace_id = p.workspace_id
        AND direct_grant.page_id = p.id
        AND direct_grant.user_id = ${context.userId}::uuid
    )
    OR EXISTS (
      SELECT 1
      FROM database_records granted_record
      JOIN databases granted_database
        ON granted_database.id = granted_record.database_id
        AND granted_database.workspace_id = granted_record.workspace_id
        AND granted_database.deleted_at IS NULL
      JOIN pages granted_container
        ON granted_container.id = granted_database.page_id
        AND granted_container.workspace_id = granted_database.workspace_id
        AND granted_container.deleted_at IS NULL
      JOIN page_grants container_grant
        ON container_grant.page_id = granted_container.id
        AND container_grant.workspace_id = granted_container.workspace_id
        AND container_grant.user_id = ${context.userId}::uuid
      WHERE granted_record.page_id = p.id
        AND granted_record.workspace_id = p.workspace_id
    )
  )`;
}

export async function searchWorkspace(query: string): Promise<GlobalSearchResult[]> {
  const normalizedQuery = query.trim();
  if (normalizedQuery.length < 3 || normalizedQuery.length > 100) return [];

  const context = getWorkspaceContext();
  const pattern = makeSearchPattern(normalizedQuery);
  const readablePage = canReadSql();

  const [pageMatches, databaseMatches, recordMatches] = await Promise.all([
    prisma.$queryRaw<SearchMatch[]>(Prisma.sql`
      SELECT
        p.id,
        p.title,
        CASE WHEN s.content ILIKE ${pattern} ESCAPE '!'
          THEN substring(s.content FROM GREATEST(strpos(lower(s.content), lower(${normalizedQuery})) - 70, 1) FOR 180)
          WHEN p.description ILIKE ${pattern} ESCAPE '!'
          THEN substring(p.description FROM GREATEST(strpos(lower(p.description), lower(${normalizedQuery})) - 70, 1) FOR 180)
          ELSE p.description
        END AS context,
        CASE WHEN s.content ILIKE ${pattern} ESCAPE '!'
          THEN substring(s.content FROM GREATEST(strpos(lower(s.content), lower(${normalizedQuery})) - 70, 1) FOR 180)
          WHEN p.description ILIKE ${pattern} ESCAPE '!'
          THEN substring(p.description FROM GREATEST(strpos(lower(p.description), lower(${normalizedQuery})) - 70, 1) FOR 180)
          ELSE ''
        END AS snippet,
        CASE WHEN lower(p.title) = lower(${normalizedQuery}) THEN 0
          WHEN p.title ILIKE ${pattern} ESCAPE '!' THEN 1 ELSE 2
        END AS priority,
        similarity(lower(p.title), lower(${normalizedQuery})) AS similarity
      FROM pages p
      LEFT JOIN page_search_indexes s
        ON s.page_id = p.id AND s.workspace_id = p.workspace_id
      WHERE p.workspace_id = ${context.workspaceId}::uuid
        AND p.deleted_at IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM databases deleted_database
          WHERE deleted_database.workspace_id = p.workspace_id
            AND deleted_database.page_id = p.id AND deleted_database.deleted_at IS NOT NULL
        )
        AND NOT EXISTS (
          SELECT 1 FROM database_records deleted_record
          JOIN databases deleted_database
            ON deleted_database.id = deleted_record.database_id
            AND deleted_database.workspace_id = deleted_record.workspace_id
          JOIN pages deleted_container
            ON deleted_container.id = deleted_database.page_id
            AND deleted_container.workspace_id = deleted_database.workspace_id
          WHERE deleted_record.workspace_id = p.workspace_id
            AND deleted_record.page_id = p.id
            AND (deleted_database.deleted_at IS NOT NULL OR deleted_container.deleted_at IS NOT NULL)
        )
        AND (
          p.title ILIKE ${pattern} ESCAPE '!'
          OR p.description ILIKE ${pattern} ESCAPE '!'
          OR s.content ILIKE ${pattern} ESCAPE '!'
        )
        AND ${readablePage}
      ORDER BY priority, similarity DESC, p.updated_at DESC, p.id
      LIMIT ${resultLimit}
    `),
    prisma.$queryRaw<SearchMatch[]>(Prisma.sql`
      SELECT
        p.id,
        d.title,
        'Datenbank' AS context,
        d.title AS snippet,
        CASE WHEN lower(d.title) = lower(${normalizedQuery}) THEN 0 ELSE 1 END AS priority,
        similarity(lower(d.title), lower(${normalizedQuery})) AS similarity
      FROM databases d
      JOIN pages p ON p.id = d.page_id AND p.workspace_id = d.workspace_id
      WHERE d.workspace_id = ${context.workspaceId}::uuid
        AND d.deleted_at IS NULL
        AND p.deleted_at IS NULL
        AND d.title ILIKE ${pattern} ESCAPE '!'
        AND ${readablePage}
      ORDER BY priority, similarity DESC, d.updated_at DESC, p.id
      LIMIT ${resultLimit}
    `),
    prisma.$queryRaw<Array<SearchMatch & { propertyName: string }>>(Prisma.sql`
      SELECT DISTINCT ON (p.id)
        p.id,
        p.title,
        d.title || ' · ' || property.name AS context,
        CASE WHEN lower(pv.value_json::text) LIKE lower(${pattern}) ESCAPE '!'
          THEN substring(
            COALESCE(pv.value_json #>> '{}', pv.value_json::text)
            FROM GREATEST(
              strpos(lower(COALESCE(pv.value_json #>> '{}', pv.value_json::text)), lower(${normalizedQuery})) - 70,
              1
            )
            FOR 180
          )
          ELSE ''
        END AS snippet,
        CASE WHEN lower(p.title) = lower(${normalizedQuery}) THEN 0
          WHEN p.title ILIKE ${pattern} ESCAPE '!' THEN 1 ELSE 2
        END AS priority,
        similarity(lower(COALESCE(pv.value_json #>> '{}', pv.value_json::text)), lower(${normalizedQuery})) AS similarity,
        property.name AS "propertyName"
      FROM database_property_values pv
      JOIN database_properties property
        ON property.id = pv.property_id
        AND property.database_id = pv.database_id
        AND property.workspace_id = pv.workspace_id
      JOIN database_records record
        ON record.id = pv.record_id
        AND record.database_id = pv.database_id
        AND record.workspace_id = pv.workspace_id
      JOIN databases d
        ON d.id = record.database_id AND d.workspace_id = record.workspace_id
      JOIN pages database_container
        ON database_container.id = d.page_id
        AND database_container.workspace_id = d.workspace_id
        AND database_container.deleted_at IS NULL
      JOIN pages p ON p.id = record.page_id AND p.workspace_id = record.workspace_id
      WHERE pv.workspace_id = ${context.workspaceId}::uuid
        AND d.deleted_at IS NULL
        AND p.deleted_at IS NULL
        AND property.type IN ('TITLE', 'TEXT', 'SELECT', 'MULTI_SELECT', 'STATUS', 'URL', 'EMAIL')
        AND (
          lower(pv.value_json::text) LIKE lower(${pattern}) ESCAPE '!'
          OR p.title ILIKE ${pattern} ESCAPE '!'
        )
        AND ${readablePage}
      ORDER BY p.id,
        CASE WHEN lower(pv.value_json::text) LIKE lower(${pattern}) ESCAPE '!' THEN 0 ELSE 1 END,
        priority,
        property.position
      LIMIT ${resultLimit * 4}
    `),
  ]);

  const candidates: Array<{ result: GlobalSearchResult; priority: number; similarity: number }> = [
    ...pageMatches.map(({ id, title, context: preview, snippet, priority, similarity }) => ({
      result: { id, title, context: preview ?? "", snippet, href: `/${id}`, kind: "page" as const },
      priority,
      similarity,
    })),
    ...databaseMatches.map(({ id, title, context: preview, snippet, priority, similarity }) => ({
      result: { id, title, context: preview, snippet, href: `/${id}`, kind: "database" as const },
      priority,
      similarity,
    })),
    ...recordMatches.map(({ id, title, context: preview, snippet, priority, similarity }) => ({
      result: { id, title, context: preview, snippet, href: `/${id}`, kind: "record" as const },
      priority,
      similarity,
    })),
  ];

  const unique = new Map<string, (typeof candidates)[number]>();
  for (const candidate of candidates) {
    const existing = unique.get(candidate.result.id);
    if (!existing ||
      candidate.priority < existing.priority ||
      candidate.priority === existing.priority && candidate.similarity > existing.similarity ||
      candidate.priority === existing.priority && candidate.similarity === existing.similarity &&
        candidate.result.kind !== "page" && existing.result.kind === "page") {
      unique.set(candidate.result.id, candidate);
    }
  }

  return [...unique.values()]
    .sort((left, right) => left.priority - right.priority || right.similarity - left.similarity || left.result.title.localeCompare(right.result.title))
    .slice(0, resultLimit)
    .map(({ result }) => result);
}
