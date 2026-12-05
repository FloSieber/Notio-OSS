import { redirect } from "next/navigation";
import { LoginForm } from "@/components/login-form";
import { getWorkspaceAccess } from "@/server/workspace-access";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ returnTo?: string }>;
}) {
  if (await getWorkspaceAccess()) redirect("/");
  const { returnTo } = await searchParams;
  return <LoginForm returnTo={returnTo ?? "/"} />;
}