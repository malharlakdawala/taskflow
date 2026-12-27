import { z } from "zod";

const text = (max: number) => z.string().trim().min(1).max(max);
const date = z
  .string()
  .datetime({ offset: true })
  .or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Expected YYYY-MM-DD"));

/** The fields an agent keeps current on a deal. */
export const dealSignals = {
  value: z.number().finite().min(0).max(1e12).optional(),
  currency: z.string().regex(/^[A-Za-z]{3}$/).toUpperCase().optional(),
  score: z.number().int().min(0).max(100).optional(),
  nextStep: text(500).optional(),
  nextStepAt: date.optional(),
  lastContactAt: date.optional(),
};

export const leadSchema = z.object({
  company: z.object({ name: text(200), domain: text(253).optional() }).optional(),
  person: z
    .object({
      name: text(200),
      email: z.email().optional(),
      phone: text(50).optional(),
      title: text(200).optional(),
    })
    .optional(),
  deal: z.object({
    title: text(300),
    description: text(5000).optional(),
    stageId: z.uuid().optional(),
    leadSource: text(100).optional(),
    ...dealSignals,
  }),
});
export type Lead = z.infer<typeof leadSchema>;

export const dealChangeSchema = z.object({
  stageId: z.uuid().optional(),
  lostReason: text(1000).optional(),
  ...dealSignals,
});
export type DealChange = z.infer<typeof dealChangeSchema>;
