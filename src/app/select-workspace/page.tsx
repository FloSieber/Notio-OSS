import { redirect } from "next/navigation";
import { WorkspaceSelection } from "@/components/workspace-selection";
import { listUserWorkspaces } from "@/features/workspaces/workspace-service";
import { getAuthenticatedUser } from "@/server/workspace-access";

export default async function SelectWorkspacePage() {
  const user = await getAuthenticatedUser();
  if (!user) redirect("/login?returnTo=%2Fselect-workspace");
  const workspaces = await listUserWorkspaces(user.id);
  return <WorkspaceSelection workspaces={workspaces} />;
}