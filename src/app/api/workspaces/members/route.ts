import { listCurrentWorkspaceMembers } from "@/features/workspaces/workspace-service";
import { withWorkspaceAccess } from "@/server/with-workspace-access";

export const GET = withWorkspaceAccess(async () => Response.json(await listCurrentWorkspaceMembers(), {
  headers: { "Cache-Control": "no-store" },
}), "manage");