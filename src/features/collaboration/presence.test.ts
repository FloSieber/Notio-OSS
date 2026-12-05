import { describe, expect, it } from "vitest";
import { visibleCollaborators } from "./presence";

describe("collaboration presence", () => {
  it("excludes self and deduplicates multiple sessions for one member", () => {
    const users = visibleCollaborators(new Map([
      [1, { user: { userId: "self", name: "Me", color: "#123456" } }],
      [2, { user: { userId: "editor", name: "Editor", color: "#246fa5" } }],
      [3, { user: { userId: "editor", name: "Editor", color: "#b4233c" } }],
    ]), "self");

    expect(users).toEqual([{ clientId: 2, userId: "editor", name: "Editor", color: "#246fa5" }]);
  });

  it("ignores malformed or client-forged states without authenticated identity", () => {
    expect(visibleCollaborators(new Map([
      [1, { user: { name: "Unknown", color: "red" } }],
      [2, { user: "not-an-object" }],
      [3, null],
    ]), "self")).toEqual([]);
  });
});