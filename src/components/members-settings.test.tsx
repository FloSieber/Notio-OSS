import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MembersSettings } from "./members-settings";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), replace: vi.fn() }) }));
afterEach(() => vi.unstubAllGlobals());

describe("MembersSettings confirmations", () => {
  it("does not remove a member until the user confirms", async () => {
    const member = { id: "member", role: "EDITOR", user: { id: "user", name: "Alex", email: "alex@example.invalid", emailVerified: true, accountStatus: "ACTIVE" } };
    const fetchMock = vi.fn().mockImplementation((_url, init) => Promise.resolve(new Response(JSON.stringify(init?.method === "DELETE" ? {} : { members: [member], invitations: [] }), { status: 200 })));
    vi.stubGlobal("fetch", fetchMock);
    render(<MembersSettings currentUserId="owner" role="OWNER" />);
    fireEvent.click(await screen.findByRole("button", { name: "Alex entfernen" }));
    const dialog = screen.getByRole("dialog", { name: "Mitglied entfernen?" });
    expect(dialog).toHaveTextContent("Alex verliert den Zugriff");
    fireEvent.click(within(dialog).getByRole("button", { name: "Abbrechen" }));
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Alex entfernen" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Mitglied entfernen?" })).getByRole("button", { name: "Mitglied entfernen" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/workspaces/members/member", expect.objectContaining({ method: "DELETE" })));
  });
});