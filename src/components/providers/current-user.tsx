"use client";

import { createContext, useContext } from "react";
import type { UserRole } from "@/lib/types";

/**
 * Who's signed in, for client components that need to tell "mine" from
 * "someone else's" (e.g. which comments show an Edit action). Provided by the
 * (dashboard) layout, which already loads the user on the server.
 *
 * For display only — every permission is still enforced by the API.
 */
export interface CurrentUser {
  id: string;
  role: UserRole;
}

const CurrentUserContext = createContext<CurrentUser | null>(null);

export function CurrentUserProvider({ user, children }: { user: CurrentUser; children: React.ReactNode }) {
  return <CurrentUserContext.Provider value={user}>{children}</CurrentUserContext.Provider>;
}

export function useCurrentUser(): CurrentUser | null {
  return useContext(CurrentUserContext);
}
