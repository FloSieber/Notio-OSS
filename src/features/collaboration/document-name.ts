export type CollaborationDocumentId = { workspaceId: string; pageId: string; generation?: number };

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const collaborationDocumentName = ({ workspaceId, pageId, generation = 0 }: CollaborationDocumentId) =>
  `notio:${workspaceId.toLowerCase()}:${pageId.toLowerCase()}${generation === 0 ? "" : `:${generation}`}`;

export function parseCollaborationDocumentName(name: string): CollaborationDocumentId | null {
  const match = /^notio:([0-9a-f-]{36}):([0-9a-f-]{36})(?::([1-9]\d*))?$/i.exec(name);
  if (!match || !uuidPattern.test(match[1]) || !uuidPattern.test(match[2])) return null;
  const generation = match[3] === undefined ? 0 : Number(match[3]);
  if (!Number.isSafeInteger(generation) || generation > 2_147_483_647) return null;
  return { workspaceId: match[1].toLowerCase(), pageId: match[2].toLowerCase(), generation };
}