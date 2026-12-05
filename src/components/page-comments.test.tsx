import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PageComments } from "./page-comments";

const pageId = "00000000-0000-4000-8000-000000000001";
const userId = "00000000-0000-4000-8000-000000000002";
const createdAt = "2026-12-02T12:00:00.000Z";

function comment(id: string, content: string | null, parentCommentId: string | null = null) {
  return {
    id,
    threadId: "thread-id",
    parentCommentId,
    authorUserId: userId,
    content,
    revision: 0,
    editedAt: null,
    deletedAt: content === null ? createdAt : null,
    createdAt,
    author: { id: userId, name: "Test User", image: null },
  };
}

function thread(id: string, comments: ReturnType<typeof comment>[], resolvedAt: string | null = null) {
  return { id, resolvedAt, revision: 0, comments };
}

function jsonResponse(value: unknown) {
  return new Response(JSON.stringify(value), { status: 200 });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("PageComments", () => {
  it("loads threads and submits a comment with a retry-safe idempotency key", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ threads: [] }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        idempotent: false,
        thread: {
          id: "thread-id",
          resolvedAt: null,
          revision: 0,
          comments: [{
            id: "comment-id",
            threadId: "thread-id",
            parentCommentId: null,
            authorUserId: userId,
            content: "Neue Notiz",
            revision: 0,
            editedAt: null,
            deletedAt: null,
            createdAt,
            author: { id: userId, name: "Test User", image: null },
          }],
        },
      }), { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("crypto", { randomUUID: () => "00000000-0000-4000-8000-000000000003" });

    render(<PageComments pageId={pageId} userId={userId} readOnly={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Kommentare öffnen" }));
    await screen.findByText("Noch keine offenen Diskussionen.");
    fireEvent.change(screen.getByLabelText("Kommentar hinzufügen"), { target: { value: "  Neue Notiz  " } });
    fireEvent.click(screen.getByRole("button", { name: "Kommentar senden" }));

    expect(await screen.findByText("Neue Notiz")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenNthCalledWith(2, `/api/pages/${pageId}/comments`, expect.objectContaining({
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": "00000000-0000-4000-8000-000000000003",
      },
      body: JSON.stringify({ content: "Neue Notiz", mentions: [] }),
    }));
    await waitFor(() => expect(screen.getByLabelText("Kommentar hinzufügen")).toHaveValue(""));
  });

  it("keeps the compose form unavailable to readers", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ threads: [] }), { status: 200 }),
    ));

    render(<PageComments pageId={pageId} userId={userId} readOnly />);
    fireEvent.click(screen.getByRole("button", { name: "Kommentare öffnen" }));

    expect(await screen.findByText("Du hast Leserechte für diese Seite.")).toBeInTheDocument();
    expect(screen.queryByLabelText("Kommentar hinzufügen")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Kommentar senden" })).not.toBeInTheDocument();
  });

  it("selects several people with the keyboard and submits stable mention IDs", async () => {
    const aliceId = "00000000-0000-4000-8000-000000000011";
    const barbaraId = "00000000-0000-4000-8000-000000000012";
    const mentions = [
      { userId: aliceId, start: 0, end: 6 },
      { userId: barbaraId, start: 7, end: 15 },
    ];
    const createdComment = { ...comment("comment-id", "@Alice @Barbara"), mentions };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ threads: [] }))
      .mockResolvedValueOnce(jsonResponse({ candidates: [{ id: aliceId, name: "Alice", image: null }] }))
      .mockResolvedValueOnce(jsonResponse({ candidates: [
        { id: "00000000-0000-4000-8000-000000000013", name: "Bob", image: null },
        { id: barbaraId, name: "Barbara", image: null },
      ] }))
      .mockResolvedValueOnce(jsonResponse({
        thread: thread("thread-id", [createdComment]),
      }));
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("crypto", { randomUUID: () => "00000000-0000-4000-8000-000000000003" });

    render(<PageComments pageId={pageId} userId={userId} readOnly={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Kommentare öffnen" }));
    await screen.findByText("Noch keine offenen Diskussionen.");
    const input = screen.getByLabelText("Kommentar hinzufügen");
    fireEvent.change(input, { target: { value: "@A", selectionStart: 2, selectionEnd: 2 } });
    await screen.findByRole("option", { name: "Alice" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(input).toHaveValue("@Alice ");

    fireEvent.change(input, { target: { value: "@Alice @B", selectionStart: 9, selectionEnd: 9 } });
    await screen.findByRole("option", { name: "Barbara" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(input).toHaveValue("@Alice @Barbara ");
    fireEvent.click(screen.getByRole("button", { name: "Kommentar senden" }));
    expect(await screen.findByText("@Alice")).toBeInTheDocument();
    expect(screen.getByText("@Barbara")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenLastCalledWith(`/api/pages/${pageId}/comments`, expect.objectContaining({
      body: JSON.stringify({ content: "@Alice @Barbara", mentions }),
    }));
  });

  it("searches full names containing spaces", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ threads: [] }))
      .mockResolvedValueOnce(jsonResponse({ candidates: [
        { id: "00000000-0000-4000-8000-000000000011", name: "Alice Smith", image: null },
      ] }));
    vi.stubGlobal("fetch", fetchMock);
    render(<PageComments pageId={pageId} userId={userId} readOnly={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Kommentare öffnen" }));
    await screen.findByText("Noch keine offenen Diskussionen.");
    fireEvent.change(screen.getByLabelText("Kommentar hinzufügen"), {
      target: { value: "@Alice Sm", selectionStart: 9, selectionEnd: 9 },
    });
    await screen.findByRole("option", { name: "Alice Smith" });
    expect(fetchMock).toHaveBeenLastCalledWith(
      `/api/pages/${pageId}/comment-mention-candidates?q=Alice%20Sm`,
      expect.objectContaining({ cache: "no-store" }),
    );
  });

  it("opens a linked resolved discussion from a notification", async () => {
    const linkedThreadId = "00000000-0000-4000-8000-000000000022";
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({
      threads: [thread(linkedThreadId, [comment("linked", "Linked discussion")], createdAt)],
    }));
    vi.stubGlobal("fetch", fetchMock);
    render(<PageComments pageId={pageId} userId={userId} readOnly />);

    window.dispatchEvent(new CustomEvent("notio:open-comment-thread", {
      detail: { pageId, threadId: linkedThreadId },
    }));
    expect(await screen.findByText("Linked discussion")).toBeInTheDocument();
    expect(screen.getByText("Linked discussion").closest("article")).toHaveAttribute("id", `comment-thread-${linkedThreadId}`);
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/pages/${pageId}/comments?includeResolved=true`,
      expect.objectContaining({ cache: "no-store" }),
    );
  });

  it("preserves mention IDs when editing text before a mention", async () => {
    const mentionedUser = "00000000-0000-4000-8000-000000000011";
    const original = {
      ...comment("comment-id", "@Alice hello"),
      mentions: [{ userId: mentionedUser, start: 0, end: 6 }],
    };
    const updated = {
      ...original,
      content: "Hi @Alice hello",
      revision: 1,
      mentions: [{ userId: mentionedUser, start: 3, end: 9 }],
    };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ threads: [thread("thread-id", [original])] }))
      .mockResolvedValueOnce(jsonResponse({ comment: updated }));
    vi.stubGlobal("fetch", fetchMock);
    render(<PageComments pageId={pageId} userId={userId} readOnly={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Kommentare öffnen" }));
    await screen.findByText("@Alice");
    fireEvent.click(screen.getByRole("button", { name: "Kommentar bearbeiten" }));
    fireEvent.change(screen.getByLabelText("Kommentar bearbeiten"), { target: { value: "Hi @Alice hello" } });
    fireEvent.click(screen.getByRole("button", { name: "Speichern" }));
    await screen.findByText("@Alice");
    expect(fetchMock).toHaveBeenLastCalledWith(`/api/pages/${pageId}/comments/comment-id`, expect.objectContaining({
      body: JSON.stringify({ content: "Hi @Alice hello", mentions: updated.mentions, expectedRevision: 0 }),
    }));
  });

  it("closes the mention picker on Escape without closing the comments panel", async () => {
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(jsonResponse({ threads: [] }))
      .mockResolvedValueOnce(jsonResponse({ candidates: [
        { id: "00000000-0000-4000-8000-000000000011", name: "Alice", image: null },
      ] })));
    render(<PageComments pageId={pageId} userId={userId} readOnly={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Kommentare öffnen" }));
    await screen.findByText("Noch keine offenen Diskussionen.");
    const input = screen.getByLabelText("Kommentar hinzufügen");
    fireEvent.change(input, { target: { value: "@A", selectionStart: 2, selectionEnd: 2 } });
    await screen.findByRole("option", { name: "Alice" });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByRole("option", { name: "Alice" })).not.toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Seitenkommentare" })).toBeInTheDocument();
  });

  it("asks for confirmation before deleting an authored comment", async () => {
    const comment = {
      id: "comment-id",
      threadId: "thread-id",
      parentCommentId: null,
      authorUserId: userId,
      content: "Delete me",
      revision: 0,
      editedAt: null,
      deletedAt: null,
      createdAt,
      author: { id: userId, name: "Test User", image: null },
    };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        threads: [{ id: "thread-id", resolvedAt: null, revision: 0, comments: [comment] }],
      }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        comment: { ...comment, content: null, deletedAt: createdAt, revision: 1 },
      }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    render(<PageComments pageId={pageId} userId={userId} readOnly={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Kommentare öffnen" }));
    await screen.findByText("Delete me");
    fireEvent.click(screen.getByRole("button", { name: "Kommentar löschen" }));

    const dialog = screen.getByRole("dialog", { name: "Kommentar löschen?" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fireEvent.click(within(dialog).getByRole("button", { name: "Abbrechen" }));
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Kommentar löschen" }));
    const reopenedDialog = screen.getByRole("dialog", { name: "Kommentar löschen?" });
    fireEvent.click(within(reopenedDialog).getByRole("button", { name: "Kommentar löschen" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("Noch keine offenen Diskussionen.")).toBeInTheDocument();
    expect(screen.queryByText("Dieser Kommentar wurde gelöscht.")).not.toBeInTheDocument();
  });

  it("keeps a deleted parent for a visible reply, then hides the discussion when the last reply is deleted", async () => {
    const root = comment("root", "Root");
    const reply = comment("reply", "Reply", "root");
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(jsonResponse({ threads: [thread("thread-id", [root, reply])] }))
      .mockResolvedValueOnce(jsonResponse({ comment: { ...root, content: null, deletedAt: createdAt, revision: 1 } }))
      .mockResolvedValueOnce(jsonResponse({ comment: { ...reply, content: null, deletedAt: createdAt, revision: 1 } })));

    render(<PageComments pageId={pageId} userId={userId} readOnly={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Kommentare öffnen" }));
    await screen.findByText("Root");
    fireEvent.click(screen.getAllByRole("button", { name: "Antworten" })[0]);
    fireEvent.change(screen.getByLabelText("Antwort schreiben"), { target: { value: "Draft" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Kommentar löschen" })[0]);
    fireEvent.click(within(screen.getByRole("dialog", { name: "Kommentar löschen?" })).getByRole("button", { name: "Kommentar löschen" }));

    expect(await screen.findByText("Dieser Kommentar wurde gelöscht.")).toBeInTheDocument();
    expect(screen.getByText("Reply")).toBeInTheDocument();
    expect(screen.queryByText("Root")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Antwort schreiben")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Kommentar löschen" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Kommentar löschen?" })).getByRole("button", { name: "Kommentar löschen" }));
    expect(await screen.findByText("Noch keine offenen Diskussionen.")).toBeInTheDocument();
    expect(screen.queryByText("Dieser Kommentar wurde gelöscht.")).not.toBeInTheDocument();
  });

  it("hides a deleted reply without visible descendants while keeping the rest of the discussion", async () => {
    const root = comment("root", "Root");
    const reply = comment("reply", "Reply", "root");
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(jsonResponse({ threads: [thread("thread-id", [root, reply])] }))
      .mockResolvedValueOnce(jsonResponse({ comment: { ...reply, content: null, deletedAt: createdAt, revision: 1 } })));

    render(<PageComments pageId={pageId} userId={userId} readOnly={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Kommentare öffnen" }));
    await screen.findByText("Reply");
    fireEvent.click(screen.getAllByRole("button", { name: "Kommentar löschen" })[1]);
    fireEvent.click(within(screen.getByRole("dialog", { name: "Kommentar löschen?" })).getByRole("button", { name: "Kommentar löschen" }));

    await waitFor(() => expect(screen.queryByText("Reply")).not.toBeInTheDocument());
    expect(screen.getByText("Root")).toBeInTheDocument();
    expect(screen.queryByText("Dieser Kommentar wurde gelöscht.")).not.toBeInTheDocument();
  });

  it("filters deleted branches and empty resolved discussions when loading, retaining ancestors of visible replies", async () => {
    const root = comment("root", null);
    const intermediate = comment("intermediate", null, "root");
    const reply = comment("reply", "Visible reply", "intermediate");
    const deletedLeaf = comment("deleted-leaf", null, "root");
    const resolved = thread("resolved", [comment("resolved-comment", "Resolved content")], createdAt);
    const emptyResolved = thread("empty-resolved", [comment("empty", null)], createdAt);
    const emptyOpen = thread("empty-open", [comment("empty-open-comment", null)]);
    const open = thread("thread-id", [root, intermediate, reply, deletedLeaf]);
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ threads: [open, emptyOpen] }))
      .mockResolvedValueOnce(jsonResponse({ threads: [open, emptyOpen, resolved, emptyResolved] }));
    vi.stubGlobal("fetch", fetchMock);

    render(<PageComments pageId={pageId} userId={userId} readOnly />);
    fireEvent.click(screen.getByRole("button", { name: "Kommentare öffnen" }));
    await screen.findByText("Visible reply");
    expect(screen.getAllByText("Dieser Kommentar wurde gelöscht.")).toHaveLength(2);

    fireEvent.click(screen.getByRole("button", { name: "Erledigte anzeigen" }));
    expect(await screen.findByText("Resolved content")).toBeInTheDocument();
    expect(screen.getAllByText("Dieser Kommentar wurde gelöscht.")).toHaveLength(2);
    expect(screen.getAllByText("Erledigt")).toHaveLength(1);
    expect(screen.getAllByText("Offen")).toHaveLength(1);
    expect(fetchMock).toHaveBeenLastCalledWith(
      `/api/pages/${pageId}/comments?includeResolved=true`,
      expect.objectContaining({ cache: "no-store" }),
    );
  });

  it("shows the empty state when only a fully deleted resolved discussion is returned", async () => {
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(jsonResponse({ threads: [] }))
      .mockResolvedValueOnce(jsonResponse({ threads: [thread("resolved", [comment("deleted", null)], createdAt)] })));

    render(<PageComments pageId={pageId} userId={userId} readOnly />);
    fireEvent.click(screen.getByRole("button", { name: "Kommentare öffnen" }));
    await screen.findByText("Noch keine offenen Diskussionen.");
    fireEvent.click(screen.getByRole("button", { name: "Erledigte anzeigen" }));
    expect(await screen.findByText("Noch keine Diskussionen vorhanden.")).toBeInTheDocument();
    expect(screen.queryByText("Dieser Kommentar wurde gelöscht.")).not.toBeInTheDocument();
    expect(screen.queryByText("Erledigt")).not.toBeInTheDocument();
  });
});
