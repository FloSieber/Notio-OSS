import {
  getWorkspacePage,
  savePageContent,
  softDeletePage,
  updatePageMetadata,
} from "@/features/pages/page-repository";
import { normalizePageIcon } from "@/features/pages/page-data";
import { isSameOriginRequest, isUuid, normalizePageTitle, validateEditorContent } from "@/features/pages/page-validation";
import { withWorkspaceAccess } from "@/server/with-workspace-access";

type PageRouteContext = { params: Promise<{ pageId: string }> };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export const GET = withWorkspaceAccess(async (_request: Request, context: PageRouteContext) => {
  try {
    const { pageId } = await context.params;
    const page = await getWorkspacePage(pageId);
    if (!page) return Response.json({ error: "Seite nicht gefunden." }, { status: 404 });
    return Response.json({ page }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "Seite konnte nicht geladen werden." }, { status: 503 });
  }
});

export const PATCH = withWorkspaceAccess(async (request: Request, context: PageRouteContext) => {
  if (!isSameOriginRequest(request)) return Response.json({ error: "Ursprungsdomain nicht zulässig." }, { status: 403 });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Ungültige Anfrage." }, { status: 400 });
  }
  if (!isRecord(body)) return Response.json({ error: "Ungültige Anfrage." }, { status: 400 });
  const changes: { title?: string; icon?: string | null; coverMediaId?: string | null; coverPosition?: number; expectedRecordRevision?: number } = {};
  if ("title" in body) {
    const title = normalizePageTitle(body.title);
    if (!title) return Response.json({ error: "Der Titel muss zwischen 1 und 160 Zeichen enthalten." }, { status: 400 });
    changes.title = title;
  }
  if ("icon" in body) {
    const icon = normalizePageIcon(body.icon);
    if (icon === undefined) return Response.json({ error: "Das Seitenicon ist ungültig." }, { status: 400 });
    changes.icon = icon;
  }
  if ("coverMediaId" in body) {
    if (body.coverMediaId !== null && (typeof body.coverMediaId !== "string" || !isUuid(body.coverMediaId))) {
      return Response.json({ error: "Das Coverbild ist ungültig." }, { status: 400 });
    }
    changes.coverMediaId = body.coverMediaId;
  }
  if ("coverPosition" in body) {
    if (typeof body.coverPosition !== "number" || !Number.isFinite(body.coverPosition) || body.coverPosition < 0 || body.coverPosition > 1) {
      return Response.json({ error: "Die Coverposition ist ungültig." }, { status: 400 });
    }
    changes.coverPosition = body.coverPosition;
  }
  if ("expectedRecordRevision" in body) {
    if (!Number.isSafeInteger(body.expectedRecordRevision) || (body.expectedRecordRevision as number) < 0) {
      return Response.json({ error: "Record-Revision ist ungültig." }, { status: 400 });
    }
    changes.expectedRecordRevision = body.expectedRecordRevision as number;
  }
  if (Object.keys(changes).every((key) => key === "expectedRecordRevision")) {
    return Response.json({ error: "Keine gültigen Seitenänderungen angegeben." }, { status: 400 });
  }

  try {
    const { pageId } = await context.params;
    const result = await updatePageMetadata(pageId, changes);
    if (result.kind === "not-found") return Response.json({ error: "Seite nicht gefunden." }, { status: 404 });
    if (result.kind === "invalid-media") return Response.json({ error: "Das Cover gehört nicht zu diesem Workspace." }, { status: 400 });
    if (result.kind === "record-revision-required") return Response.json({ error: "Record-Revision ist erforderlich.", revision: result.revision }, { status: 409 });
    if (result.kind === "conflict") return Response.json({ error: "Der Datenbankeintrag wurde zwischenzeitlich geändert.", revision: result.revision }, { status: 409 });
    if (result.kind === "title-property-missing") return Response.json({ error: "Die Titel-Property der Datenbank fehlt." }, { status: 409 });
    return Response.json({
      page: { id: result.page.id, title: result.page.title, icon: result.page.icon, coverMediaId: result.page.coverMediaId, coverPosition: result.page.coverPosition, revision: result.page.revision },
      ...(result.recordRevision === undefined ? {} : { recordRevision: result.recordRevision }),
    });
  } catch {
    return Response.json({ error: "Titel konnte nicht gespeichert werden." }, { status: 503 });
  }
});

export const PUT = withWorkspaceAccess(async (request: Request, context: PageRouteContext) => {
  if (!isSameOriginRequest(request)) return Response.json({ error: "Ursprungsdomain nicht zulässig." }, { status: 403 });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Ungültige Anfrage." }, { status: 400 });
  }
  if (!isRecord(body) || !Number.isSafeInteger(body.expectedRevision) || (body.expectedRevision as number) < 0) {
    return Response.json({ error: "Revision oder Inhalt ist ungültig." }, { status: 400 });
  }
  const content = validateEditorContent(body.content);
  if (!content) return Response.json({ error: "Der Seiteninhalt ist ungültig oder zu groß." }, { status: 400 });

  try {
    const { pageId } = await context.params;
    const result = await savePageContent(pageId, body.expectedRevision as number, content);
    if (result.kind === "not-found") return Response.json({ error: "Seite nicht gefunden." }, { status: 404 });
    if (result.kind === "collaboration-enabled") return Response.json({ error: "Diese Seite wird über die Kollaboration gespeichert." }, { status: 409 });
    if (result.kind === "conflict") {
      return Response.json({ error: "Die Seite wurde zwischenzeitlich geändert.", revision: result.revision }, { status: 409 });
    }
    if (result.kind === "invalid-media") {
      return Response.json({ error: "Eine referenzierte Mediendatei ist nicht verfügbar." }, { status: 400 });
    }
    if (result.kind === "invalid-database") {
      return Response.json({ error: "Eine eingebettete Datenbank ist nicht verfügbar." }, { status: 400 });
    }
    return Response.json({ revision: result.page.revision, updatedAt: result.page.updatedAt });
  } catch {
    return Response.json({ error: "Änderungen konnten nicht gespeichert werden." }, { status: 503 });
  }
});

export const DELETE = withWorkspaceAccess(async (_request: Request, context: PageRouteContext) => {
  if (!isSameOriginRequest(_request)) return Response.json({ error: "Ursprungsdomain nicht zulässig." }, { status: 403 });
  try {
    const { pageId } = await context.params;
    const deletedCount = await softDeletePage(pageId);
    if (deletedCount === null) return Response.json({ error: "Seite nicht gefunden." }, { status: 404 });
    return Response.json({ deletedCount });
  } catch {
    return Response.json({ error: "Seite konnte nicht in den Papierkorb verschoben werden." }, { status: 503 });
  }
});