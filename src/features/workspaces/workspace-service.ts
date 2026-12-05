import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { Prisma } from "@/generated/prisma/client";
import { createAuth } from "@/server/auth-config";
import { prisma } from "@/server/database";
import { getWorkspaceContext } from "@/server/workspace-context";

const invitationLifetimeMs = 48 * 60 * 60 * 1000;
const invitationEmailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const allowedInviteRoles = ["ADMIN", "EDITOR", "VIEWER"] as const;
export type InviteRole = (typeof allowedInviteRoles)[number];

function normalizedEmail(value: unknown) {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  return email.length <= 320 && invitationEmailPattern.test(email) ? email : null;
}

function requireManager() {
  const context = getWorkspaceContext();
  if (context.role !== "OWNER" && context.role !== "ADMIN") throw new Error("Workspace administrator role required.");
  return context;
}

function requireOwner() {
  const context = getWorkspaceContext();
  if (context.role !== "OWNER") throw new Error("Workspace owner role required.");
  return context;
}

async function assertOwnedWorkspace(transaction: Prisma.TransactionClient, workspaceId: string) {
  const workspace = await transaction.workspace.findUnique({
    where: { id: workspaceId },
    select: { ownerUserId: true },
  });
  if (!workspace?.ownerUserId) throw new Error("Workspace has no owner and remains locked.");
  const owner = await transaction.workspaceMembership.findUnique({
    where: { workspaceId_userId: { workspaceId, userId: workspace.ownerUserId } },
    select: { role: true },
  });
  if (owner?.role !== "OWNER") throw new Error("Workspace owner membership is invalid.");
}

export async function listUserWorkspaces(userId: string) {
  const memberships = await prisma.workspaceMembership.findMany({
    where: { userId, workspace: { ownerUserId: { not: null } } },
    select: {
      role: true,
      workspace: { select: { id: true, name: true, ownerUserId: true } },
    },
    orderBy: [{ createdAt: "asc" }, { workspaceId: "asc" }],
  });
  const owned = await Promise.all(memberships.map(async (membership) => {
    const owner = membership.workspace.ownerUserId
      ? await prisma.workspaceMembership.findUnique({
        where: { workspaceId_userId: { workspaceId: membership.workspace.id, userId: membership.workspace.ownerUserId } },
        select: { role: true },
      })
      : null;
    return owner?.role === "OWNER" ? { ...membership.workspace, role: membership.role } : null;
  }));
  return owned.filter((workspace): workspace is NonNullable<typeof workspace> => workspace !== null);
}

export async function createWorkspaceForUser(userId: string, nameInput: unknown) {
  const name = typeof nameInput === "string" ? nameInput.trim() : "";
  if (!name || name.length > 80) return { kind: "invalid" as const };
  return prisma.$transaction(async (transaction) => {
    const workspace = await transaction.workspace.create({ data: { name, settings: {} } });
    await transaction.workspaceMembership.create({
      data: { workspaceId: workspace.id, userId, role: "OWNER" },
    });
    await transaction.workspace.update({ where: { id: workspace.id }, data: { ownerUserId: userId } });
    return { kind: "created" as const, id: workspace.id, name: workspace.name };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

export async function listCurrentWorkspaceMembers() {
  const context = requireManager();
  const members = await prisma.workspaceMembership.findMany({
    where: { workspaceId: context.workspaceId },
    select: {
      id: true,
      role: true,
      createdAt: true,
      user: { select: { id: true, name: true, email: true, emailVerified: true, accountStatus: true } },
    },
    orderBy: [{ role: "asc" }, { createdAt: "asc" }, { id: "asc" }],
  });
  const invitations = await prisma.workspaceInvitation.findMany({
    where: { workspaceId: context.workspaceId, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
    select: { id: true, email: true, role: true, expiresAt: true, createdAt: true },
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
  });
  return { members, invitations };
}

function newInvitationToken() {
  const token = randomBytes(32).toString("base64url");
  const tokenHash = createHash("sha256").update(token).digest("hex");
  return { token, tokenHash };
}

export async function createWorkspaceInvitation(emailInput: unknown, roleInput: unknown, origin: string) {
  const context = requireManager();
  const email = normalizedEmail(emailInput);
  if (!email || typeof roleInput !== "string" || !allowedInviteRoles.includes(roleInput as InviteRole)) return { kind: "invalid" as const };
  const role = roleInput as InviteRole;
  const token = newInvitationToken();
  try {
    const invitation = await prisma.$transaction(async (transaction) => {
      await assertOwnedWorkspace(transaction, context.workspaceId);
      const existingUser = await transaction.user.findFirst({ where: { email }, select: { id: true } });
      if (existingUser && await transaction.workspaceMembership.findUnique({
        where: { workspaceId_userId: { workspaceId: context.workspaceId, userId: existingUser.id } },
        select: { id: true },
      })) return null;
      await transaction.workspaceInvitation.updateMany({
        where: { workspaceId: context.workspaceId, email, acceptedAt: null, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      return transaction.workspaceInvitation.create({
        data: {
          workspaceId: context.workspaceId,
          email,
          role,
          tokenHash: token.tokenHash,
          expiresAt: new Date(Date.now() + invitationLifetimeMs),
          invitedByUserId: context.userId,
        },
        select: { id: true, email: true, role: true, expiresAt: true },
      });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    if (!invitation) return { kind: "already-member" as const };
    return {
      kind: "created" as const,
      invitation,
      inviteUrl: `${origin.replace(/\/$/, "")}/invite#${token.token}`,
    };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") return { kind: "conflict" as const };
    throw error;
  }
}

export async function revokeWorkspaceInvitation(invitationId: string) {
  const context = requireManager();
  if (!/^[0-9a-f-]{36}$/i.test(invitationId)) return { kind: "not-found" as const };
  const changed = await prisma.workspaceInvitation.updateMany({
    where: { id: invitationId, workspaceId: context.workspaceId, acceptedAt: null, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  return changed.count === 1 ? { kind: "revoked" as const } : { kind: "not-found" as const };
}

export async function resendWorkspaceInvitation(invitationId: string, origin: string) {
  const context = requireManager();
  const token = newInvitationToken();
  const result = await prisma.$transaction(async (transaction) => {
    const previous = await transaction.workspaceInvitation.findFirst({
      where: { id: invitationId, workspaceId: context.workspaceId, acceptedAt: null, revokedAt: null },
      select: { email: true, role: true },
    });
    if (!previous) return null;
    await transaction.workspaceInvitation.updateMany({
      where: { id: invitationId, workspaceId: context.workspaceId, acceptedAt: null, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return transaction.workspaceInvitation.create({
      data: {
        workspaceId: context.workspaceId,
        email: previous.email,
        role: previous.role,
        tokenHash: token.tokenHash,
        expiresAt: new Date(Date.now() + invitationLifetimeMs),
        invitedByUserId: context.userId,
      },
      select: { id: true, email: true, role: true, expiresAt: true },
    });
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  return result
    ? { kind: "resent" as const, invitation: result, inviteUrl: `${origin.replace(/\/$/, "")}/invite#${token.token}` }
    : { kind: "not-found" as const };
}

export async function updateWorkspaceMemberRole(membershipId: string, roleInput: unknown) {
  const context = requireManager();
  if (!/^[0-9a-f-]{36}$/i.test(membershipId) || typeof roleInput !== "string" || !allowedInviteRoles.includes(roleInput as InviteRole)) {
    return { kind: "invalid" as const };
  }
  const role = roleInput as InviteRole;
  const updated = await prisma.workspaceMembership.updateMany({
    where: {
      id: membershipId,
      workspaceId: context.workspaceId,
      role: context.role === "ADMIN" ? { in: ["EDITOR", "VIEWER"] } : { not: "OWNER" },
    },
    data: { role },
  });
  if (updated.count === 1) return { kind: "updated" as const };

  const membership = await prisma.workspaceMembership.findFirst({
    where: { id: membershipId, workspaceId: context.workspaceId },
    select: { role: true },
  });
  if (!membership || membership.role === "OWNER") return { kind: "not-found" as const };
  return { kind: "forbidden" as const };
}

export async function removeWorkspaceMember(membershipId: string) {
  const context = requireManager();
  if (!/^[0-9a-f-]{36}$/i.test(membershipId)) return { kind: "not-found" as const };
  const removed = await prisma.workspaceMembership.deleteMany({
    where: {
      id: membershipId,
      workspaceId: context.workspaceId,
      role: context.role === "ADMIN" ? { in: ["EDITOR", "VIEWER"] } : { not: "OWNER" },
    },
  });
  if (removed.count === 1) return { kind: "removed" as const };

  const membership = await prisma.workspaceMembership.findFirst({
    where: { id: membershipId, workspaceId: context.workspaceId },
    select: { role: true },
  });
  if (!membership || membership.role === "OWNER") return { kind: "not-found" as const };
  return { kind: "forbidden" as const };
}

export async function leaveWorkspace() {
  const context = getWorkspaceContext();
  if (context.role === "OWNER") return { kind: "transfer-required" as const };
  const removed = await prisma.workspaceMembership.deleteMany({
    where: { workspaceId: context.workspaceId, userId: context.userId },
  });
  return removed.count === 1 ? { kind: "left" as const } : { kind: "not-found" as const };
}

export async function transferWorkspaceOwnership(targetMembershipId: string) {
  const context = requireOwner();
  if (!/^[0-9a-f-]{36}$/i.test(targetMembershipId)) return { kind: "not-found" as const };
  try {
    const transferred = await prisma.$transaction(async (transaction) => {
      await assertOwnedWorkspace(transaction, context.workspaceId);
      const workspace = await transaction.workspace.findUnique({
        where: { id: context.workspaceId },
        select: { ownerUserId: true },
      });
      if (workspace?.ownerUserId !== context.userId) return false;
      const target = await transaction.workspaceMembership.findFirst({
        where: { id: targetMembershipId, workspaceId: context.workspaceId, role: { not: "OWNER" } },
        select: { userId: true },
      });
      if (!target) return false;
      await transaction.workspaceMembership.updateMany({
        where: { workspaceId: context.workspaceId, userId: context.userId, role: "OWNER" },
        data: { role: "ADMIN" },
      });
      await transaction.workspaceMembership.updateMany({
        where: { workspaceId: context.workspaceId, userId: target.userId, role: { not: "OWNER" } },
        data: { role: "OWNER" },
      });
      await transaction.workspace.update({ where: { id: context.workspaceId }, data: { ownerUserId: target.userId } });
      return true;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return transferred ? { kind: "transferred" as const } : { kind: "not-found" as const };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") return { kind: "conflict" as const };
    throw error;
  }
}

export async function acceptWorkspaceInvitation(input: {
  token: unknown;
  name?: unknown;
  password?: unknown;
  signedInUserId?: string;
}) {
  if (typeof input.token !== "string" || !/^[A-Za-z0-9_-]{40,60}$/.test(input.token)) return { kind: "invalid" as const };
  const tokenHash = createHash("sha256").update(input.token).digest("hex");
  const now = new Date();
  try {
    return await prisma.$transaction(async (transaction) => {
      const invitation = await transaction.workspaceInvitation.findFirst({
        where: { tokenHash, acceptedAt: null, revokedAt: null, expiresAt: { gt: now } },
      });
      if (!invitation) return { kind: "invalid" as const };
      await assertOwnedWorkspace(transaction, invitation.workspaceId);
      const existingUser = await transaction.user.findFirst({ where: { email: invitation.email }, select: { id: true } });
      let userId: string;
      if (existingUser) {
        if (input.signedInUserId !== existingUser.id) return { kind: "sign-in-required" as const };
        userId = existingUser.id;
      } else {
        if (input.signedInUserId || typeof input.name !== "string" || !input.name.trim() || input.name.length > 80 ||
          typeof input.password !== "string" || input.password.length < 10 || input.password.length > 128) {
          return { kind: "invalid-account-details" as const };
        }
        const invitationAuth = createAuth({ allowSignUp: true, databaseClient: transaction, adapterTransaction: false });
        const created = await invitationAuth.api.signUpEmail({
          body: { email: invitation.email, name: input.name.trim(), password: input.password },
        });
        userId = created.user.id;
      }

      const accepted = await transaction.workspaceInvitation.updateMany({
        where: { id: invitation.id, tokenHash, acceptedAt: null, revokedAt: null, expiresAt: { gt: now } },
        data: { acceptedAt: now },
      });
      if (accepted.count !== 1) return { kind: "invalid" as const };
      await transaction.workspaceMembership.create({
        data: { workspaceId: invitation.workspaceId, userId, role: invitation.role },
      });
      return { kind: "accepted" as const, workspaceId: invitation.workspaceId, userId };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && (error.code === "P2034" || error.code === "P2002")) {
      return { kind: "invalid" as const };
    }
    throw error;
  }
}