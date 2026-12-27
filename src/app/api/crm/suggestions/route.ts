import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireMember } from "@/lib/auth";
import { SUGGESTION_SELECT, serializeSuggestion } from "@/lib/crm/suggestions";

/** What is waiting for a decision, newest first. */
export async function GET() {
  const guard = await requireMember();
  if (!guard.ok) return guard.response;
  const rows = await prisma.suggestion.findMany({
    where: { status: "PENDING" },
    select: SUGGESTION_SELECT,
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  return NextResponse.json(rows.map(serializeSuggestion));
}
