import { redirect } from "next/navigation";
import { Button } from "@/components/ui/button";
import { getAppUser } from "@/lib/auth";
import { signOut } from "@/app/(auth)/actions";

export const metadata = { title: "Your requests" };

/**
 * The whole of what a client sees. No sidebar, no workspace, nothing from the
 * team's app: a header, and their own requests. Checked on the server, so a
 * non-client never receives this shell and a client never receives the other.
 */
export default async function PortalLayout({ children }: { children: React.ReactNode }) {
  const user = await getAppUser();
  if (!user) redirect("/login");
  if (user.status !== "ACTIVE") redirect("/pending");
  if (user.role !== "CLIENT") redirect("/board");

  return (
    <div className="min-h-screen bg-muted/30">
      <header className="border-b bg-background">
        <div className="mx-auto flex h-14 max-w-3xl items-center justify-between px-4">
          <a href="/portal" className="font-display text-lg font-bold tracking-tight">
            Your requests
          </a>
          <div className="flex items-center gap-3 text-sm text-muted-foreground">
            <span className="hidden sm:inline">{user.name ?? user.email}</span>
            <form action={signOut}>
              <Button type="submit" variant="ghost" size="sm">
                Sign out
              </Button>
            </form>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-4 py-8">{children}</main>
    </div>
  );
}
