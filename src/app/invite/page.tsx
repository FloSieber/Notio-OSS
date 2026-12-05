import type { Metadata } from "next";
import { InviteAcceptance } from "@/components/invite-acceptance";
import { getAuthenticatedUser } from "@/server/workspace-access";

export const metadata: Metadata = {
  title: "Workspace-Einladung | Notio",
  referrer: "no-referrer",
  robots: { index: false, follow: false },
};

export default async function InvitePage() {
  const user = await getAuthenticatedUser();
  return <InviteAcceptance signedInEmail={user?.email ?? null} />;
}