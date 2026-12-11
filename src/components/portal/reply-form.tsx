"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

/** Posts to `endpoint`: the signed-in portal route, or a guest reporter's status-link route. */
export function ReplyForm({ endpoint, done }: { endpoint: string; done: boolean }) {
  const router = useRouter();
  const [content, setContent] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content }),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        setError(body?.error ?? "Could not send your message");
        return;
      }
      setContent("");
      router.refresh();
    } catch {
      setError("Could not send your message. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-3">
      <Textarea
        rows={3}
        value={content}
        onChange={(event) => setContent(event.target.value)}
        placeholder={done ? "Still not right? Tell us and we will reopen it." : "Add a message for the team"}
        aria-label="Your message"
      />
      {error && <p className="text-sm text-destructive">{error}</p>}
      <Button type="submit" disabled={busy || !content.trim()}>
        {busy && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
        {done ? "Reopen with a message" : "Send message"}
      </Button>
    </form>
  );
}
