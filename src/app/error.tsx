"use client";

import { RouteError } from "@/components/route-error";

/**
 * Catches what (dashboard)/error.tsx can't: a failure in a layout below the
 * root — mainly the (dashboard) layout's getAppUser() database call — plus the
 * auth, invite and pending pages.
 */
export default function RootError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-muted/50 p-4">
      <RouteError error={error} retry={retry} boundary="root" />
    </div>
  );
}
