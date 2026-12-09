import { appUrl } from "@/lib/email/client";

export const FORM_SELECT = {
  id: true,
  title: true,
  key: true,
  projects: { select: { id: true, name: true, intakeLabel: true }, orderBy: { name: "asc" } },
} as const;

type FormRow = {
  id: string;
  title: string;
  key: string;
  projects: { id: string; name: string; intakeLabel: string | null }[];
};

/** The form as the admin screen sees it, with its shareable URLs. */
export function serializeForm(form: FormRow) {
  const base = appUrl();
  return {
    id: form.id,
    title: form.title,
    formUrl: `${base}/report/${form.key}`,
    webhookUrl: `${base}/api/intake/${form.key}`,
    areas: form.projects.map((p) => ({ projectId: p.id, name: p.name, label: p.intakeLabel ?? "" })),
  };
}
