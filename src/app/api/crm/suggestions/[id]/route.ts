import { NextResponse } from "next/server";
import { z } from "zod";
import { requireMember } from "@/lib/auth";
import { formatZodError } from "@/lib/validation";
import { decideSuggestion } from "@/lib/crm/suggestions";
import { conflict, crmErrorResponse } from "@/lib/crm/http";

const schema = z.object({ decision: z.enum(["approve", "dismiss"]) });

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireMember();
  if (!guard.ok) return guard.response;
  const { id } = await params;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json(formatZodError(parsed.error), { status: 400 });
  try {
    const result = await decideSuggestion(id, parsed.data.decision === "approve", guard.user.id);
    return result ? NextResponse.json(result) : conflict("Someone already decided on this one");
  } catch (error) {
    return crmErrorResponse(error, "That record already exists");
  }
}
