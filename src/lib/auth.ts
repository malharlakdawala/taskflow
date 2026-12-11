import "server-only";

import { NextResponse } from "next/server";
import type { User as SupabaseUser } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { prisma } from "@/lib/prisma";
import type { UserKind, UserRole, UserStatus } from "@/generated/prisma/enums";

export const unauthorized = () =>
  NextResponse.json({ error: "Unauthorized" }, { status: 401 });

export const forbidden = (message = "Forbidden") =>
  NextResponse.json({ error: message }, { status: 403 });

export const pendingApproval = () =>
  NextResponse.json(
    { error: "Your account is awaiting approval from an administrator." },
    { status: 403 }
  );

/**
 * The signed-in user's id, verified cryptographically.
 *
 * getUser() asks the Supabase Auth server to validate the token, which is a
 * network round-trip costing 150-500ms to the Tokyo region on every single
 * request. This project signs tokens with ES256 and publishes a JWKS, so
 * getClaims() verifies the signature locally against a cached key instead —
 * same security guarantee, no network call.
 */
export async function getSessionUserId(): Promise<string | null> {
  return (await getSessionClaims())?.sub ?? null;
}

type SessionClaims = {
  sub: string;
  email?: string;
  user_metadata?: { name?: string; full_name?: string; avatar_url?: string };
};

async function getSessionClaims(): Promise<SessionClaims | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getClaims();
  if (error || !data?.claims?.sub) return null;
  return data.claims as SessionClaims;
}

/** Full user object from the Auth server. Only needed where profile metadata matters. */
export async function getSessionUser(): Promise<SupabaseUser | null> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return user;
}

export type AppUser = {
  id: string;
  email: string;
  name: string | null;
  avatarUrl: string | null;
  role: UserRole;
  /** AGENT accounts act only through MCP; see requireMember. */
  kind: UserKind;
  status: UserStatus;
  emailOnAssigned: boolean;
  emailOnComment: boolean;
  emailOnDueSoon: boolean;
};

const APP_USER_SELECT = {
  id: true,
  email: true,
  name: true,
  avatarUrl: true,
  role: true,
  kind: true,
  status: true,
  emailOnAssigned: true,
  emailOnComment: true,
  emailOnDueSoon: true,
} as const;

/**
 * Loads the application user for the current session, creating it on first
 * sign-in.
 *
 * Supabase Auth and the D1 database are separate, so the old
 * on_auth_user_created trigger can't create this row any more. The rules it
 * applied live here instead: the very first user is an active admin, everyone
 * after starts PENDING; an email or name changed in Supabase is copied over.
 */
export async function getAppUser(): Promise<AppUser | null> {
  const claims = await getSessionClaims();
  if (!claims) return null;

  const existing = await prisma.user.findUnique({ where: { id: claims.sub }, select: APP_USER_SELECT });
  const email = claims.email?.toLowerCase();
  const name = (claims.user_metadata?.name ?? claims.user_metadata?.full_name ?? "").trim() || null;
  const avatarUrl = claims.user_metadata?.avatar_url ?? null;

  if (existing) {
    if (!email || email === existing.email) return existing;
    return prisma.user.update({
      where: { id: claims.sub },
      data: { email, name: name ?? existing.name, avatarUrl: avatarUrl ?? existing.avatarUrl },
      select: APP_USER_SELECT,
    });
  }

  if (!email) return null;
  const isFirst = (await prisma.user.count()) === 0;
  return prisma.user.upsert({
    where: { id: claims.sub },
    update: {},
    create: {
      id: claims.sub,
      email,
      name,
      avatarUrl,
      role: isFirst ? "ADMIN" : "MEMBER",
      status: isFirst ? "ACTIVE" : "PENDING",
      approvedAt: isFirst ? new Date() : null,
    },
    select: APP_USER_SELECT,
  });
}

type Guard =
  | { ok: true; user: AppUser }
  | { ok: false; response: NextResponse };

/** Requires an approved member. Use at the top of every data route. */
export async function requireMember(): Promise<Guard> {
  const user = await getAppUser();
  if (!user) return { ok: false, response: unauthorized() };
  if (user.status !== "ACTIVE") return { ok: false, response: pendingApproval() };
  // An agent works through its MCP token and nothing else. It is created with
  // a password nobody knows and a banned login, so this should never fire —
  // it is the second lock, and the one that keeps the vault routes (gated on
  // project EDITOR, which agents are) out of reach whatever happens upstream.
  if (user.kind === "AGENT") {
    return { ok: false, response: forbidden("Agent accounts use the MCP endpoint only") };
  }
  // A client sees their own tickets through /api/portal and nothing else.
  // Closing them out here, in the guard every data route already calls, means a
  // route added tomorrow is closed to clients unless someone opts it in.
  if (user.role === "CLIENT") {
    return { ok: false, response: forbidden("Client accounts use the client portal only") };
  }
  return { ok: true, user };
}

/** Requires an approved admin. */
export async function requireAdmin(): Promise<Guard> {
  const guard = await requireMember();
  if (!guard.ok) return guard;
  if (guard.user.role !== "ADMIN") {
    return { ok: false, response: forbidden("Admin access required") };
  }
  return guard;
}
