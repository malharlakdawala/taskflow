"use client";

import { RouteError } from "@/components/route-error";

/** Catches errors in pages outside the dashboard (sign-in, invitations, …). */
export default function AppError({ error, retry }: { error: unknown; retry: () => void }) {
  return <RouteError error={error} retry={retry} homeHref="/" />;
}
