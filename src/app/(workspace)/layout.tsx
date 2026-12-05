import type { ReactNode } from "react";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { WorkspaceLayout } from "@/components/workspace-layout";
import { listWorkspacePages } from "@/features/pages/page-repository";
import { getWorkspaceAccess, withWorkspaceAccessContext } from "@/server/workspace-access";
import { listUserWorkspaces } from "@/features/workspaces/workspace-service";

export default async function WorkspaceRouteLayout({ children }: { children: ReactNode }) {
  const access = await getWorkspaceAccess();
  if (!access) redirect("/login");
  const workspaces = await listUserWorkspaces(access.user.id);
  return withWorkspaceAccessContext(access, async () => {
    await connection();
    const pages = await listWorkspacePages();
    return (
      <WorkspaceLayout
        activeWorkspaceId={access.workspaceId}
        pages={pages}
        workspaces={workspaces}
        workspaceRole={access.role}
      >
        {children}
      </WorkspaceLayout>
    );
  });
}