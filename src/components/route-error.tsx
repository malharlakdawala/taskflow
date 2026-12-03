"use client";

import { useEffect } from "react";
import Link from "next/link";
import posthog from "posthog-js";
import { AlertTriangle, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * Shared body for the route error boundaries (app/error.tsx and
 * app/(dashboard)/error.tsx). An error caught by a boundary is no longer
 * "uncaught", so PostHog's exception autocapture would never see it — it's
 * reported here explicitly, or adding boundaries would hide crashes.
 */
export function RouteError({ error, retry, homeHref }: { error: unknown; retry: () => void; homeHref: string }) {
  useEffect(() => {
    posthog.captureException(error instanceof Error ? error : new Error(String(error)), {
      source: "route-error-boundary",
    });
  }, [error]);

  // Server Component errors carry a digest that matches the server-side logs.
  const digest = error instanceof Error && "digest" in error ? String(error.digest) : null;

  return (
    <div className="flex min-h-[60vh] items-center justify-center p-6">
      <div className="w-full max-w-md rounded-xl border bg-card p-6 text-center shadow-sm">
        <div className="mx-auto mb-4 flex h-11 w-11 items-center justify-center rounded-full bg-destructive/10 text-destructive">
          <AlertTriangle className="h-5 w-5" />
        </div>
        <h2 className="text-lg font-semibold">Something went wrong</h2>
        <p className="mt-1.5 text-sm text-muted-foreground">
          This page hit an unexpected error. Trying again usually fixes it; if it
          keeps happening, it has been reported.
        </p>
        {digest && <p className="mt-2 font-mono text-xs text-muted-foreground">Reference: {digest}</p>}
        <div className="mt-5 flex justify-center gap-2">
          <Button onClick={() => retry()} className="gap-1.5">
            <RotateCcw className="h-4 w-4" />
            Try again
          </Button>
          <Button variant="outline" render={<Link href={homeHref} />}>
            Go to dashboard
          </Button>
        </div>
      </div>
    </div>
  );
}
