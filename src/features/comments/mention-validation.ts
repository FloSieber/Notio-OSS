import { isUuid } from "@/features/pages/page-validation";

export type CommentMention = {
  userId: string;
  start: number;
  end: number;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function splitsSurrogatePair(content: string, index: number) {
  if (index <= 0 || index >= content.length) return false;
  const previous = content.charCodeAt(index - 1);
  const next = content.charCodeAt(index);
  return previous >= 0xd800 && previous <= 0xdbff && next >= 0xdc00 && next <= 0xdfff;
}

export function parseCommentMentions(value: unknown, content: string): CommentMention[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value)) return null;

  const mentions: CommentMention[] = [];
  for (const item of value) {
    if (
      !isRecord(item) ||
      typeof item.userId !== "string" ||
      !isUuid(item.userId) ||
      typeof item.start !== "number" ||
      typeof item.end !== "number" ||
      !Number.isSafeInteger(item.start) ||
      !Number.isSafeInteger(item.end) ||
      item.start < 0 ||
      item.end > content.length ||
      item.end <= item.start + 1 ||
      splitsSurrogatePair(content, item.start) ||
      splitsSurrogatePair(content, item.end)
    ) return null;

    const text = content.slice(item.start, item.end);
    if (!text.startsWith("@") || !text.slice(1).trim()) return null;
    mentions.push({ userId: item.userId, start: item.start, end: item.end });
  }

  mentions.sort((left, right) => left.start - right.start);
  for (let index = 1; index < mentions.length; index += 1) {
    if (mentions[index].start < mentions[index - 1].end) return null;
  }
  return mentions;
}
