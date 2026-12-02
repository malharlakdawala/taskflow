"use client";

import { useEffect } from "react";
import posthog from "posthog-js";
import { TriangleAlert } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

/**
 * The app's own "this page couldn't load" screen, shared by every error.tsx
 * and global-error.tsx so a failure looks like TaskFlow, not like Next.js.
 *
 * An error an error boundary catches never reaches window.onerror, so PostHog's
 * exception autocapture can't see it — it is sent from here instead. Errors
 * thrown on the server arrive with only a generic message and a digest (the
 * real error is already reported server-side); the digest is what joins the two.
 */
export function RouteError({
  error,
  retry,
  boundary,
}: {
  error: unknown;
  retry: () => void;
  /** Which error file caught it, so Error Tracking can tell them apart. */
  boundary: "dashboard" | "root" | "global";
}) {
  const digest = error instanceof Error && "digest" in error ? String(error.digest) : undefined;

  useEffect(() => {
    // global-error can render before the provider module ever loaded, and
    // there is no PostHog at all without a key.
    if (!posthog.__loaded) return;
    posthog.captureException(error, { error_boundary: boundary, digest });
  }, [error, boundary, digest]);

  return (
    <Card className="w-full max-w-md">
      <CardHeader className="text-center">
        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-muted">
          <TriangleAlert className="h-6 w-6 text-destructive" />
        </div>
        <CardTitle className="text-2xl font-bold">Something went wrong</CardTitle>
        <CardDescription>
          This page couldn&apos;t load. It&apos;s usually temporary — try again, and if it
          keeps happening, reload the page.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-2">
        <Button className="w-full" onClick={() => retry()}>
          Try again
        </Button>
        <Button variant="ghost" className="w-full" onClick={() => window.location.reload()}>
          Reload page
        </Button>
        {digest && (
          <p className="pt-1 text-center text-xs text-muted-foreground">
            Error reference: <span className="font-mono">{digest}</span>
          </p>
        )}
      </CardContent>
    </Card>
  );
}
