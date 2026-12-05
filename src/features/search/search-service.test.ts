import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { withWorkspaceContext } from "@/server/workspace-context";
import { searchWorkspace } from "./search-service";

const queryRaw = vi.hoisted(() => vi.fn().mockResolvedValue([]));

vi.mock("@/server/database", () => ({ prisma: { $queryRaw: queryRaw } }));

describe("search SQL schema mapping", () => {
  it("uses the mapped JSONB column in both the migration and record search", async () => {
    const schema = readFileSync("prisma/schema.prisma", "utf8");
    const migration = readFileSync("prisma/migrations/20261202110000_global_fulltext_search/migration.sql", "utf8");
    expect(schema).toMatch(/value\s+Json\s+@map\("value_json"\)/);
    expect(migration).toMatch(/lower\("value_json"::text\)\s+gin_trgm_ops/);

    await withWorkspaceContext(
      { workspaceId: "00000000-0000-4000-8000-000000000001", userId: "00000000-0000-4000-8000-000000000002", role: "VIEWER" },
      () => searchWorkspace("Nickel"),
    );
    expect(queryRaw).toHaveBeenCalledTimes(3);
    const recordQuery = queryRaw.mock.calls[2][0];
    expect(recordQuery.text).toContain("lower(pv.value_json::text)");
    expect(recordQuery.text).toContain("pv.value_json #>> '{}'");
    expect(recordQuery.text).not.toMatch(/\bpv\.value\b/);
  });
});
