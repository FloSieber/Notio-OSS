import { describe, expect, it, vi } from "vitest";
import { readAuditSnapshot } from "./database";

const tables = [
  "workspaces", "auth_users", "workspace_memberships", "pages", "page_grants", "databases", "database_records",
  "media_assets", "page_media_references", "page_database_references", "page_comment_threads", "page_comments",
  "comment_mentions", "comment_notifications", "collaboration_documents", "collaboration_updates", "page_versions",
];

describe("read-only audit database access", () => {
  it("uses a single read-only snapshot and only fixed SELECT queries before rollback", async () => {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes("AS readonly")) return { rows: [{ readonly: true, restricted: true }] };
      if (sql.includes("AS readable")) return { rows: tables.map((name) => ({ name, kind: "r", rls: false, readable: true })) };
      return { rows: [] };
    });
    await expect(readAuditSnapshot({ query })).resolves.toMatchObject({ pages: [], memberships: [] });
    const statements = query.mock.calls.map(([sql]) => sql.trim());
    expect(statements[0]).toBe("BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
    expect(statements.at(-1)).toBe("ROLLBACK");
    expect(statements.slice(1, -1).every((sql) => /^SELECT\b/i.test(sql))).toBe(true);
    expect(statements.join("\n")).not.toMatch(/\b(password|token_hash|content_json|update_bytes)\b/i);
  });

  it("rejects privileged roles and unsupported tables before reading data", async () => {
    const query = vi.fn().mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ readonly: true, restricted: false }] }).mockResolvedValueOnce({ rows: [] });
    await expect(readAuditSnapshot({ query })).rejects.toThrow("schreibgeschützte");
    expect(query).toHaveBeenCalledTimes(3);
    expect(query.mock.calls[2][0]).toBe("ROLLBACK");
  });

  it("propagates an unavailable connection and rolls back after a failed query", async () => {
    const query = vi.fn().mockResolvedValueOnce({ rows: [] }).mockRejectedValueOnce(new Error("unavailable")).mockResolvedValueOnce({ rows: [] });
    await expect(readAuditSnapshot({ query })).rejects.toThrow("unavailable");
    expect(query.mock.calls[2][0]).toBe("ROLLBACK");
  });

  it("fails closed on missing SELECT access or row-level security", async () => {
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ readonly: true, restricted: true }] })
      .mockResolvedValueOnce({ rows: tables.map((name) => ({ name, kind: "r", rls: name === "pages", readable: true })) })
      .mockResolvedValueOnce({ rows: [] });
    await expect(readAuditSnapshot({ query })).rejects.toThrow("RLS/Views");
    expect(query).toHaveBeenCalledTimes(4);
    expect(query.mock.calls[3][0]).toBe("ROLLBACK");
  });

  it("rejects malformed database results and rolls back", async () => {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes("AS readonly")) return { rows: [{ readonly: true, restricted: true }] };
      if (sql.includes("AS readable")) return { rows: tables.map((name) => ({ name, kind: "r", rls: false, readable: true })) };
      if (sql.includes("FROM public.workspaces")) return { rows: [{ id: 1, ownerUserId: null }] };
      return { rows: [] };
    });
    await expect(readAuditSnapshot({ query })).rejects.toThrow("ungültiges Inventar");
    expect(query.mock.calls.at(-1)?.[0]).toBe("ROLLBACK");
  });
});
