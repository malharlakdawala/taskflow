import "server-only";

import { prisma } from "@/lib/prisma";

/**
 * What a public report key opens. A key belongs either to one project (the
 * webhook, or a single-area form) or to an IntakeForm that offers several
 * projects as "areas" to choose from. An unknown key, a switched-off one and an
 * archived project all come back null, so none of them can be told apart.
 */
export type ResolvedIntake =
  | { kind: "project"; title: string; areas: { id: string; label: string }[] }
  | { kind: "form"; title: string; areas: { id: string; label: string }[] };

export async function resolveIntakeKey(key: string): Promise<ResolvedIntake | null> {
  if (key.length < 16 || key.length > 100) return null;

  const project = await prisma.project.findUnique({
    where: { intakeKey: key },
    select: { id: true, name: true, archived: true },
  });
  if (project) {
    if (project.archived) return null;
    return { kind: "project", title: project.name, areas: [{ id: project.id, label: project.name }] };
  }

  const form = await prisma.intakeForm.findUnique({
    where: { key },
    select: {
      title: true,
      projects: {
        where: { archived: false },
        select: { id: true, name: true, intakeLabel: true },
        orderBy: { name: "asc" },
      },
    },
  });
  if (!form || form.projects.length === 0) return null;
  return {
    kind: "form",
    title: form.title,
    areas: form.projects.map((p) => ({ id: p.id, label: p.intakeLabel?.trim() || p.name })),
  };
}
