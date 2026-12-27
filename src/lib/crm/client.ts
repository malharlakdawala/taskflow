"use client";

import { useCallback, useEffect, useState } from "react";

/** JSON request to the CRM API. Throws with the server's own message. */
export async function crmRequest<T>(url: string, method = "GET", body?: unknown): Promise<T> {
  const response = await fetch(url, {
    method,
    ...(body === undefined
      ? {}
      : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const details = payload?.details as Record<string, string[]> | undefined;
    const first = details && Object.entries(details)[0];
    throw new Error(first ? `${first[0]}: ${first[1][0]}` : (payload?.error ?? "Something went wrong"));
  }
  return payload as T;
}

export const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : undefined;

/** Loads one CRM endpoint. `reload` refetches quietly, keeping what is on screen. */
export function useCrm<T>(url: string | null) {
  const [state, setState] = useState<{ url: string; data?: T; error?: string } | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (!url) return;
    let cancelled = false;
    crmRequest<T>(url)
      .then((data) => !cancelled && setState({ url, data }))
      .catch((error) => !cancelled && setState({ url, error: errorMessage(error) ?? "Could not load" }));
    return () => {
      cancelled = true;
    };
  }, [url, version]);

  const reload = useCallback(() => setVersion((v) => v + 1), []);
  const setData = useCallback(
    (update: (current: T) => T) =>
      setState((s) => (s?.data === undefined ? s : { ...s, data: update(s.data) })),
    []
  );
  const current = state?.url === url ? state : null;
  return { data: current?.data, error: current?.error, isLoading: Boolean(url) && !current, reload, setData };
}
