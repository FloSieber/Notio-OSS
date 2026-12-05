import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { vi } from "vitest";
import { auth, createAuth } from "@/server/auth";
import { checkWorkspaceAccess } from "@/server/workspace-access";
import { withWorkspaceAccess } from "@/server/with-workspace-access";
import { assignWorkspaceOwner } from "@/server/workspace-bootstrap";
import { prisma } from "@/server/database";

vi.mock("server-only", () => ({}));

const baseURL = process.env.BETTER_AUTH_URL ?? "http://127.0.0.1:3000";
const fixtureAuth = createAuth({ allowSignUp: true });
const originalPassword = "VeryStrong!Test-Password-007";
const updatedPassword = "EvenStronger!New-Password-007";
const rateLimitTestIp = "198.51.100.77";
const unique = randomUUID();
const ownerEmail = `auth-owner-${unique}@example.invalid`;
const otherEmail = `auth-other-${unique}@example.invalid`;
let ownerUserId = "";
let otherUserId = "";
let ownerWorkspaceId = "";
let otherWorkspaceId = "";
let bootstrapWorkspaceId = "";

async function requestAuth(
  instance: typeof auth,
  endpoint: string,
  body: Record<string, unknown>,
  options: { cookie?: string; ip?: string } = {},
) {
  const headers = new Headers({
    "Content-Type": "application/json",
    Origin: baseURL,
  });
  if (options.cookie) headers.set("Cookie", options.cookie);
  if (options.ip) headers.set("X-Forwarded-For", options.ip);
  return instance.handler(new Request(new URL(`/api/auth/${endpoint}`, baseURL), {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  }));
}

function cookieHeader(response: Response) {
  const headers = response.headers as Headers & { getSetCookie?: () => string[] };
  return (headers.getSetCookie?.() ?? [response.headers.get("set-cookie") ?? ""])
    .map((cookie) => cookie.split(";", 1)[0])
    .filter(Boolean)
    .join("; ");
}

async function signIn(email: string, password: string, ip = "198.51.100.10") {
  return requestAuth(auth, "sign-in/email", { email, password, rememberMe: true }, { ip });
}

describe("Better Auth PostgreSQL integration", () => {
  beforeAll(async () => {
    const owner = await fixtureAuth.api.signUpEmail({ body: { name: "Auth Owner", email: ownerEmail, password: originalPassword } });
    const other = await fixtureAuth.api.signUpEmail({ body: { name: "Other User", email: otherEmail, password: originalPassword } });
    ownerUserId = owner.user.id;
    otherUserId = other.user.id;
    ownerWorkspaceId = randomUUID();
    otherWorkspaceId = randomUUID();
    bootstrapWorkspaceId = randomUUID();
    await prisma.workspace.createMany({
      data: [
        { id: ownerWorkspaceId, name: "Auth integration workspace" },
        { id: otherWorkspaceId, name: "Other integration workspace" },
        { id: bootstrapWorkspaceId, name: "Unassigned bootstrap workspace" },
      ],
    });
    await prisma.workspaceMembership.createMany({
      data: [
        { workspaceId: ownerWorkspaceId, userId: ownerUserId, role: "OWNER" },
        { workspaceId: otherWorkspaceId, userId: otherUserId, role: "OWNER" },
      ],
    });
    await Promise.all([
      prisma.workspace.update({ where: { id: ownerWorkspaceId }, data: { ownerUserId } }),
      prisma.workspace.update({ where: { id: otherWorkspaceId }, data: { ownerUserId: otherUserId } }),
    ]);
  });

  afterAll(async () => {
    await prisma.workspace.deleteMany({ where: { id: { in: [ownerWorkspaceId, otherWorkspaceId, bootstrapWorkspaceId].filter(Boolean) } } });
    if (ownerUserId || otherUserId) {
      await prisma.user.deleteMany({ where: { id: { in: [ownerUserId, otherUserId].filter(Boolean) } } });
    }
  });

  it("disables public signup and does not enumerate unknown emails", async () => {
    const signup = await requestAuth(auth, "sign-up/email", {
      name: "Public attempt",
      email: `public-${unique}@example.invalid`,
      password: originalPassword,
    });
    expect(signup.ok).toBe(false);

    const known = await signIn(ownerEmail, "wrong-password", "198.51.100.11");
    const unknown = await signIn(`missing-${unique}@example.invalid`, "wrong-password", "198.51.100.12");
    expect(known.ok).toBe(false);
    expect(unknown.status).toBe(known.status);

    const reset = await requestAuth(auth, "request-password-reset", {
      email: ownerEmail,
      redirectTo: `${baseURL}/login`,
    });
    const verification = await requestAuth(auth, "send-verification-email", {
      email: ownerEmail,
      callbackURL: `${baseURL}/login`,
    });
    expect(reset.ok).toBe(false);
    expect(verification.ok).toBe(false);
  });

  it("creates a database-backed session and denies foreign workspace access", async () => {
    const response = await signIn(ownerEmail, originalPassword);
    expect(response.ok).toBe(true);
    const cookie = cookieHeader(response);
    expect(cookie).not.toBe("");
    expect(cookie).toContain("notio-oss.session_token=");
    expect((await checkWorkspaceAccess(new Headers({ Cookie: cookie.replaceAll("notio-oss.", "other-installation.") }), ownerWorkspaceId)).kind)
      .toBe("unauthenticated");

    const headers = new Headers({ Cookie: cookie });
    const ownAccess = await checkWorkspaceAccess(headers, ownerWorkspaceId);
    const foreignAccess = await checkWorkspaceAccess(headers, otherWorkspaceId);
    expect(ownAccess.kind).toBe("authorized");
    expect(foreignAccess.kind).toBe("forbidden");
    expect((await checkWorkspaceAccess(new Headers({ Cookie: "notio-oss.session_token=invalid" }), ownerWorkspaceId)).kind)
      .toBe("unauthenticated");

    let handlerCalled = false;
    const guarded = withWorkspaceAccess(async () => {
      handlerCalled = true;
      return Response.json({ ok: true });
    }, ownerWorkspaceId);
    const anonymousResponse = await guarded(new Request(`${baseURL}/api/private`));
    expect(anonymousResponse.status).toBe(401);
    expect(handlerCalled).toBe(false);

    const ownerResponse = await guarded(new Request(`${baseURL}/api/private`, { headers: { Cookie: cookie } }));
    expect(ownerResponse.status).toBe(200);
    expect(handlerCalled).toBe(true);

    const otherLogin = await signIn(otherEmail, originalPassword, "198.51.100.19");
    const foreignResponse = await guarded(new Request(`${baseURL}/api/private`, { headers: { Cookie: cookieHeader(otherLogin) } }));
    expect(foreignResponse.status).toBe(403);
  });

  it("assigns the first owner explicitly and makes same-owner bootstrap repeatable", async () => {
    const bootstrapEmail = `bootstrap-${unique}@example.invalid`;
    const input = {
      workspaceId: bootstrapWorkspaceId,
      email: bootstrapEmail,
      name: "Local Bootstrap Owner",
      password: "1234567890",
    };

    const created = await assignWorkspaceOwner(input);
    expect(created.kind).toBe("created");
    if (created.kind !== "created") throw new Error("Expected a newly assigned local owner.");
    const repeat = await assignWorkspaceOwner(input);
    expect(repeat).toEqual({ kind: "already-assigned", userId: created.userId });

    const [workspace, user, credential] = await Promise.all([
      prisma.workspace.findUniqueOrThrow({ where: { id: bootstrapWorkspaceId } }),
      prisma.user.findUniqueOrThrow({ where: { id: created.userId } }),
      prisma.account.findFirstOrThrow({ where: { userId: created.userId, providerId: "credential" } }),
    ]);
    expect(workspace.ownerUserId).toBe(created.userId);
    expect(user.emailVerified).toBe(false);
    expect(credential.password).toBeTruthy();
    expect(credential.password).not.toBe(input.password);
    await expect(assignWorkspaceOwner({ ...input, workspaceId: otherWorkspaceId }))
      .rejects.toThrow("The workspace already has a different owner");
    expect((await prisma.workspace.findUniqueOrThrow({ where: { id: otherWorkspaceId } })).ownerUserId).toBe(otherUserId);
  });

  it("rejects inactive accounts and accepts an unverified bootstrap account", async () => {
    const account = await prisma.user.findUniqueOrThrow({ where: { id: ownerUserId } });
    expect(account.emailVerified).toBe(false);
    expect((await signIn(ownerEmail, originalPassword, "198.51.100.13")).ok).toBe(true);

    await prisma.user.update({ where: { id: ownerUserId }, data: { accountStatus: "DISABLED" } });
    const disabled = await signIn(ownerEmail, originalPassword, "198.51.100.14");
    expect(disabled.ok).toBe(false);
    await prisma.user.update({ where: { id: ownerUserId }, data: { accountStatus: "ACTIVE" } });
  });

  it("expires sessions, signs out, and changes passwords with session revocation", async () => {
    const expiredResponse = await signIn(otherEmail, originalPassword, "198.51.100.15");
    const expiredCookie = cookieHeader(expiredResponse);
    await prisma.session.updateMany({
      where: { userId: otherUserId },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    expect((await checkWorkspaceAccess(new Headers({ Cookie: expiredCookie }), otherWorkspaceId)).kind)
      .toBe("unauthenticated");

    const response = await signIn(ownerEmail, originalPassword, "198.51.100.16");
    const cookie = cookieHeader(response);
    const changed = await requestAuth(auth, "change-password", {
      currentPassword: originalPassword,
      newPassword: updatedPassword,
      revokeOtherSessions: true,
    }, { cookie });
    expect(changed.ok).toBe(true);
    const activeCookie = cookieHeader(changed) || cookie;
    expect((await checkWorkspaceAccess(new Headers({ Cookie: activeCookie }), ownerWorkspaceId)).kind)
      .toBe("authorized");

    const oldPasswordLogin = await signIn(ownerEmail, originalPassword, "198.51.100.17");
    const newPasswordLogin = await signIn(ownerEmail, updatedPassword, "198.51.100.18");
    expect(oldPasswordLogin.ok).toBe(false);
    expect(newPasswordLogin.ok).toBe(true);

    const signOut = await requestAuth(auth, "sign-out", {}, { cookie });
    expect(signOut.ok).toBe(true);
    expect((await checkWorkspaceAccess(new Headers({ Cookie: cookie }), ownerWorkspaceId)).kind)
      .toBe("unauthenticated");
  });

  it("rate limits repeated login failures in PostgreSQL", async () => {
    const responses = [];
    for (let attempt = 0; attempt < 6; attempt++) {
      responses.push(await signIn(`rate-limit-${unique}@example.invalid`, "wrong-password", rateLimitTestIp));
    }
    expect(responses.slice(0, 5).every((response) => response.status !== 429)).toBe(true);
    expect(responses[5].status).toBe(429);
  });
});
