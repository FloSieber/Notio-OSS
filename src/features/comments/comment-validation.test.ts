import { describe, expect, it } from "vitest";
import {
  isCommentIdempotencyKey,
  isCommentRevision,
  MAX_COMMENT_LENGTH,
  normalizeCommentContent,
} from "./comment-validation";

describe("page comment validation", () => {
  it("trims content and rejects blank, oversized, and control-character input", () => {
    expect(normalizeCommentContent("  Eine Notiz\nmit Inhalt  ")).toBe("Eine Notiz\nmit Inhalt");
    expect(normalizeCommentContent(" \n\t ")).toBeNull();
    expect(normalizeCommentContent("x".repeat(MAX_COMMENT_LENGTH + 1))).toBeNull();
    expect(normalizeCommentContent("Kommentar\u0000")).toBeNull();
  });

  it("accepts only safe revisions and UUID idempotency keys", () => {
    expect(isCommentRevision(0)).toBe(true);
    expect(isCommentRevision(-1)).toBe(false);
    expect(isCommentRevision(Number.MAX_SAFE_INTEGER + 1)).toBe(false);
    expect(isCommentIdempotencyKey("00000000-0000-4000-8000-000000000001")).toBe(true);
    expect(isCommentIdempotencyKey("not-a-uuid")).toBe(false);
  });
});
