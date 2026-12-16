import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { atomicBatch } from "@/lib/d1-batch";
import { getAppUser, unauthorized } from "@/lib/auth";
import { acceptInvitationSchema, formatZodError } from "@/lib/validation";
import {
  hashInvitationToken,
  isExpired,
  normalizeEmail,
} from "@/lib/invitations";

/**
 * Claims an invitation for the signed-in account.
 *
 * The only write in this app performed by someone who is not yet a member, and
 * the only one that grants access, so it is worth being explicit about what has
 * to be true:
 *
 *   1. There is a session. The token alone grants nothing — it says which
 *      offer is being claimed, not who is claiming it.
 *   2. The session's email is the invited address. Otherwise a forwarded link
 *      would let whoever received it in under their own account.
 *   3. The invitation is unclaimed and unexpired.
 *
 * A POST rather than something the invite page does while rendering: a GET that
 * grants access would fire on a link prefetch, and be replayed by anything that
 * follows links.
 */
export async function POST(request: Request) {
  const user = await getAppUser();
  if (!user) return unauthorized();

  const parsed = acceptInvitationSchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json(formatZodError(parsed.error), { status: 400 });
  }

  const invitation = await prisma.invitation.findUnique({
    where: { tokenHash: hashInvitationToken(parsed.data.token) },
    select: {
      id: true,
      email: true,
      role: true,
      projectId: true,
      expiresAt: true,
      acceptedAt: true,
      invitedById: true,
    },
  });

  if (!invitation) {
    return NextResponse.json(
      { error: "This invitation link is not valid." },
      { status: 404 }
    );
  }

  if (invitation.acceptedAt) {
    return NextResponse.json(
      { error: "This invitation has already been used." },
      { status: 410 }
    );
  }

  if (isExpired(invitation)) {
    return NextResponse.json(
      { error: "This invitation has expired. Ask for a new one." },
      { status: 410 }
    );
  }

  if (normalizeEmail(invitation.email) !== normalizeEmail(user.email)) {
    return NextResponse.json(
      {
        error:
          `This invitation was sent to ${invitation.email}, but you are signed ` +
          `in as ${user.email}. Sign out and use the invited address.`,
      },
      { status: 403 }
    );
  }

  // Being invited as a member should never cost an existing admin their role.
  const role =
    user.role === "ADMIN" || invitation.role === "ADMIN"
      ? "ADMIN"
      : invitation.role === "CLIENT"
        ? "CLIENT"
        : "MEMBER";

  // Activating the member and using up the invitation happen together or not
  // at all (see src/lib/d1-batch.ts for why this isn't prisma.$transaction).
  const now = new Date();
  await atomicBatch([
    {
      // approvedById: who vouched for them, same column the approval queue writes.
      sql: `UPDATE "User" SET "status" = 'ACTIVE', "role" = ?, "approvedAt" = ?, "approvedById" = ?, "updatedAt" = ? WHERE "id" = ?`,
      params: [role, now, invitation.invitedById, now, user.id],
    },
    // A client gets read access to the one project they were invited to. Their
    // tickets are filtered by who raised them, so VIEWER is all the roster needs.
    ...(role === "CLIENT" && invitation.projectId
      ? [
          {
            sql: `INSERT OR IGNORE INTO "ProjectMember" ("id", "projectId", "userId", "role", "createdAt") VALUES (?, ?, ?, 'VIEWER', ?)`,
            params: [crypto.randomUUID(), invitation.projectId, user.id, now],
          },
        ]
      : []),
    {
      sql: `UPDATE "Invitation" SET "acceptedAt" = ?, "updatedAt" = ? WHERE "id" = ?`,
      params: [now, now, invitation.id],
    },
  ]);

  // Deliberately no notification. The "your account was approved" mail exists
  // to reach someone who is not looking at the app; this person just clicked a
  // button in it, and the next thing they see is the board.
  return NextResponse.json({ ok: true, role });
}
