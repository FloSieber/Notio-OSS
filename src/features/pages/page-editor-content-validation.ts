import { pageEditorBlockTypes, pageHeadingLevels } from "@/features/pages/page-editor-schema-definition";

const supportedBlockTypes = new Set<string>(pageEditorBlockTypes);
const uuidPattern = /^([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isInlineContent(value: unknown, depth = 0): boolean {
  if (depth > 20 || !isRecord(value)) return false;
  if (value.type === "text") return typeof value.text === "string" && isRecord(value.styles);
  if (value.type !== "link" || typeof value.href !== "string" || !Array.isArray(value.content)) return false;
  try {
    const protocol = new URL(value.href, "http://localhost").protocol;
    return ["http:", "https:", "mailto:", "tel:", "ftp:", "ftps:"].includes(protocol) &&
      value.content.every((item) => isInlineContent(item, depth + 1));
  } catch {
    return false;
  }
}

function isEditorBlock(value: unknown, nodeCount: { value: number }, depth = 0): value is Record<string, unknown> {
  nodeCount.value += 1;
  if (nodeCount.value > 5000 || !isRecord(value) || typeof value.type !== "string" ||
    !supportedBlockTypes.has(value.type) || depth > 20) return false;
  if (value.props !== undefined && !isRecord(value.props)) return false;
  if (value.type === "heading" && isRecord(value.props) && !pageHeadingLevels.includes(Number(value.props.level) as 1 | 2 | 3)) return false;
  if (value.type === "checkListItem" && isRecord(value.props) && typeof value.props.checked !== "boolean") return false;
  if ((value.type === "image" || value.type === "file") &&
    (!isRecord(value.props) || typeof value.props.url !== "string" ||
      !/^\/api\/media\/[0-9a-f-]{36}$/i.test(value.props.url))) return false;
  if (value.type === "databaseEmbed" && isRecord(value.props)) {
    if (typeof value.props.databaseId !== "string" || !uuidPattern.test(value.props.databaseId)) return false;
    if (value.props.viewId !== undefined && value.props.viewId !== "" &&
      (typeof value.props.viewId !== "string" || !uuidPattern.test(value.props.viewId))) return false;
  }
  if (typeof value.content === "string") {
    if (value.content.length > 100_000) return false;
  } else if (Array.isArray(value.content) && !value.content.every(isInlineContent)) {
    return false;
  } else if (value.content !== undefined && !Array.isArray(value.content)) {
    return false;
  }
  return value.children === undefined ||
    (Array.isArray(value.children) && value.children.every((child) => isEditorBlock(child, nodeCount, depth + 1)));
}

export function isValidPageEditorDocument(value: unknown): value is Record<string, unknown>[] {
  const nodeCount = { value: 0 };
  return Array.isArray(value) && value.length <= 5000 && value.every((block) => isEditorBlock(block, nodeCount));
}
