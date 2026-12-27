"use client";

import { useState } from "react";
import Link from "next/link";
import { format } from "date-fns";
import { ArrowRightLeft, Calendar, FileText, Loader2, Mail, MessageSquare, Phone, Sparkles, StickyNote, ThumbsDown, Trophy } from "lucide-react";
import { TiptapEditor } from "@/components/editor/tiptap-editor";
import { RichText } from "@/components/rich-text";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Empty, Section } from "@/components/crm/ui";
import { SimpleSelect } from "@/components/crm/simple-select";
import { notify } from "@/lib/notify";
import { displayName, toPlainText } from "@/lib/utils";
import { crmRequest, errorMessage, useCrm } from "@/lib/crm/client";
import type { Activity, LOGGABLE_ACTIVITY_TYPES } from "@/lib/crm/types";

const ICONS: Record<string, typeof StickyNote> = {
  NOTE: StickyNote, CALL: Phone, MEETING: Calendar, EMAIL: Mail, MESSAGE: MessageSquare, FILE: FileText,
  STAGE_CHANGE: ArrowRightLeft, DEAL_CREATED: Sparkles, DEAL_WON: Trophy, DEAL_LOST: ThumbsDown,
};
type Loggable = (typeof LOGGABLE_ACTIVITY_TYPES)[number];
const TYPES: { value: Loggable; label: string }[] = [
  { value: "NOTE", label: "Note" }, { value: "CALL", label: "Call" }, { value: "MEETING", label: "Meeting" },
  { value: "EMAIL", label: "Email" }, { value: "MESSAGE", label: "Message" },
];
const PAGE = 50;

/** A record's history, with a box to add to it. */
export function Timeline({ link, id, version = 0, canAdd = true }: {
  link: "companyId" | "personId" | "dealId" | "projectId";
  id: string;
  /** Change it to refetch, after something else on the page wrote history. */
  version?: number;
  /** False for a read-only member: the history without the box to add to it. */
  canAdd?: boolean;
}) {
  const url = `/api/crm/activities?${link}=${id}&limit=${PAGE}`;
  const { data, error, isLoading, reload, setData } = useCrm<Activity[]>(`${url}&v=${version}`);
  const [type, setType] = useState<Loggable>("NOTE");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [editorKey, setEditorKey] = useState(0);
  const [reachedEnd, setReachedEnd] = useState(false);
  const hasBody = toPlainText(body).length > 0 || /<img\b/i.test(body);

  const add = async () => {
    setIsSaving(true);
    try {
      await crmRequest("/api/crm/activities", "POST", { type, title: title || null, body: hasBody ? body : null, [link]: id });
      setTitle("");
      setBody("");
      setEditorKey((key) => key + 1);
      setReachedEnd(false);
      reload();
    } catch (e) {
      notify.error("Could not save", errorMessage(e));
    } finally {
      setIsSaving(false);
    }
  };
  const loadOlder = async () => {
    try {
      const older = await crmRequest<Activity[]>(`${url}&before=${encodeURIComponent(data!.at(-1)!.occurredAt)}`);
      setReachedEnd(older.length < PAGE);
      setData((current) => [...current, ...older]);
    } catch (e) {
      notify.error("Could not load older activity", errorMessage(e));
    }
  };

  return (
    <Section title="Timeline">
      {canAdd && <div className="mb-5 grid gap-2">
        <div className="flex gap-2">
          <div className="w-32 shrink-0"><SimpleSelect label="Kind" value={type} onChange={setType} options={TYPES} /></div>
          <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Title (optional)" aria-label="Title" maxLength={300} />
        </div>
        <TiptapEditor key={editorKey} content="" onChange={setBody} placeholder="Write a note…" />
        <Button size="sm" className="justify-self-end" disabled={isSaving || (!title.trim() && !hasBody)} onClick={() => void add()}>
          {isSaving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />} Add to timeline
        </Button>
      </div>}
      {isLoading ? <Empty>Loading…</Empty> : error ? <Empty>{error}</Empty> : data!.length === 0 ? <Empty>Nothing has happened yet.</Empty> : (
        <ol className="space-y-4">
          {data!.map((item) => {
            const Icon = ICONS[item.type] ?? StickyNote;
            return (
              <li key={item.id} className="flex gap-3">
                <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-muted"><Icon className="h-3.5 w-3.5 text-muted-foreground" /></span>
                <div className="min-w-0 flex-1">
                  <p className="break-words text-sm font-medium">{item.title}</p>
                  <p className="text-xs text-muted-foreground">
                    {format(new Date(item.occurredAt), "d MMM yyyy, HH:mm")}
                    {item.actor && ` · ${displayName(item.actor)}`}
                    {item.source !== "app" && ` · via ${item.source}`}
                    {link !== "dealId" && item.deal && <> · <Link className="hover:underline" href={`/deals/${item.deal.id}`}>{item.deal.title}</Link></>}
                    {link !== "personId" && item.person && <> · <Link className="hover:underline" href={`/people/${item.person.id}`}>{item.person.name}</Link></>}
                  </p>
                  {item.body && toPlainText(item.body) !== item.title && <RichText html={item.body} className="mt-1" />}
                </div>
              </li>
            );
          })}
        </ol>
      )}
      {data && data.length >= PAGE && !reachedEnd && (
        <Button variant="ghost" size="sm" className="mt-3" onClick={() => void loadOlder()}>Show older</Button>
      )}
    </Section>
  );
}
