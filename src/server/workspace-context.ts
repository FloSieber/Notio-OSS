import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";

export type WorkspaceRole = "OWNER" | "ADMIN" | "EDITOR" | "VIEWER";

export type WorkspaceContext = {
  workspaceId: string;
  userId: string;
  role: WorkspaceRole;
};

const contextStorage = new AsyncLocalStorage<WorkspaceContext>();

export function withWorkspaceContext<Result>(context: WorkspaceContext, callback: () => Result): Result {
  return contextStorage.run(context, callback);
}

export function getWorkspaceContext(): WorkspaceContext {
  const context = contextStorage.getStore();
  if (!context) throw new Error("Workspace context is required for repository access.");
  return context;
}

export function getCurrentWorkspaceId(): string {
  return getWorkspaceContext().workspaceId;
}