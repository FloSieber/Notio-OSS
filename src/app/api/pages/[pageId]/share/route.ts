import { listPageGrants, replacePageGrants } from "@/features/workspaces/page-grants-service";
import { withWorkspaceAccess } from "@/server/with-workspace-access";
import { isSameOriginRequest } from "@/features/pages/page-validation";

type Context = { params: Promise<{ pageId: string }> };

export const GET = withWorkspaceAccess(async (_request: Request, context: Context) => {
  const { pageId } = await context.params;
  const result = await listPageGrants(pageId);
  return result ? Response.json(result, { headers: { "Cache-Control": "no-store" } }) : Response.json({ error: "Seite nicht gefunden." }, { status: 404 });
}, "manage");

export const PUT = withWorkspaceAccess(async (request: Request, context: Context) => {
  if (!isSameOriginRequest(request)) return Response.json({ error: "Ursprungsdomain nicht zulässig." }, { status: 403 });
  let body: unknown;
  try { body = await request.json(); } catch { return Response.json({ error: "Ungültige Anfrage." }, { status: 400 }); }
  const grants = body && typeof body === "object" && "grants" in body ? body.grants : null;
  const expectedGrants = body && typeof body === "object" && "expectedGrants" in body ? body.expectedGrants : undefined;
  const { pageId } = await context.params;
  const result = await replacePageGrants(pageId, grants, expectedGrants);
  if (result.kind === "invalid") return Response.json({ error: "Freigaben sind ungültig." }, { status: 400 });
  if (result.kind === "invalid-members") return Response.json({ error: "Freigaben sind nur für aktuelle Workspace-Mitglieder möglich." }, { status: 400 });
  if (result.kind === "not-found") return Response.json({ error: "Seite nicht gefunden." }, { status: 404 });
  if (result.kind === "forbidden") return Response.json({ error: "Workspace-Administration erforderlich." }, { status: 403 });
  if (result.kind === "conflict") return Response.json({ error: "Die Freigaben wurden zwischenzeitlich geändert. Bitte neu laden." }, { status: 409 });
  return Response.json({ ok: true, count: result.count });
}, "manage");