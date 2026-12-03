"use client";

import { useEffect } from "react";
import posthog from "posthog-js";

/**
 * Last resort, for an error in the root layout itself. It replaces the whole
 * document, so it brings its own <html>/<body> and plain inline styles —
 * the app's stylesheet and theme don't reach it.
 */
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    posthog.captureException(error instanceof Error ? error : new Error(String(error)), {
      source: "global-error-boundary",
    });
  }, [error]);

  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          minHeight: "100vh",
          display: "grid",
          placeItems: "center",
          fontFamily: "system-ui, -apple-system, Segoe UI, sans-serif",
          colorScheme: "light dark",
        }}
      >
        <title>Something went wrong — TaskFlow</title>
        <div style={{ maxWidth: 420, padding: 24, textAlign: "center" }}>
          <h1 style={{ fontSize: 20, margin: "0 0 8px" }}>Something went wrong</h1>
          <p style={{ margin: "0 0 20px", opacity: 0.7, fontSize: 14 }}>
            TaskFlow hit an unexpected error. It has been reported.
          </p>
          <button
            onClick={() => retry()}
            style={{ padding: "8px 16px", borderRadius: 8, border: "1px solid currentColor", background: "transparent", color: "inherit", cursor: "pointer", fontSize: 14 }}
          >
            Try again
          </button>
        </div>
      </body>
    </html>
  );
}
