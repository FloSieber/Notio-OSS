import { describe, expect, it } from "vitest";
import { parseCommentMentions } from "./mention-validation";

const firstUser = "00000000-0000-4000-8000-000000000001";
const secondUser = "00000000-0000-4000-8000-000000000002";

describe("comment mention validation", () => {
  it("accepts multiple ID-based mentions and normalizes their order", () => {
    expect(parseCommentMentions([
      { userId: secondUser, start: 12, end: 16 },
      { userId: firstUser, start: 3, end: 9 },
    ], "Hi @Alice + @Bob")).toEqual([
      { userId: firstUser, start: 3, end: 9 },
      { userId: secondUser, start: 12, end: 16 },
    ]);
  });

  it("accepts existing comments without mention metadata", () => {
    expect(parseCommentMentions(undefined, "Existing comment")).toEqual([]);
  });

  it("rejects malformed, overlapping and out-of-bounds mention ranges", () => {
    expect(parseCommentMentions([{ userId: "invalid", start: 0, end: 4 }], "@Bob")).toBeNull();
    expect(parseCommentMentions([{ userId: firstUser, start: 1, end: 4 }], "@Bob")).toBeNull();
    expect(parseCommentMentions([{ userId: firstUser, start: 0, end: 5 }], "@Bob")).toBeNull();
    expect(parseCommentMentions([
      { userId: firstUser, start: 0, end: 4 },
      { userId: secondUser, start: 0, end: 4 },
    ], "@Bob")).toBeNull();
    expect(parseCommentMentions(null, "@Bob")).toBeNull();
  });

  it("does not allow mention ranges to split UTF-16 surrogate pairs", () => {
    expect(parseCommentMentions([{ userId: firstUser, start: 0, end: 2 }], "@😀")).toBeNull();
    expect(parseCommentMentions([{ userId: firstUser, start: 0, end: 3 }], "@😀")).toEqual([
      { userId: firstUser, start: 0, end: 3 },
    ]);
  });
});
