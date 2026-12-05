import "server-only";
import { isSameOriginRequest } from "@/features/pages/page-validation";
import { checkWorkspaceAccess, withWorkspaceAccessContext } from "@/server/workspace-access";

export type WorkspaceAccessMode = "read" | "write" | "manage" | "owner";
const accessModes: readonly WorkspaceAccessMode[] = ["read", "write", "manage", "owner"];

function modeForRequest(request: Request): WorkspaceAccessMode {
  return request.method === "GET" || request.method === "HEAD" ? "read" : "write";
}

function isAllowed(role: string, mode: WorkspaceAccessMode) {
  if (mode === "read") return true;
  if (mode === "write") return role !== "VIEWER";
  if (mode === "manage") return role === "OWNER" || role === "ADMIN";
  return role === "OWNER";
}

export function withWorkspaceAccess<Arguments extends unknown[]>(
  handler: (request: Request, ...arguments_: Arguments) => Promise<Response>,
  modeOrWorkspaceId?: WorkspaceAccessMode | string,
) {
  return async (request: Request, ...arguments_: Arguments): Promise<Response> => {
    const explicitWorkspaceId = modeOrWorkspaceId && !accessModes.includes(modeOrWorkspaceId as WorkspaceAccessMode)
      ? modeOrWorkspaceId
      : undefined;
    const mode = modeOrWorkspaceId && accessModes.includes(modeOrWorkspaceId as WorkspaceAccessMode)
      ? modeOrWorkspaceId as WorkspaceAccessMode
      : undefined;
    let access;
    try {
      access = await checkWorkspaceAccess(new Headers(request.headers), explicitWorkspaceId);
    } catch {
      return Response.json(
        { error: "Authentifizierung ist vorübergehend nicht verfügbar." },
        { status: 503, headers: { "Cache-Control": "no-store" } },
      );
    }
    if (access.kind !== "authorized") {
      const unauthenticated = access.kind === "unauthenticated";
      return Response.json(
        { error: unauthenticated ? "Für diesen Workspace ist eine gültige Sitzung erforderlich." : access.kind === "workspace-required" ? "Wähle zuerst einen Workspace aus." : "Für diesen Workspace ist keine Berechtigung erteilt." },
        { status: unauthenticated ? 401 : 403, headers: { "Cache-Control": "no-store" } },
      );
    }
    if (!isAllowed(access.access.role, mode ?? modeForRequest(request))) {
      return Response.json({ error: "Für diese Aktion fehlt die erforderliche Workspace-Rolle." }, { status: 403, headers: { "Cache-Control": "no-store" } });
    }
    if (request.method !== "GET" && request.method !== "HEAD" && !isSameOriginRequest(request)) {
      return Response.json({ error: "Ursprungsdomain nicht zulässig." }, { status: 403, headers: { "Cache-Control": "no-store" } });
    }
    return withWorkspaceAccessContext(access.access, () => handler(request, ...arguments_));
  };
}