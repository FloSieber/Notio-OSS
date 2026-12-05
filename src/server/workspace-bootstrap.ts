import "server-only";
import { Prisma } from "@/generated/prisma/client";
import { createAuth } from "@/server/auth-config";
import { prisma } from "@/server/database";

export type BootstrapAdminInput = {
  workspaceId: string;
  email: string;
  name: string;
  password: string;
};

export async function assignWorkspaceOwner(input: BootstrapAdminInput) {
  return prisma.$transaction(async (transaction) => {
    const workspace = await transaction.workspace.findUnique({
      where: { id: input.workspaceId },
      select: { id: true, ownerUserId: true },
    });
    if (!workspace) throw new Error("The requested workspace does not exist; no data was changed.");

    if (workspace.ownerUserId) {
      const owner = await transaction.user.findUnique({
        where: { id: workspace.ownerUserId },
        select: { id: true, email: true },
      });
      if (owner?.email === input.email) return { kind: "already-assigned" as const, userId: owner.id };
      throw new Error("The workspace already has a different owner; ownership will not be overwritten.");
    }
    if (await transaction.user.findUnique({ where: { email: input.email }, select: { id: true } })) {
      throw new Error("The email already belongs to an account; no ownership was changed.");
    }

    const bootstrapAuth = createAuth({
      allowSignUp: true,
      databaseClient: transaction,
      adapterTransaction: false,
    });
    const created = await bootstrapAuth.api.signUpEmail({
      body: { email: input.email, name: input.name, password: input.password },
    });
    await transaction.workspaceMembership.create({
      data: { workspaceId: input.workspaceId, userId: created.user.id, role: "OWNER" },
    });
    const assignment = await transaction.workspace.updateMany({
      where: { id: input.workspaceId, ownerUserId: null },
      data: { ownerUserId: created.user.id },
    });
    if (assignment.count !== 1) throw new Error("Workspace ownership changed concurrently; the transaction was rolled back.");
    return { kind: "created" as const, userId: created.user.id };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 15000 });
}