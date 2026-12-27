"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { ArrowLeft, Check, ChevronsUpDown, Loader2, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { notify } from "@/lib/notify";
import { cn } from "@/lib/utils";
import { crmRequest, errorMessage, useCrm } from "@/lib/crm/client";

/** The pieces every CRM screen is built from. */

export function PageHeader({ title, subtitle, back, children }: {
  title: ReactNode;
  subtitle?: ReactNode;
  back?: { href: string; label: string };
  children?: ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-center justify-between gap-3 border-b bg-card/60 px-6 py-4 backdrop-blur">
      <div className="min-w-0">
        {back && (
          <Link href={back.href} className="mb-1 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
            <ArrowLeft className="h-3 w-3" /> {back.label}
          </Link>
        )}
        <h1 className="font-display truncate text-xl font-bold tracking-tight">{title}</h1>
        {subtitle && <div className="text-sm text-muted-foreground">{subtitle}</div>}
      </div>
      <div className="flex flex-wrap items-center gap-2">{children}</div>
    </header>
  );
}

export function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-xl border bg-card p-4">
      <div className="mb-3 flex min-h-7 items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export const Empty = ({ children }: { children: ReactNode }) => (
  <p className="py-2 text-sm text-muted-foreground">{children}</p>
);

export function Field({ label, htmlFor, children }: { label: string; htmlFor?: string; children: ReactNode }) {
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
    </div>
  );
}

/** A labelled value on a record page; renders nothing when there is no value. */
export function Fact({ label, children }: { label: string; children: ReactNode }) {
  if (!children) return null;
  return (
    <div className="text-sm">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="break-words">{children}</dd>
    </div>
  );
}

/** Only http(s) links are followed: the value was typed by someone or imported. */
export function ExternalLink({ url }: { url: string }) {
  const href = /^https?:\/\//i.test(url) ? url : /^[a-z][a-z0-9+.-]*:/i.test(url) ? null : `https://${url}`;
  if (!href) return <span>{url}</span>;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">
      {url.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "")}
    </a>
  );
}

/** Dialog around a form. Mount it when it opens, so its fields start fresh. */
export function FormDialog({ title, description, submitLabel, canSubmit = true, onSubmit, onClose, children }: {
  title: string;
  description?: string;
  submitLabel: string;
  canSubmit?: boolean;
  onSubmit: () => Promise<void>;
  onClose: () => void;
  children: ReactNode;
}) {
  const [isSaving, setIsSaving] = useState(false);
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    // A dialog opened from inside another form must not submit that one too.
    event.stopPropagation();
    setIsSaving(true);
    try {
      await onSubmit();
      onClose();
    } catch (error) {
      notify.error("Could not save", errorMessage(error));
      setIsSaving(false);
    }
  };
  return (
    <Dialog open onOpenChange={(open) => !open && !isSaving && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-[520px]">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-4">
          {children}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={isSaving} onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={isSaving || !canSubmit}>
              {isSaving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
              {submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

type Option = { id: string; name: string };

/** Searchable picker over companies or people, able to create the one that's missing. */
export function RecordPicker({ kind, value, onChange, multiple = false }: {
  kind: "companies" | "people";
  value: Option[];
  onChange: (value: Option[]) => void;
  multiple?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const { data = [], isLoading, reload } = useCrm<(Option & { email?: string | null; domain?: string | null })[]>(
    open ? `/api/crm/${kind}` : null
  );
  const noun = kind === "companies" ? "company" : "person";
  const name = query.trim();
  // Filtered here rather than by cmdk, which hides the whole group — the "Add"
  // row included — exactly when nothing matches and adding is what's wanted.
  const matches = data.filter((option) =>
    [option.name, option.email, option.domain].some((text) => text?.toLowerCase().includes(name.toLowerCase()))
  );

  const pick = (option: Option) => {
    const chosen = value.some((v) => v.id === option.id);
    if (multiple) onChange(chosen ? value.filter((v) => v.id !== option.id) : [...value, option]);
    else {
      onChange([option]);
      setOpen(false);
    }
    setQuery("");
  };
  const create = async () => {
    try {
      const made = await crmRequest<Option>(`/api/crm/${kind}`, "POST", { name });
      reload();
      pick({ id: made.id, name: made.name });
    } catch (error) {
      notify.error(`Could not add ${noun}`, errorMessage(error));
    }
  };

  return (
    <div className="flex items-center gap-1">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          render={
            <Button type="button" variant="outline" className="min-w-0 flex-1 justify-between font-normal" aria-label={`Choose ${noun}`} />
          }
        >
          <span className={cn("truncate", value.length === 0 && "text-muted-foreground")}>
            {value.length ? value.map((v) => v.name).join(", ") : `Choose ${noun}…`}
          </span>
          <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 opacity-50" />
        </PopoverTrigger>
        <PopoverContent className="w-72 p-0" align="start">
          <Command shouldFilter={false}>
            <CommandInput placeholder={`Search or add a ${noun}…`} value={query} onValueChange={setQuery} />
            <CommandList>
              <CommandEmpty>{isLoading ? "Loading…" : "Nothing here yet. Type a name to add one."}</CommandEmpty>
              <CommandGroup>
                {matches.map((option) => (
                  <CommandItem
                    key={option.id}
                    value={option.id}
                    onSelect={() => pick({ id: option.id, name: option.name })}
                  >
                    <Check className={cn("h-3.5 w-3.5", !value.some((v) => v.id === option.id) && "opacity-0")} />
                    <span className="truncate">{option.name}</span>
                    <span className="truncate text-xs text-muted-foreground">{option.email ?? option.domain}</span>
                  </CommandItem>
                ))}
                {name && !data.some((o) => o.name.toLowerCase() === name.toLowerCase()) && (
                  <CommandItem value="add" onSelect={() => void create()}>
                    <Plus className="h-3.5 w-3.5" /> Add “{name}”
                  </CommandItem>
                )}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      {value.length > 0 && (
        <Button type="button" variant="ghost" size="icon" aria-label={`Clear ${noun}`} onClick={() => onChange([])}>
          <X className="h-3.5 w-3.5" />
        </Button>
      )}
    </div>
  );
}
