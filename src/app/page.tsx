import { redirect } from "next/navigation";
import { connection } from "next/server";
import { listWorkspacePages } from "@/features/pages/page-repository";
import { getWorkspaceAccess, withWorkspaceAccessContext } from "@/server/workspace-access";

export default async function HomePage() {
  const access = await getWorkspaceAccess();
  if (!access) redirect("/login");
  return withWorkspaceAccessContext(access, async () => {
    await connection();
    const pages = await listWorkspacePages();
    redirect(pages[0] ? `/${pages[0].id}` : "/settings");
  });
}