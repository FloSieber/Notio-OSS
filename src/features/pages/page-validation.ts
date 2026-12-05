import type { Prisma } from "@/generated/prisma/client";

const supportedBlockTypes = new Set([
  "paragraph",
  "heading",
  "bulletListItem",
  "numberedListItem",
  "checkListItem",
  "toggleListItem",
  "quote",
  "codeBlock",
  "divider",
  "image",
  "file",
  "databaseEmbed",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isSafeInline(value: unknown, depth = 0): boolean {
  if (!isRecord(value) || depth > 20) return false;
  if (value.type === "text") return typeof value.text === "string" && isRecord(value.styles);
  if (value.type !== "link" || typeof value.href !== "string" || !Array.isArray(value.content)) return false;
  try {
    const protocol = new URL(value.href, "http://localhost").protocol;
    return ["http:", "https:", "mailto:", "tel:", "ftp:", "ftps:"].includes(protocol) &&
      value.content.every((item) => isSafeInline(item, depth + 1));
  } catch {
    return false;
  }
}

function isEditorBlock(value: unknown, nodeCount: { value: number }, depth = 0): boolean {
  nodeCount.value += 1;
  if (!isRecord(value) || typeof value.type !== "string" || !supportedBlockTypes.has(value.type) || depth > 20 || nodeCount.value > 5000) {
    return false;
  }
  if (value.props !== undefined && !isRecord(value.props)) return false;
  if (value.type === "heading" && isRecord(value.props) && ![1, 2, 3].includes(Number(value.props.level))) return false;
  if (value.type === "checkListItem" && isRecord(value.props) && typeof value.props.checked !== "boolean") return false;
  if (value.type === "image" || value.type === "file") {
    if (!isRecord(value.props) || typeof value.props.url !== "string" || !mediaIdFromUrl(value.props.url)) return false;
  }
  if (value.type === "databaseEmbed") {
    if (!isRecord(value.props) || typeof value.props.databaseId !== "string" || !isUuid(value.props.databaseId)) return false;
    if (value.props.viewId !== undefined && value.props.viewId !== "" &&
      (typeof value.props.viewId !== "string" || !isUuid(value.props.viewId))) return false;
  }
  if (typeof value.content === "string") {
    if (value.content.length > 100_000) return false;
  } else if (Array.isArray(value.content)) {
    if (!value.content.every((item) => isSafeInline(item))) return false;
  } else if (value.content !== undefined) {
    return false;
  }
  return value.children === undefined ||
    (Array.isArray(value.children) && value.children.every((child) => isEditorBlock(child, nodeCount, depth + 1)));
}

function isEditorDocument(value: unknown): value is Prisma.InputJsonValue {
  const nodeCount = { value: 0 };
  return Array.isArray(value) && value.length <= 5000 && value.every((block) => isEditorBlock(block, nodeCount));
}

export function isUuid(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

export function mediaIdFromUrl(value: string) {
  const match = /^\/api\/media\/([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i.exec(value);
  return match?.[1] ?? null;
}

export function normalizePageTitle(value: unknown) {
  if (typeof value !== "string") return null;
  const title = value.trim();
  return title.length > 0 && title.length <= 160 ? title : null;
}

export function validateEditorContent(value: unknown): Prisma.InputJsonValue | null {
  if (!isEditorDocument(value)) return null;
  try {
    if (new TextEncoder().encode(JSON.stringify(value)).length > 1_000_000) return null;
  } catch {
    return null;
  }
  return value as Prisma.InputJsonValue;
}

export function isSameOriginRequest(request: Request) {
  if (request.headers.get("sec-fetch-site") === "cross-site") return false;
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try {
    const originUrl = new URL(origin);
    const configuredOrigin = process.env.BETTER_AUTH_URL;
    if (configuredOrigin) return originUrl.origin === new URL(configuredOrigin).origin;
    const requestUrl = new URL(request.url);
    const requestHost = request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? requestUrl.host;
    const forwardedProtocol = request.headers.get("x-forwarded-proto");
    const requestProtocol = forwardedProtocol ? `${forwardedProtocol.split(",")[0].trim()}:` : requestUrl.protocol;
    return originUrl.host === requestHost && originUrl.protocol === requestProtocol;
  } catch {
    return false;
  }
}
