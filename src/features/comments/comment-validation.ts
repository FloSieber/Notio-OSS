import { isUuid } from "@/features/pages/page-validation";

export const MAX_COMMENT_LENGTH = 10_000;

function containsDisallowedControlCharacter(value: string) {
  return Array.from(value).some((character) => {
    const codePoint = character.codePointAt(0);
    return codePoint !== undefined &&
      (codePoint <= 0x08 || codePoint === 0x0b || codePoint === 0x0c || (codePoint >= 0x0e && codePoint <= 0x1f) || codePoint === 0x7f);
  });
}

export function normalizeCommentContent(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const content = value.trim();
  if (
    content.length === 0 ||
    content.length > MAX_COMMENT_LENGTH ||
    containsDisallowedControlCharacter(content)
  ) {
    return null;
  }
  return content;
}

export function isCommentRevision(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export function isCommentIdempotencyKey(value: string | null): value is string {
  return value !== null && isUuid(value);
}
