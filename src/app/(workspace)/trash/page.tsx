import { redirect } from "next/navigation";
import { TrashPage } from "@/components/trash-page";
import { listTrashedWorkspacePages } from "@/features/pages/page-repository";
import { getWorkspaceAccess, withWorkspaceAccessContext } from "@/server/workspace-access";

export default async function TrashRoute() {
  const access = await getWorkspaceAccess();
  if (!access) redirect("/login");
  return withWorkspaceAccessContext(access, async () => {
    const pages = await listTrashedWorkspacePages();
    return <TrashPage pages={pages} />;
  });
}