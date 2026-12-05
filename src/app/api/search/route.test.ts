import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/with-workspace-access", () => ({
  withWorkspaceAccess: (handler: (request: Request) => Promise<Response>) => handler,
}));
vi.mock("@/features/search/search-service", () => ({
  searchWorkspace: vi.fn(),
}));

import { GET } from "./route";
import { searchWorkspace } from "@/features/search/search-service";

describe("global search route", () => {
  it("returns an empty result set for a blank query", async () => {
    vi.mocked(searchWorkspace).mockResolvedValueOnce([]);

    const response = await GET(new Request("http://localhost/api/search?q="));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ results: [] });
  });

  it("rejects oversized or control-character queries", async () => {
    const oversized = await GET(new Request(`http://localhost/api/search?q=${"x".repeat(101)}`));
    const controlCharacter = await GET(new Request("http://localhost/api/search?q=bad%00query"));

    expect(oversized.status).toBe(400);
    expect(controlCharacter.status).toBe(400);
    expect(searchWorkspace).not.toHaveBeenCalled();
  });
});
