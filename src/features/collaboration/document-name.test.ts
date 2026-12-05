import { describe, expect, it } from "vitest";
import { collaborationDocumentName, parseCollaborationDocumentName } from "@/features/collaboration/document-name";

const identity = {
  workspaceId: "00000000-0000-4000-8000-000000000001",
  pageId: "00000000-0000-4000-8000-000000000002",
};

describe("collaboration document generations", () => {
  it("preserves the existing generation-zero document name", () => {
    expect(collaborationDocumentName(identity)).toBe(`notio:${identity.workspaceId}:${identity.pageId}`);
    expect(parseCollaborationDocumentName(`notio:${identity.workspaceId}:${identity.pageId}`)).toEqual({ ...identity, generation: 0 });
  });

  it("round-trips an explicit generation", () => {
    const name = collaborationDocumentName({ ...identity, generation: 17 });
    expect(name).toBe(`notio:${identity.workspaceId}:${identity.pageId}:17`);
    expect(parseCollaborationDocumentName(name)).toEqual({ ...identity, generation: 17 });
  });

  it.each(["0", "-1", "1.5", "2147483648", "999999999999999999999"]) ("rejects invalid generations: %s", (generation) => {
    expect(parseCollaborationDocumentName(`notio:${identity.workspaceId}:${identity.pageId}:${generation}`)).toBeNull();
  });
});