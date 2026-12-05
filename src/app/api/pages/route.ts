import { createPage, listWorkspacePages } from "@/features/pages/page-repository";
import { isSameOriginRequest, isUuid, normalizePageTitle } from "@/features/pages/page-validation";
import { withWorkspaceAccess } from "@/server/with-workspace-access";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export const GET = withWorkspaceAccess(async () => {
  try {
    return Response.json({ pages: await listWorkspacePages() }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "Seiten konnten nicht geladen werden." }, { status: 503 });
  }
});

export const POST = withWorkspaceAccess(async (request: Request) => {
  if (!isSameOriginRequest(request)) return Response.json({ error: "Ursprungsdomain nicht zulässig." }, { status: 403 });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Ungültige Anfrage." }, { status: 400 });
  }
  if (!isRecord(body)) return Response.json({ error: "Ungültige Anfrage." }, { status: 400 });

  const title = normalizePageTitle(body.title ?? "Unbenannte Seite");
  const parentId = body.parentId === undefined ? null : body.parentId;
  if (!title || (parentId !== null && (typeof parentId !== "string" || !isUuid(parentId)))) {
    return Response.json({ error: "Titel oder übergeordnete Seite ist ungültig." }, { status: 400 });
  }

  try {
    const page = await createPage(title, parentId);
    if (!page) return Response.json({ error: "Übergeordnete Seite wurde nicht gefunden." }, { status: 404 });
    return Response.json({ page: { id: page.id, title: page.title, parentId: page.parentId, revision: page.revision } }, { status: 201 });
  } catch {
    return Response.json({ error: "Seite konnte nicht erstellt werden." }, { status: 503 });
  }
});