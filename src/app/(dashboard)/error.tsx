"use client";

import { RouteError } from "@/components/route-error";

/** Catches errors in any dashboard page; the sidebar stays usable around it. */
export default function DashboardError({ error, retry }: { error: unknown; retry: () => void }) {
  return <RouteError error={error} retry={retry} homeHref="/" />;
}
