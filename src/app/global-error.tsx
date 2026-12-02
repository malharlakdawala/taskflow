"use client";

import { RouteError } from "@/components/route-error";
import "./globals.css";

/**
 * Last resort: the root layout itself failed. This replaces it, so it brings
 * its own <html>/<body> and stylesheet, and has no theme provider — it renders
 * in the light theme.
 */
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="flex min-h-full items-center justify-center bg-muted/50 p-4">
        <title>Something went wrong - TaskFlow</title>
        <RouteError error={error} retry={retry} boundary="global" />
      </body>
    </html>
  );
}
