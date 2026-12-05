import { redirect } from "next/navigation";
import { AccountSettings } from "@/components/account-settings";
import { getWorkspaceAccess } from "@/server/workspace-access";

export default async function AccountPage() {
  const access = await getWorkspaceAccess();
  if (!access) redirect("/login");
  return <AccountSettings user={access.user} />;
}