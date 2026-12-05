import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TrashPage } from "./trash-page";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

describe("TrashPage", () => {
  it("requires confirmation before permanently deleting a page", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ deleted: true }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    render(<TrashPage pages={[{ id: "page", title: "Archiv", icon: null, parentId: null, description: "", deletedAt: new Date(), descendantCount: 1 }]} />);
    fireEvent.click(screen.getByRole("button", { name: "Endgültig löschen: Archiv" }));
    const dialog = screen.getByRole("dialog", { name: "Seite endgültig löschen?" });
    expect(dialog).toHaveTextContent("1 Unterseite");
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Abbrechen" }));
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Endgültig löschen: Archiv" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Seite endgültig löschen?" })).getByRole("button", { name: "Endgültig löschen" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/pages/page/permanent", { method: "DELETE" }));
    vi.unstubAllGlobals();
  });

  it("uses the singular for one descendant and the plural for multiple descendants", () => {
    const deletedAt = new Date("2026-11-30T13:32:00.000Z");
    render(<TrashPage pages={[
      { id: "single", title: "Einzelne Unterseite", icon: null, parentId: null, description: "", deletedAt, descendantCount: 1 },
      { id: "multiple", title: "Mehrere Unterseiten", icon: null, parentId: null, description: "", deletedAt, descendantCount: 2 },
    ]} />);
    expect(screen.getByText(/^1 Unterseite ·/)).toBeInTheDocument();
    expect(screen.getByText(/^2 Unterseiten ·/)).toBeInTheDocument();
  });

  it("displays the stored deletion time in the local timezone and preserves descendant counts", () => {
    const deletedAt = new Date("2026-11-30T13:32:00.000Z");
    const date = new Intl.DateTimeFormat("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" }).format(deletedAt);
    const time = new Intl.DateTimeFormat("de-DE", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(deletedAt);
    render(<TrashPage pages={[{ id: "page", title: "Archiv", icon: null, parentId: null, description: "", deletedAt, descendantCount: 2 }]} />);
    expect(screen.getByText(`2 Unterseiten · Gelöscht am ${date} um ${time} Uhr`)).toBeInTheDocument();
  });
});