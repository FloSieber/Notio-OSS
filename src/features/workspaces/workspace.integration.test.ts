import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { auth, createAuth } from "@/server/auth";
import { canEditPage, canReadDatabase, canReadMedia, getPagePermission } from "@/server/page-access";
import { checkWorkspaceAccess, activeWorkspaceCookieName } from "@/server/workspace-access";
import { withWorkspaceAccess } from "@/server/with-workspace-access";
import { withWorkspaceContext } from "@/server/workspace-context";
import { searchRelationDatabases } from "@/features/databases/database-repository";
import {
  acceptWorkspaceInvitation,
  createWorkspaceInvitation,
  removeWorkspaceMember,
  transferWorkspaceOwnership,
  updateWorkspaceMemberRole,
} from "@/features/workspaces/workspace-service";
import { replacePageGrants } from "@/features/workspaces/page-grants-service";
import { listWorkspacePages } from "@/features/pages/page-repository";
import { prisma } from "@/server/database";

vi.mock("server-only", () => ({}));

const baseURL = process.env.BETTER_AUTH_URL ?? "http://127.0.0.1:3000";
const testPassword = "Workspace-Test-Password-008!";
const fixtureAuth = createAuth({ allowSignUp: true });
const unique = randomUUID();
let signInRequestCount = 0;
let ownerA: { id: string; email: string };
let ownerB: { id: string; email: string };
let adminA: { id: string; email: string };
let adminB: { id: string; email: string };
let editorA: { id: string; email: string };
let viewerA: { id: string; email: string };
let outsider: { id: string; email: string };
let workspaceA = "";
let workspaceB = "";
let ownerlessWorkspace = "";
let sharedPageId = "";
let privatePageId = "";
let databasePageId = "";
let databaseRecordPageId = "";
let betaPageId = "";
let databaseId = "";
let privateDatabaseId = "";
let editorMembershipId = "";
const mediaIds: string[] = [];

async function createUser(prefix: string) {
  const email = `${prefix}-${unique}@example.invalid`;
  const created = await fixtureAuth.api.signUpEmail({ body: { name: prefix, email, password: testPassword } });
  return { id: created.user.id, email };
}

async function signInCookie(email: string) {
  const response = await auth.handler(new Request(new URL("/api/auth/sign-in/email", baseURL), {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: baseURL, "X-Forwarded-For": `198.51.100.${200 + ++signInRequestCount}` },
    body: JSON.stringify({ email, password: testPassword, rememberMe: true }),
  }));
  if (!response.ok) {
    const retryAfter = response.headers.get("retry-after");
    throw new Error(`Synthetic workspace test user could not sign in (HTTP ${response.status}${retryAfter ? `, retry after ${retryAfter}` : ""}).`);
  }
  const headers = response.headers as Headers & { getSetCookie?: () => string[] };
  return (headers.getSetCookie?.() ?? [response.headers.get("set-cookie") ?? ""])
    .map((cookie) => cookie.split(";", 1)[0])
    .filter(Boolean)
    .join("; ");
}

function requestHeaders(sessionCookie: string, workspaceId: string) {
  return new Headers({
    Cookie: `${sessionCookie}; ${activeWorkspaceCookieName}=${workspaceId}`,
    Origin: baseURL,
  });
}

describe("Workspace memberships, grants, and invitations", () => {
  beforeAll(async () => {
    [ownerA, ownerB, adminA, adminB, editorA, viewerA, outsider] = await Promise.all([
      createUser("owner-a"), createUser("owner-b"), createUser("admin-a"), createUser("admin-b"),
      createUser("editor-a"), createUser("viewer-a"), createUser("outsider"),
    ]);
    workspaceA = randomUUID();
    workspaceB = randomUUID();
    ownerlessWorkspace = randomUUID();
    await prisma.workspace.createMany({
      data: [
        { id: workspaceA, name: "Marketing Alpha" },
        { id: workspaceB, name: "Knowledge Beta" },
        { id: ownerlessWorkspace, name: "Unassigned locked workspace" },
      ],
    });
    await prisma.workspaceMembership.createMany({
      data: [
        { workspaceId: workspaceA, userId: ownerA.id, role: "OWNER" },
        { workspaceId: workspaceA, userId: adminA.id, role: "ADMIN" },
        { workspaceId: workspaceA, userId: adminB.id, role: "ADMIN" },
        { workspaceId: workspaceA, userId: editorA.id, role: "EDITOR" },
        { workspaceId: workspaceA, userId: viewerA.id, role: "VIEWER" },
        { workspaceId: workspaceB, userId: ownerB.id, role: "OWNER" },
      ],
    });
    await Promise.all([
      prisma.workspace.update({ where: { id: workspaceA }, data: { ownerUserId: ownerA.id } }),
      prisma.workspace.update({ where: { id: workspaceB }, data: { ownerUserId: ownerB.id } }),
    ]);
    editorMembershipId = (await prisma.workspaceMembership.findUniqueOrThrow({
      where: { workspaceId_userId: { workspaceId: workspaceA, userId: editorA.id } },
      select: { id: true },
    })).id;

    sharedPageId = randomUUID();
    privatePageId = randomUUID();
    databasePageId = randomUUID();
    databaseRecordPageId = randomUUID();
    databaseId = randomUUID();
    privateDatabaseId = randomUUID();
    betaPageId = randomUUID();
    await prisma.page.createMany({
      data: [
        { id: sharedPageId, workspaceId: workspaceA, title: "Shared campaign" },
        { id: privatePageId, workspaceId: workspaceA, title: "Private plan" },
        { id: databasePageId, workspaceId: workspaceA, title: "Shared content plan" },
        { id: databaseRecordPageId, workspaceId: workspaceA, title: "April post" },
        { id: betaPageId, workspaceId: workspaceB, title: "Beta-only knowledge" },
      ],
    });
    const sharedMedia = await prisma.mediaAsset.create({
      data: { workspaceId: workspaceA, createdByUserId: ownerA.id, originalFilename: "shared.png", storageKey: `${randomUUID()}.png`, mimeType: "image/png", byteSize: 8, status: "ACTIVE" },
    });
    const privateMedia = await prisma.mediaAsset.create({
      data: { workspaceId: workspaceA, createdByUserId: ownerA.id, originalFilename: "private.png", storageKey: `${randomUUID()}.png`, mimeType: "image/png", byteSize: 8, status: "ACTIVE" },
    });
    mediaIds.push(sharedMedia.id, privateMedia.id);
    await prisma.pageMediaReference.createMany({
      data: [
        { workspaceId: workspaceA, pageId: sharedPageId, mediaId: sharedMedia.id, blockId: "shared-image" },
        { workspaceId: workspaceA, pageId: privatePageId, mediaId: privateMedia.id, blockId: "private-image" },
      ],
    });
    await prisma.database.create({ data: { id: databaseId, workspaceId: workspaceA, pageId: databasePageId, title: "Content plan" } });
    await prisma.database.create({ data: { id: privateDatabaseId, workspaceId: workspaceA, pageId: privatePageId, title: "Private launch budget" } });
    await prisma.databaseRecord.create({ data: { workspaceId: workspaceA, databaseId, pageId: databaseRecordPageId, position: 0 } });
    await prisma.pageGrant.createMany({
      data: [
        { workspaceId: workspaceA, pageId: sharedPageId, userId: editorA.id, permission: "EDIT" },
        { workspaceId: workspaceA, pageId: sharedPageId, userId: viewerA.id, permission: "EDIT" },
        { workspaceId: workspaceA, pageId: databasePageId, userId: viewerA.id, permission: "EDIT" },
      ],
    });
  });

  afterAll(async () => {
    await prisma.pageMediaReference.deleteMany({ where: { mediaId: { in: mediaIds } } });
    await prisma.mediaAsset.deleteMany({ where: { id: { in: mediaIds } } });
    await prisma.workspace.deleteMany({ where: { id: { in: [workspaceA, workspaceB, ownerlessWorkspace].filter(Boolean) } } });
    const userIds = [ownerA?.id, ownerB?.id, adminA?.id, adminB?.id, editorA?.id, viewerA?.id, outsider?.id].filter((id): id is string => Boolean(id));
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.$disconnect();
  });

  it("keeps independent memberships and denies an ownerless workspace", async () => {
    const ownerCookie = await signInCookie(ownerA.email);
    expect((await checkWorkspaceAccess(requestHeaders(ownerCookie, workspaceA))).kind).toBe("authorized");
    expect((await checkWorkspaceAccess(requestHeaders(ownerCookie, workspaceB))).kind).toBe("forbidden");
    expect((await checkWorkspaceAccess(requestHeaders(ownerCookie, ownerlessWorkspace))).kind).toBe("forbidden");
    expect(await prisma.workspaceMembership.count({ where: { workspaceId: workspaceA, role: "OWNER" } })).toBe(1);
    expect((await prisma.workspace.findUniqueOrThrow({ where: { id: ownerlessWorkspace } })).ownerUserId).toBeNull();
  });

  it("enforces explicit page grants and database-container visibility", async () => {
    const editorContext = { workspaceId: workspaceA, userId: editorA.id, role: "EDITOR" as const };
    const viewerContext = { workspaceId: workspaceA, userId: viewerA.id, role: "VIEWER" as const };
    expect(await withWorkspaceContext(editorContext, () => getPagePermission(sharedPageId))).toBe("EDIT");
    expect(await withWorkspaceContext(editorContext, () => getPagePermission(privatePageId))).toBeNull();
    expect(await withWorkspaceContext(viewerContext, () => getPagePermission(sharedPageId))).toBe("READ");
    expect(await withWorkspaceContext(viewerContext, () => canEditPage(sharedPageId))).toBe(false);
    expect(await withWorkspaceContext(viewerContext, () => canReadDatabase(databaseId))).toBe(true);
    expect(await withWorkspaceContext(viewerContext, () => canReadMedia(mediaIds[0]))).toBe(true);
    expect(await withWorkspaceContext(viewerContext, () => canReadMedia(mediaIds[1]))).toBe(false);
    expect(await withWorkspaceContext({ workspaceId: workspaceA, userId: ownerA.id, role: "OWNER" }, () => canReadMedia(mediaIds[1]))).toBe(true);
    const viewerRelationSearch = await withWorkspaceContext(viewerContext, () => searchRelationDatabases(databaseId, "Private", 0));
    expect(viewerRelationSearch).toMatchObject({ kind: "ok", items: [] });
    const ownerRelationSearch = await withWorkspaceContext({ workspaceId: workspaceA, userId: ownerA.id, role: "OWNER" }, () => searchRelationDatabases(databaseId, "Private", 0));
    expect(ownerRelationSearch).toMatchObject({ kind: "ok", items: [{ id: privateDatabaseId, title: "Private launch budget" }] });
    expect(await withWorkspaceContext(viewerContext, () => getPagePermission(databaseRecordPageId))).toBe("READ");
    expect(await withWorkspaceContext(viewerContext, () => canEditPage(databaseRecordPageId))).toBe(false);
    expect(await withWorkspaceContext({ workspaceId: workspaceB, userId: ownerB.id, role: "OWNER" }, () => getPagePermission(sharedPageId))).toBeNull();
  });

  it("replaces explicit grants and never exposes private pages through workspace navigation", async () => {
    const ownerContext = { workspaceId: workspaceA, userId: ownerA.id, role: "OWNER" as const };
    const viewerContext = { workspaceId: workspaceA, userId: viewerA.id, role: "VIEWER" as const };
    const beforeGrant = await withWorkspaceContext(viewerContext, () => listWorkspacePages());
    expect(beforeGrant.map((page) => page.id)).not.toContain(privatePageId);
    const updated = await withWorkspaceContext(ownerContext, () => replacePageGrants(privatePageId, [
      { userId: viewerA.id, permission: "READ" },
    ]));
    expect(updated).toMatchObject({ kind: "updated", count: 1 });
    expect(await withWorkspaceContext(viewerContext, () => getPagePermission(privatePageId))).toBe("READ");
    const visiblePages = await withWorkspaceContext(viewerContext, () => listWorkspacePages());
    expect(visiblePages.map((page) => page.id)).toContain(privatePageId);

    await withWorkspaceContext(ownerContext, () => replacePageGrants(privatePageId, []));
    expect(await withWorkspaceContext(viewerContext, () => getPagePermission(privatePageId))).toBeNull();
    expect(await withWorkspaceContext(viewerContext, () => listWorkspacePages()).then((pages) => pages.map((page) => page.id))).not.toContain(privatePageId);
  });

  it("blocks Viewer writes and Editor member management at the API guard", async () => {
    let handlerCalled = false;
    const write = withWorkspaceAccess(async () => {
      handlerCalled = true;
      return Response.json({ ok: true });
    }, "write");
    const manage = withWorkspaceAccess(async () => Response.json({ ok: true }), "manage");
    const viewerCookie = await signInCookie(viewerA.email);
    const editorCookie = await signInCookie(editorA.email);
    const adminCookie = await signInCookie(adminA.email);
    expect((await write(new Request(`${baseURL}/api/private`, { method: "PATCH", headers: requestHeaders(viewerCookie, workspaceA) }))).status).toBe(403);
    expect(handlerCalled).toBe(false);
    expect((await manage(new Request(`${baseURL}/api/members`, { headers: requestHeaders(editorCookie, workspaceA) }))).status).toBe(403);
    expect((await manage(new Request(`${baseURL}/api/members`, { headers: requestHeaders(adminCookie, workspaceA) }))).status).toBe(200);
    expect(await withWorkspaceContext({ workspaceId: workspaceA, userId: adminA.id, role: "ADMIN" }, () => updateWorkspaceMemberRole(editorMembershipId, "VIEWER")))
      .toEqual({ kind: "updated" });
    await withWorkspaceContext({ workspaceId: workspaceA, userId: adminA.id, role: "ADMIN" }, () => updateWorkspaceMemberRole(editorMembershipId, "EDITOR"));
  });

  it("prevents Admins from changing or removing other Admins while Owners can demote them", async () => {
    const adminMembership = await prisma.workspaceMembership.findUniqueOrThrow({
      where: { workspaceId_userId: { workspaceId: workspaceA, userId: adminB.id } },
    });
    const adminCookie = await signInCookie(adminA.email);
    const ownerCookie = await signInCookie(ownerA.email);
    const { PATCH, DELETE } = await import("@/app/api/workspaces/members/[membershipId]/route");
    const memberURL = `${baseURL}/api/workspaces/members/${adminMembership.id}`;

    const roleChange = await PATCH(new Request(memberURL, {
      method: "PATCH",
      headers: { ...Object.fromEntries(requestHeaders(adminCookie, workspaceA)), "Content-Type": "application/json" },
      body: JSON.stringify({ role: "EDITOR" }),
    }), { params: Promise.resolve({ membershipId: adminMembership.id }) });
    const removal = await DELETE(new Request(memberURL, {
      method: "DELETE",
      headers: requestHeaders(adminCookie, workspaceA),
    }), { params: Promise.resolve({ membershipId: adminMembership.id }) });
    expect(roleChange.status).toBe(403);
    expect(removal.status).toBe(403);
    expect(await prisma.workspaceMembership.findUniqueOrThrow({ where: { id: adminMembership.id } })).toMatchObject({ role: "ADMIN" });

    const ownerDemotion = await PATCH(new Request(memberURL, {
      method: "PATCH",
      headers: { ...Object.fromEntries(requestHeaders(ownerCookie, workspaceA)), "Content-Type": "application/json" },
      body: JSON.stringify({ role: "EDITOR" }),
    }), { params: Promise.resolve({ membershipId: adminMembership.id }) });
    expect(ownerDemotion.status).toBe(200);
    expect(await prisma.workspaceMembership.findUniqueOrThrow({ where: { id: adminMembership.id } })).toMatchObject({ role: "EDITOR" });
  });

  it("returns only granted page IDs from direct APIs and denies cross-workspace IDOR", async () => {
    const viewerCookie = await signInCookie(viewerA.email);
    const ownerCookie = await signInCookie(ownerA.email);
    const { GET: getPage } = await import("@/app/api/pages/[pageId]/route");
    const shared = await getPage(new Request(`${baseURL}/api/pages/${sharedPageId}`, { headers: requestHeaders(viewerCookie, workspaceA) }), {
      params: Promise.resolve({ pageId: sharedPageId }),
    });
    const privatePage = await getPage(new Request(`${baseURL}/api/pages/${privatePageId}`, { headers: requestHeaders(viewerCookie, workspaceA) }), {
      params: Promise.resolve({ pageId: privatePageId }),
    });
    const crossWorkspace = await getPage(new Request(`${baseURL}/api/pages/${betaPageId}`, { headers: requestHeaders(ownerCookie, workspaceA) }), {
      params: Promise.resolve({ pageId: betaPageId }),
    });
    expect(shared.status).toBe(200);
    expect(privatePage.status).toBe(404);
    expect(crossWorkspace.status).toBe(404);

    const { PUT: savePage } = await import("@/app/api/pages/[pageId]/route");
    const write = await savePage(new Request(`${baseURL}/api/pages/${sharedPageId}`, {
      method: "PUT",
      headers: { ...Object.fromEntries(requestHeaders(viewerCookie, workspaceA)), "Content-Type": "application/json" },
      body: JSON.stringify({ expectedRevision: 0, content: [{ type: "paragraph", content: "forbidden" }] }),
    }), { params: Promise.resolve({ pageId: sharedPageId }) });
    expect(write.status).toBe(403);
  });

  it("revokes access immediately when a membership is removed", async () => {
    const cookie = await signInCookie(editorA.email);
    expect((await checkWorkspaceAccess(requestHeaders(cookie, workspaceA))).kind).toBe("authorized");
    await prisma.workspaceMembership.delete({ where: { id: editorMembershipId } });
    expect((await checkWorkspaceAccess(requestHeaders(cookie, workspaceA))).kind).toBe("forbidden");
  });

  it("stores invitation token hashes and rejects reuse, revoked, expired, or mismatched identities", async () => {
    const invitation = await withWorkspaceContext({ workspaceId: workspaceA, userId: ownerA.id, role: "OWNER" }, () =>
      createWorkspaceInvitation(ownerB.email, "EDITOR", baseURL));
    expect(invitation.kind).toBe("created");
    if (invitation.kind !== "created") throw new Error("Expected a new invitation.");
    const token = new URL(invitation.inviteUrl).hash.slice(1);
    const stored = await prisma.workspaceInvitation.findUniqueOrThrow({ where: { id: invitation.invitation.id } });
    expect(stored.tokenHash).not.toBe(token);
    expect(stored.tokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(await acceptWorkspaceInvitation({ token, signedInUserId: ownerA.id })).toEqual({ kind: "sign-in-required" });
    expect((await acceptWorkspaceInvitation({ token, signedInUserId: ownerB.id })).kind).toBe("accepted");
    expect((await acceptWorkspaceInvitation({ token, signedInUserId: ownerB.id })).kind).toBe("invalid");

    const revoked = await withWorkspaceContext({ workspaceId: workspaceA, userId: ownerA.id, role: "OWNER" }, () =>
      createWorkspaceInvitation(`revoked-${unique}@example.invalid`, "VIEWER", baseURL));
    if (revoked.kind !== "created") throw new Error("Expected a revocable invitation.");
    const revokedToken = new URL(revoked.inviteUrl).hash.slice(1);
    const revokeResult = await withWorkspaceContext({ workspaceId: workspaceA, userId: ownerA.id, role: "OWNER" }, () =>
      import("@/features/workspaces/workspace-service").then(({ revokeWorkspaceInvitation }) => revokeWorkspaceInvitation(revoked.invitation.id)));
    expect(revokeResult.kind).toBe("revoked");
    expect((await acceptWorkspaceInvitation({ token: revokedToken, name: "Revoked", password: testPassword })).kind).toBe("invalid");

    const expired = await withWorkspaceContext({ workspaceId: workspaceA, userId: ownerA.id, role: "OWNER" }, () =>
      createWorkspaceInvitation(`expired-${unique}@example.invalid`, "VIEWER", baseURL));
    if (expired.kind !== "created") throw new Error("Expected an expiring invitation.");
    const expiredToken = new URL(expired.inviteUrl).hash.slice(1);
    await prisma.workspaceInvitation.update({ where: { id: expired.invitation.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await acceptWorkspaceInvitation({ token: expiredToken, name: "Expired", password: testPassword })).kind).toBe("invalid");
  });

  it("creates invited accounts only after a valid token and never stores a plaintext password", async () => {
    const email = `invite-new-${unique}@example.invalid`;
    const invitation = await withWorkspaceContext({ workspaceId: workspaceA, userId: ownerA.id, role: "OWNER" }, () =>
      createWorkspaceInvitation(email, "VIEWER", baseURL));
    if (invitation.kind !== "created") throw new Error("Expected a new invitation.");
    const token = new URL(invitation.inviteUrl).hash.slice(1);
    expect(await acceptWorkspaceInvitation({ token, name: "Invited User", password: "123456789" })).toEqual({ kind: "invalid-account-details" });
    const password = "1234567890";
    const accepted = await acceptWorkspaceInvitation({ token, name: "Invited User", password });
    expect(accepted.kind).toBe("accepted");
    if (accepted.kind !== "accepted") throw new Error("Expected invitation acceptance.");
    const [membership, credential] = await Promise.all([
      prisma.workspaceMembership.findUniqueOrThrow({ where: { workspaceId_userId: { workspaceId: workspaceA, userId: accepted.userId } } }),
      prisma.account.findFirstOrThrow({ where: { userId: accepted.userId, providerId: "credential" } }),
    ]);
    expect(membership.role).toBe("VIEWER");
    expect(credential.password).not.toBe(password);
    expect((await prisma.workspaceInvitation.findUniqueOrThrow({ where: { id: invitation.invitation.id } })).acceptedAt).not.toBeNull();
  });

  it("prevents Admin from transferring ownership or removing the Owner", async () => {
    await expect(withWorkspaceContext({ workspaceId: workspaceA, userId: adminA.id, role: "ADMIN" }, () =>
      transferWorkspaceOwnership(editorMembershipId))).rejects.toThrow("Workspace owner role required");
    const ownerMembership = await prisma.workspaceMembership.findUniqueOrThrow({
      where: { workspaceId_userId: { workspaceId: workspaceA, userId: ownerA.id } },
    });
    const result = await withWorkspaceContext({ workspaceId: workspaceA, userId: adminA.id, role: "ADMIN" }, () =>
      removeWorkspaceMember(ownerMembership.id));
    expect(result.kind).toBe("not-found");
    expect((await prisma.workspace.findUniqueOrThrow({ where: { id: workspaceA } })).ownerUserId).toBe(ownerA.id);
  });

  it("transfers ownership atomically and demotes the former owner to Admin", async () => {
    const adminMembership = await prisma.workspaceMembership.findUniqueOrThrow({
      where: { workspaceId_userId: { workspaceId: workspaceA, userId: adminA.id } },
    });
    const ownerMembership = await prisma.workspaceMembership.findUniqueOrThrow({
      where: { workspaceId_userId: { workspaceId: workspaceA, userId: ownerA.id } },
    });
    expect(await withWorkspaceContext({ workspaceId: workspaceA, userId: ownerA.id, role: "OWNER" }, () =>
      transferWorkspaceOwnership(adminMembership.id))).toEqual({ kind: "transferred" });
    expect(await prisma.workspace.findUniqueOrThrow({ where: { id: workspaceA } })).toMatchObject({ ownerUserId: adminA.id });
    expect(await prisma.workspaceMembership.findUniqueOrThrow({ where: { id: ownerMembership.id } })).toMatchObject({ role: "ADMIN" });
    expect(await prisma.workspaceMembership.findUniqueOrThrow({ where: { id: adminMembership.id } })).toMatchObject({ role: "OWNER" });

    expect(await withWorkspaceContext({ workspaceId: workspaceA, userId: adminA.id, role: "OWNER" }, () =>
      transferWorkspaceOwnership(ownerMembership.id))).toEqual({ kind: "transferred" });
    expect((await prisma.workspace.findUniqueOrThrow({ where: { id: workspaceA } })).ownerUserId).toBe(ownerA.id);
  });
});