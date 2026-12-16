/**
 * What a client is told when a ticket changes hands. Pure, so the wording is
 * tested without a database. src/lib/portal/updates.ts sends it.
 *
 * Plain language and no internals: not that an agent "escalated" or "failed",
 * only that a person now has it. A failed or timed-out run is the same to the
 * client as any other handover: someone is on it.
 */

/** Run outcomes after which a person takes over. */
const HANDED_TO_A_PERSON = ["TRIAGED", "ESCALATED", "FAILED", "TIMED_OUT"] as const;

export const HANDOVER_TEXT =
  "A member of our team is now looking at this personally. We will update you here and by email as soon as there is news.";

/** The client message for an agent outcome that hands the ticket to a person, or null for any other outcome. */
export function handoverTextFor(runStatus: string): string | null {
  return (HANDED_TO_A_PERSON as readonly string[]).includes(runStatus) ? HANDOVER_TEXT : null;
}
