"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { TiptapEditor } from "@/components/editor/tiptap-editor";
import { RichText } from "@/components/rich-text";
import { useCurrentUser } from "@/components/providers/current-user";
import { notify } from "@/lib/notify";
import { cn, displayName, initialsFor, toPlainText } from "@/lib/utils";
import type { Comment } from "@/lib/types";
import { formatDistanceToNow } from "date-fns";
import { Loader2, MessageSquarePlus, Pencil } from "lucide-react";

interface CommentListProps {
  comments: Comment[];
  taskId: string;
  /** The ticket was raised by a client, so a comment can be written for them. */
  clientTicket?: boolean;
  onCommentAdded: (comment: Comment) => void;
  onCommentUpdated: (comment: Comment) => void;
}

/** An "empty" Tiptap document is still "<p></p>", so check the text content. */
const hasText = (html: string) => toPlainText(html).length > 0 || /<img\b/i.test(html);

/**
 * createdAt and updatedAt are written a few milliseconds apart on creation, so
 * only a gap of more than a few seconds means someone went back and edited it.
 */
const wasEdited = (comment: Comment) =>
  new Date(comment.updatedAt).getTime() - new Date(comment.createdAt).getTime() > 5000;

export function CommentList({ comments, taskId, clientTicket, onCommentAdded, onCommentUpdated }: CommentListProps) {
  const currentUser = useCurrentUser();
  /** The comment being edited, and the editor's current HTML for it. */
  const [editing, setEditing] = useState<{ id: string; html: string } | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [newComment, setNewComment] = useState("");
  const [forClient, setForClient] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  /**
   * The composer stays collapsed until asked for. A full toolbar under every
   * thread made the page read as a form, and pushed the comments themselves
   * off-screen on a task with any real discussion.
   */
  const [isComposing, setIsComposing] = useState(false);
  // Remounts the editor after a successful post so it visibly clears.
  const [editorKey, setEditorKey] = useState(0);

  /**
   * A comment notification links to `/tasks/<id>#comment-<id>`, but the thread
   * is fetched client-side — by the time it exists the browser has long since
   * given up on the hash. So the scroll is done here, once the target is
   * actually on the page, with a brief highlight so the reader can see which
   * of a dozen comments they were sent to.
   */
  const [highlighted, setHighlighted] = useState<string | null>(null);
  const handledHash = useRef<string | null>(null);

  useEffect(() => {
    if (comments.length === 0) return;

    let timer: ReturnType<typeof setTimeout> | undefined;

    const reveal = () => {
      const hash = window.location.hash;
      if (!hash.startsWith("#comment-") || handledHash.current === hash) return;

      const id = hash.slice("#comment-".length);
      const element = document.getElementById(`comment-${id}`);
      if (!element) return;

      handledHash.current = hash;
      element.scrollIntoView({ behavior: "smooth", block: "center" });
      setHighlighted(id);
      timer = setTimeout(() => setHighlighted(null), 2600);
    };

    reveal();
    // Covers arriving from a notification while already on this task, where
    // only the fragment changes and nothing remounts.
    window.addEventListener("hashchange", reveal);
    return () => {
      window.removeEventListener("hashchange", reveal);
      clearTimeout(timer);
    };
  }, [comments]);

  const hasContent = hasText(newComment);

  const saveEdit = async () => {
    if (!editing || !hasText(editing.html)) return;
    setIsSaving(true);
    try {
      const response = await fetch(`/api/tasks/${taskId}/comments/${editing.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: editing.html }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body?.error ?? "Could not save comment");
      onCommentUpdated(body);
      setEditing(null);
    } catch (error) {
      notify.error("Could not save comment", error instanceof Error ? error.message : undefined);
    } finally {
      setIsSaving(false);
    }
  };

  const handleSubmitComment = async () => {
    if (!hasContent) return;

    setIsSubmitting(true);
    try {
      const response = await fetch(`/api/tasks/${taskId}/comments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: newComment, clientVisible: clientTicket && forClient }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body?.error ?? "Could not post comment");

      onCommentAdded(body);
      setNewComment("");
      setForClient(false);
      setEditorKey((k) => k + 1);
      setIsComposing(false);
    } catch (error) {
      console.error("Failed to add comment:", error);
      notify.error(
        "Could not post comment",
        error instanceof Error ? error.message : undefined
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const discard = () => {
    setNewComment("");
    setEditorKey((k) => k + 1);
    setIsComposing(false);
  };

  return (
    <div className="space-y-5">
      {comments.length > 0 && (
        <ol className="space-y-5">
          {comments.map((comment) => (
            <li
              key={comment.id}
              id={`comment-${comment.id}`}
              className={cn(
                "flex scroll-mt-24 gap-3 rounded-lg transition-colors duration-500",
                highlighted === comment.id &&
                  "-mx-2 bg-primary/[0.07] px-2 py-2 ring-1 ring-primary/20"
              )}
            >
              <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary ring-1 ring-primary/15">
                {initialsFor(comment.author)}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span className="text-sm font-semibold">
                    {displayName(comment.author)}
                  </span>
                  <time
                    dateTime={comment.createdAt}
                    title={new Date(comment.createdAt).toLocaleString()}
                    className="text-xs text-muted-foreground"
                  >
                    {formatDistanceToNow(new Date(comment.createdAt), {
                      addSuffix: true,
                    })}
                  </time>
                  {comment.clientVisible && (
                    <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[11px] font-medium text-primary">
                      Client can see
                    </span>
                  )}
                  {wasEdited(comment) && (
                    <span
                      className="text-xs text-muted-foreground"
                      title={`Edited ${new Date(comment.updatedAt).toLocaleString()}`}
                    >
                      (edited)
                    </span>
                  )}
                  {currentUser?.id === comment.authorId && editing?.id !== comment.id && (
                    <button
                      type="button"
                      onClick={() => setEditing({ id: comment.id, html: comment.content })}
                      disabled={editing !== null}
                      aria-label="Edit comment"
                      className={cn(
                        "ml-auto inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs text-muted-foreground",
                        "transition-colors hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-40",
                        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                      )}
                    >
                      <Pencil className="h-3 w-3" />
                      Edit
                    </button>
                  )}
                </div>
                {editing?.id === comment.id ? (
                  <div className="mt-1.5">
                    <TiptapEditor
                      autoFocus
                      content={comment.content}
                      onChange={(html) => setEditing({ id: comment.id, html })}
                      placeholder="Edit your comment…"
                      className="min-h-[80px]"
                    />
                    <div className="mt-2 flex items-center justify-end gap-2">
                      <Button variant="ghost" size="sm" onClick={() => setEditing(null)} disabled={isSaving}>
                        Cancel
                      </Button>
                      <Button size="sm" onClick={saveEdit} disabled={!hasText(editing.html) || isSaving}>
                        {isSaving && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                        {isSaving ? "Saving…" : "Save"}
                      </Button>
                    </div>
                  </div>
                ) : (
                  /* Rendered as rich text — previously the raw HTML string. */
                  <RichText html={comment.content} className="mt-1.5" />
                )}
              </div>
            </li>
          ))}
        </ol>
      )}

      {comments.length === 0 && !isComposing && (
        <p className="text-sm text-muted-foreground">
          No comments yet. Start the thread.
        </p>
      )}

      <div className={cn(comments.length > 0 && "border-t pt-4")}>
        {isComposing ? (
          <>
            <TiptapEditor
              key={editorKey}
              autoFocus
              content=""
              onChange={setNewComment}
              placeholder="Write a comment… you can paste or drag in images"
              className="min-h-[100px]"
            />
            <div className="mt-2 flex items-center justify-end gap-2">
              {clientTicket && (
                <label className="mr-auto flex items-center gap-1.5 text-xs text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={forClient}
                    onChange={(event) => setForClient(event.target.checked)}
                  />
                  Also send to the client
                </label>
              )}
              <Button variant="ghost" size="sm" onClick={discard} disabled={isSubmitting}>
                Cancel
              </Button>
              <Button
                onClick={handleSubmitComment}
                disabled={!hasContent || isSubmitting}
                size="sm"
              >
                {isSubmitting && (
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                )}
                {isSubmitting ? "Posting…" : "Post comment"}
              </Button>
            </div>
          </>
        ) : (
          <button
            type="button"
            onClick={() => setIsComposing(true)}
            className={cn(
              "flex w-full items-center gap-2 rounded-lg border border-dashed px-3 py-2.5",
              "text-left text-sm text-muted-foreground transition-colors",
              "hover:border-primary/40 hover:bg-muted/40 hover:text-foreground",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            )}
          >
            <MessageSquarePlus className="h-4 w-4" />
            Write a comment…
          </button>
        )}
      </div>
    </div>
  );
}
