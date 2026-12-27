"use client";

import { useState } from "react";
import { AssigneePicker } from "@/components/tasks/assignee-picker";
import { useCurrentUser } from "@/components/providers/current-user";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Field, FormDialog, RecordPicker } from "@/components/crm/ui";
import { SimpleSelect } from "@/components/crm/simple-select";
import { crmRequest } from "@/lib/crm/client";
import { CURRENCIES, type Company, type CompanyRef, type Deal, type Person, type Pipeline } from "@/lib/crm/types";

/** Create/edit forms. Mount one when it opens; passing a record edits it. */

type Ref = { id: string; name: string };
const save = <T,>(kind: string, id: string | undefined, body: unknown) =>
  crmRequest<T>(id ? `/api/crm/${kind}/${id}` : `/api/crm/${kind}`, id ? "PATCH" : "POST", body);

export function CompanyDialog({ company, onClose, onSaved }: {
  company?: Company;
  onClose: () => void;
  onSaved: (company: Company) => void;
}) {
  const me = useCurrentUser();
  const [name, setName] = useState(company?.name ?? "");
  const [website, setWebsite] = useState(company?.website ?? company?.domain ?? "");
  const [description, setDescription] = useState(company?.description ?? "");
  const [ownerId, setOwnerId] = useState<string | null>(company ? (company.owner?.id ?? null) : (me?.id ?? null));
  return (
    <FormDialog
      title={company ? "Edit company" : "New company"}
      submitLabel={company ? "Save" : "Add company"}
      canSubmit={Boolean(name.trim())}
      onClose={onClose}
      onSubmit={async () =>
        onSaved(await save<Company>("companies", company?.id, {
          name, website: website || null, domain: website || null, description: description || null, ownerId,
        }))
      }
    >
      <Field label="Name" htmlFor="company-name">
        <Input id="company-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={200} autoFocus required />
      </Field>
      <Field label="Website" htmlFor="company-website">
        <Input id="company-website" value={website} onChange={(e) => setWebsite(e.target.value)} placeholder="acme.com" maxLength={300} />
      </Field>
      <Field label="Owner"><AssigneePicker value={ownerId} onChange={setOwnerId} placeholder="No owner" /></Field>
      <Field label="About" htmlFor="company-about">
        <Textarea id="company-about" value={description} onChange={(e) => setDescription(e.target.value)} rows={3} maxLength={5000} />
      </Field>
    </FormDialog>
  );
}

export function PersonDialog({ person, company, onClose, onSaved }: {
  person?: Person;
  company?: CompanyRef;
  onClose: () => void;
  onSaved: (person: Person) => void;
}) {
  const [form, setForm] = useState({
    name: person?.name ?? "", email: person?.email ?? "", phone: person?.phone ?? "",
    title: person?.title ?? "", linkedinUrl: person?.linkedinUrl ?? "",
  });
  const [companies, setCompanies] = useState<Ref[]>(person?.company ? [person.company] : company ? [company] : []);
  const text = (key: keyof typeof form, label: string, type = "text", required = false) => (
    <Field label={label} htmlFor={`person-${key}`}>
      <Input id={`person-${key}`} type={type} required={required} autoFocus={key === "name"} value={form[key]}
        maxLength={key === "phone" ? 60 : 200} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
    </Field>
  );
  return (
    <FormDialog
      title={person ? "Edit person" : "New person"}
      submitLabel={person ? "Save" : "Add person"}
      canSubmit={Boolean(form.name.trim())}
      onClose={onClose}
      onSubmit={async () =>
        onSaved(await save<Person>("people", person?.id, {
          ...form,
          // Left out on create when blank: the server then files them by their email's domain.
          ...(companies[0] ? { companyId: companies[0].id } : person ? { companyId: null } : {}),
        }))
      }
    >
      {text("name", "Name", "text", true)}
      {text("email", "Email", "email")}
      <Field label="Company"><RecordPicker kind="companies" value={companies} onChange={setCompanies} /></Field>
      <div className="grid grid-cols-2 gap-3">
        {text("title", "Job title")}
        {text("phone", "Phone")}
      </div>
      {text("linkedinUrl", "LinkedIn")}
    </FormDialog>
  );
}

export function DealDialog({ deal, company, person, pipeline, stageId, onClose, onSaved }: {
  deal?: Deal;
  company?: CompanyRef;
  person?: Ref;
  pipeline?: Pipeline;
  stageId?: string;
  onClose: () => void;
  onSaved: (deal: Deal) => void;
}) {
  const me = useCurrentUser();
  const [title, setTitle] = useState(deal?.title ?? "");
  const [value, setValue] = useState(deal?.value?.toString() ?? "");
  const [currency, setCurrency] = useState(deal?.currency ?? "USD");
  const [closeDate, setCloseDate] = useState(deal?.expectedCloseDate?.slice(0, 10) ?? "");
  const [nextStep, setNextStep] = useState(deal?.nextStep ?? "");
  const [nextStepAt, setNextStepAt] = useState(deal?.nextStepAt?.slice(0, 10) ?? "");
  const [leadSource, setLeadSource] = useState(deal?.leadSource ?? "");
  const [description, setDescription] = useState(deal?.description ?? "");
  const [companies, setCompanies] = useState<Ref[]>(deal?.company ? [deal.company] : company ? [company] : []);
  const [people, setPeople] = useState<Ref[]>(deal?.people ?? (person ? [person] : []));
  const [ownerId, setOwnerId] = useState<string | null>(deal ? (deal.owner?.id ?? null) : (me?.id ?? null));
  const currencies = [...new Set([currency, ...CURRENCIES])];
  return (
    <FormDialog
      title={deal ? "Edit deal" : "New deal"}
      submitLabel={deal ? "Save" : "Add deal"}
      canSubmit={Boolean(title.trim())}
      onClose={onClose}
      onSubmit={async () =>
        onSaved(await save<Deal>("deals", deal?.id, {
          title, value: value === "" ? null : Number(value), currency, ownerId,
          expectedCloseDate: closeDate || null, nextStep: nextStep || null, leadSource: leadSource || null,
          // Only sent when changed: the field shows a day, and an agent may have set a time.
          ...(nextStepAt === (deal?.nextStepAt?.slice(0, 10) ?? "") ? {} : { nextStepAt: nextStepAt || null }),
          description: description || null,
          companyId: companies[0]?.id ?? null, personIds: people.map((p) => p.id),
          ...(deal ? {} : { pipelineId: pipeline?.id, stageId }),
        }))
      }
    >
      <Field label="Title" htmlFor="deal-title">
        <Input id="deal-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Acme website redesign" maxLength={300} autoFocus required />
      </Field>
      <Field label="Company"><RecordPicker kind="companies" value={companies} onChange={setCompanies} /></Field>
      <Field label="People"><RecordPicker kind="people" multiple value={people} onChange={setPeople} /></Field>
      <div className="grid grid-cols-3 gap-3">
        <Field label="Value" htmlFor="deal-value">
          <Input id="deal-value" type="number" min={0} step="any" value={value} onChange={(e) => setValue(e.target.value)} />
        </Field>
        <Field label="Currency">
          <SimpleSelect label="Currency" value={currency} onChange={setCurrency} options={currencies.map((c) => ({ value: c, label: c }))} />
        </Field>
        <Field label="Expected close" htmlFor="deal-close">
          <Input id="deal-close" type="date" value={closeDate} onChange={(e) => setCloseDate(e.target.value)} />
        </Field>
      </div>
      <div className="grid grid-cols-3 gap-3">
        <div className="col-span-2">
          <Field label="Next step" htmlFor="deal-next">
            <Input id="deal-next" value={nextStep} onChange={(e) => setNextStep(e.target.value)} placeholder="Send pricing" maxLength={500} />
          </Field>
        </div>
        <Field label="Due" htmlFor="deal-next-at">
          <Input id="deal-next-at" type="date" value={nextStepAt} onChange={(e) => setNextStepAt(e.target.value)} />
        </Field>
      </div>
      <Field label="Lead source" htmlFor="deal-source">
        <Input id="deal-source" value={leadSource} onChange={(e) => setLeadSource(e.target.value)} placeholder="WhatsApp, referral…" maxLength={100} />
      </Field>
      <Field label="Owner"><AssigneePicker value={ownerId} onChange={setOwnerId} placeholder="No owner" /></Field>
      <Field label="Details" htmlFor="deal-details">
        <Textarea id="deal-details" value={description} onChange={(e) => setDescription(e.target.value)} rows={3} maxLength={5000} />
      </Field>
    </FormDialog>
  );
}
