import type { WorkspaceRole } from "@/server/workspace-context";

export type PagePermission = "READ" | "EDIT";

export function capPagePermissionForRole(permission: PagePermission | null, role: WorkspaceRole): PagePermission | null {
  return role === "VIEWER" && permission === "EDIT" ? "READ" : permission;
}