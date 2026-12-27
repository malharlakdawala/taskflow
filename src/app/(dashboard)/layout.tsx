import { redirect } from "next/navigation";
import { Sidebar } from "@/components/sidebar";
import { PostHogIdentify } from "@/components/providers/posthog-identify";
import { CurrentUserProvider } from "@/components/providers/current-user";
import { getAppUser } from "@/lib/auth";

/**
 * Single gate for the whole authenticated app. Runs on the server, so an
 * unapproved account never receives any task markup at all — and the sidebar
 * gets the current user without the client having to fetch it.
 */
export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await getAppUser();

  if (!user) redirect("/login");
  if (user.status !== "ACTIVE") redirect("/pending");
  // Clients never see the team's workspace: not the board, not the shell around it.
  if (user.role === "CLIENT") redirect("/portal");

  return (
    <CurrentUserProvider user={{ id: user.id, role: user.role }}>
      <div className="flex h-screen">
        <PostHogIdentify user={user} />
        <Sidebar user={user} />
        <main className="flex-1 overflow-auto">{children}</main>
      </div>
    </CurrentUserProvider>
  );
}
