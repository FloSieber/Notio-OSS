import "server-only";
import { cookies } from "next/headers";
import { activeWorkspaceCookieName } from "@/server/workspace-access";

export async function setActiveWorkspaceCookie(workspaceId: string) {
  const cookieStore = await cookies();
  cookieStore.set(activeWorkspaceCookieName, workspaceId, {
    httpOnly: true,
    secure: process.env.BETTER_AUTH_URL?.startsWith("https://") ?? process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
  });
}