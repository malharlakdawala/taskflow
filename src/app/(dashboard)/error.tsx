"use client";

import { RouteError } from "@/components/route-error";

/**
 * A failing dashboard page. Sits inside the (dashboard) layout, so the sidebar
 * stays and the user can still move to another view.
 */
export default function DashboardError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <div className="flex h-full items-center justify-center p-4">
      <RouteError error={error} retry={retry} boundary="dashboard" />
    </div>
  );
}
