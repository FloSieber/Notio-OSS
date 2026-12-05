import { redirect } from "next/navigation";
import { MembersSettings } from "@/components/members-settings";
import { getWorkspaceAccess, withWorkspaceAccessContext } from "@/server/workspace-access";

export default async function MembersPage() {
  const access = await getWorkspaceAccess();
  if (!access) redirect("/select-workspace");
  return withWorkspaceAccessContext(access, () => (
    <MembersSettings currentUserId={access.user.id} role={access.role} />
  ));
}