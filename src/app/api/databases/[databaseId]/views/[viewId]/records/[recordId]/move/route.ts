import { moveDatabaseBoardRecord } from "@/features/databases/database-repository";
import { isSameOriginRequest, isUuid } from "@/features/pages/page-validation";
import { withWorkspaceAccess } from "@/server/with-workspace-access";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

type Context = { params: Promise<{ databaseId: string; viewId: string; recordId: string }> };

export const POST = withWorkspaceAccess(async (request: Request, context: Context) => {
  if (!isSameOriginRequest(request)) return Response.json({ error: "Ursprungsdomain nicht zulässig." }, { status: 403 });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Ungültige Anfrage." }, { status: 400 });
  }
  if (!isRecord(body) || typeof body.targetGroupId !== "string" ||
    !Number.isSafeInteger(body.expectedViewRevision) || (body.expectedViewRevision as number) < 0 ||
    !Number.isSafeInteger(body.expectedRecordRevision) || (body.expectedRecordRevision as number) < 0 ||
    ("beforeRecordId" in body && body.beforeRecordId !== null && (typeof body.beforeRecordId !== "string" || !isUuid(body.beforeRecordId)))) {
    return Response.json({ error: "Ziel, Datensatz- oder View-Revision ist ungültig." }, { status: 400 });
  }
  try {
    const { databaseId, viewId, recordId } = await context.params;
    if (!isUuid(databaseId) || !isUuid(viewId) || !isUuid(recordId)) {
      return Response.json({ error: "Datenbank, Ansicht oder Datensatz wurde nicht gefunden." }, { status: 404 });
    }
    const result = await moveDatabaseBoardRecord({
      databaseId,
      viewId,
      recordId,
      expectedViewRevision: body.expectedViewRevision as number,
      expectedRecordRevision: body.expectedRecordRevision as number,
      targetGroupId: body.targetGroupId,
      beforeRecordId: body.beforeRecordId as string | null | undefined,
    });
    if (result.kind === "not-found") return Response.json({ error: "Datenbank, Ansicht oder Datensatz wurde nicht gefunden." }, { status: 404 });
    if (result.kind === "sorting-active") return Response.json({ error: "Manuelle Reihenfolge ist bei aktiver Sortierung deaktiviert." }, { status: 409 });
    if (result.kind === "conflict") return Response.json({ error: "Datensatz oder Board wurde zwischenzeitlich geändert.", viewRevision: result.viewRevision, recordRevision: result.recordRevision }, { status: 409 });
    if (result.kind === "invalid-group") return Response.json({ error: "Die Zielgruppe existiert nicht." }, { status: 400 });
    if (result.kind === "invalid-target") return Response.json({ error: "Das Ablageziel gehört nicht zur Zielspalte." }, { status: 409 });
    if (result.kind === "invalid-config") return Response.json({ error: "Board-Konfiguration ist ungültig." }, { status: 400 });
    if (result.kind === "invalid") return Response.json({ error: "Kartenverschiebung ist ungültig." }, { status: 400 });
    return Response.json({ view: result.view, recordRevision: result.recordRevision, groupId: result.groupId });
  } catch {
    return Response.json({ error: "Karte konnte nicht verschoben werden." }, { status: 503 });
  }
});