import "server-only";
import { headers } from "next/headers";
import { auth } from "@/server/auth";
import { prisma } from "@/server/database";
import { withWorkspaceContext, type WorkspaceContext, type WorkspaceRole } from "@/server/workspace-context";

export const activeWorkspaceCookieName = "notio-oss.active-workspace";

export type WorkspaceAccess = {
  user: {
    id: string;
    name: string;
    email: string;
    emailVerified: boolean;
    image: string | null;
    accountStatus: string;
  };
  workspaceId: string;
  role: WorkspaceRole;
};

export function withWorkspaceAccessContext<Result>(access: WorkspaceAccess, callback: () => Result): Result {
  const context: WorkspaceContext = {
    workspaceId: access.workspaceId,
    userId: access.user.id,
    role: access.role,
  };
  return withWorkspaceContext(context, callback);
}

export type WorkspaceAccessResult =
  | { kind: "unauthenticated" }
  | { kind: "forbidden" }
  | { kind: "workspace-required" }
  | { kind: "authorized"; access: WorkspaceAccess };

export type ActiveWorkspaceUser = WorkspaceAccess["user"];

function readCookie(requestHeaders: Headers, cookieName: string) {
  for (const part of (requestHeaders.get("cookie") ?? "").split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0 || part.slice(0, separator).trim() !== cookieName) continue;
    try {
      return decodeURIComponent(part.slice(separator + 1).trim());
    } catch {
      return null;
    }
  }
  return null;
}

export async function getAuthenticatedUser(requestHeaders?: Headers): Promise<ActiveWorkspaceUser | null> {
  const sessionHeaders = requestHeaders ?? await headers();
  const session = await auth.api.getSession({ headers: sessionHeaders, query: { disableCookieCache: true } });
  if (!session) return null;
  return prisma.user.findFirst({
    where: { id: session.user.id, accountStatus: "ACTIVE" },
    select: {
      id: true,
      name: true,
      email: true,
      emailVerified: true,
      image: true,
      accountStatus: true,
    },
  });
}

export async function checkWorkspaceAccess(requestHeaders?: Headers, explicitWorkspaceId?: string): Promise<WorkspaceAccessResult> {
  const currentHeaders = requestHeaders ?? await headers();
  const session = await auth.api.getSession({ headers: currentHeaders, query: { disableCookieCache: true } });
  if (!session) return { kind: "unauthenticated" };
  const user = await prisma.user.findFirst({
    where: { id: session.user.id, accountStatus: "ACTIVE" },
    select: {
      id: true,
      name: true,
      email: true,
      emailVerified: true,
      image: true,
      accountStatus: true,
    },
  });
  if (!user) return { kind: "forbidden" };

  let workspaceId = explicitWorkspaceId ?? readCookie(currentHeaders, activeWorkspaceCookieName);
  if (!workspaceId) {
    const memberships = await prisma.workspaceMembership.findMany({
      where: { userId: user.id },
      orderBy: [{ createdAt: "asc" }, { workspaceId: "asc" }],
      select: { workspaceId: true },
      take: 2,
    });
    if (memberships.length === 0) return { kind: "forbidden" };
    if (memberships.length > 1) return { kind: "workspace-required" };
    workspaceId = memberships[0].workspaceId;
  }

  const [membership, workspace] = await Promise.all([
    prisma.workspaceMembership.findUnique({
      where: { workspaceId_userId: { workspaceId, userId: user.id } },
      select: { role: true },
    }),
    prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { id: true, ownerUserId: true },
    }),
  ]);
  if (!membership || !workspace?.ownerUserId) return { kind: "forbidden" };

  const ownerMembership = await prisma.workspaceMembership.findUnique({
    where: { workspaceId_userId: { workspaceId, userId: workspace.ownerUserId } },
    select: { role: true },
  });
  if (ownerMembership?.role !== "OWNER" || membership.role === "OWNER" && workspace.ownerUserId !== user.id) {
    return { kind: "forbidden" };
  }
  return { kind: "authorized", access: { user, workspaceId: workspace.id, role: membership.role } };
}

export async function getWorkspaceAccess(requestHeaders?: Headers, explicitWorkspaceId?: string): Promise<WorkspaceAccess | null> {
  const result = await checkWorkspaceAccess(requestHeaders, explicitWorkspaceId);
  return result.kind === "authorized" ? result.access : null;
}
