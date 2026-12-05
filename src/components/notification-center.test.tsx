import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const router = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

import { NotificationCenter } from "./notification-center";

const pageId = "00000000-0000-4000-8000-000000000001";
const threadId = "00000000-0000-4000-8000-000000000002";
const notificationId = "00000000-0000-4000-8000-000000000003";
const createdAt = "2026-12-03T10:00:00.000Z";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("notification center", () => {
  it("shows unread notifications, marks one read and navigates to its discussion", async () => {
    let read = false;
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === "PATCH") {
        read = true;
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      return new Response(JSON.stringify({
        unreadCount: read ? 0 : 1,
        notifications: [{
          id: notificationId, pageId, threadId, kind: "MENTION_AND_REPLY",
          readAt: read ? createdAt : null, createdAt,
          actor: { name: "Alice", image: null }, pageTitle: "Projekt", preview: "Hallo",
        }],
      }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const opened = vi.fn();
    window.addEventListener("notio:open-comment-thread", opened);
    render(<NotificationCenter />);

    const trigger = await screen.findByRole("button", { name: "Benachrichtigungen, 1 ungelesen" });
    fireEvent.click(trigger);
    const preview = await screen.findByText("Hallo");
    const entry = preview.closest("button");
    if (!entry) throw new Error("Expected a notification entry.");
    expect(within(entry).getByText("Alice")).toBeInTheDocument();
    expect(within(entry).getByText("Projekt")).toBeInTheDocument();
    fireEvent.click(entry);

    await waitFor(() => expect(router.push).toHaveBeenCalledWith(`/${pageId}#comment-thread-${threadId}`));
    expect(fetchMock).toHaveBeenCalledWith(`/api/notifications/${notificationId}`, { method: "PATCH" });
    expect(opened).toHaveBeenCalledOnce();
    expect(screen.getByRole("button", { name: "Benachrichtigungen" })).toBeInTheDocument();
    window.removeEventListener("notio:open-comment-thread", opened);
  });

  it("offers a bulk read action and keeps read notifications visible", async () => {
    let read = false;
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === "PATCH") read = true;
      return new Response(JSON.stringify(init?.method === "PATCH" ? { ok: true } : {
        unreadCount: read ? 0 : 1,
        notifications: [{
          id: notificationId, pageId, threadId, kind: "MENTION",
          readAt: read ? createdAt : null, createdAt,
          actor: { name: "Alice", image: null }, pageTitle: "Projekt", preview: "Hallo",
        }],
      }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<NotificationCenter />);
    fireEvent.click(await screen.findByRole("button", { name: "Benachrichtigungen, 1 ungelesen" }));
    await screen.findByText("Hallo");
    fireEvent.click(screen.getByRole("button", { name: "Alle gelesen" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Alle gelesen" })).toBeDisabled());
    expect(screen.getByText("Hallo")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith("/api/notifications", { method: "PATCH" });
  });

  it("does not restore stale protected content after a newer request fails", async () => {
    let resolveOld!: (response: Response) => void;
    const oldRequest = new Promise<Response>((resolve) => { resolveOld = resolve; });
    const fetchMock = vi.fn()
      .mockReturnValueOnce(oldRequest)
      .mockResolvedValueOnce(new Response("{}", { status: 500 }));
    vi.stubGlobal("fetch", fetchMock);
    render(<NotificationCenter />);
    fireEvent.click(screen.getByRole("button", { name: "Benachrichtigungen" }));
    await screen.findByRole("alert");
    await act(async () => {
      resolveOld(new Response(JSON.stringify({
        unreadCount: 1,
        notifications: [{
          id: notificationId, pageId, threadId, kind: "MENTION",
          readAt: null, createdAt,
          actor: { name: "Alice", image: null }, pageTitle: "Geheim", preview: "Vertraulich",
        }],
      }), { status: 200 }));
      await oldRequest;
    });
    expect(screen.queryByText("Vertraulich")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Benachrichtigungen" })).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Benachrichtigungen konnten nicht geladen werden.");
  });
});
