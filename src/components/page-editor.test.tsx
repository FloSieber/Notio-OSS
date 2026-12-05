import { useEffect } from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PageEditor } from "./page-editor";

const router = { push: vi.fn(), refresh: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("next-themes", () => ({ useTheme: () => ({ resolvedTheme: "light" }) }));
vi.mock("@/components/page-history", () => ({ PageHistory: () => null }));
vi.mock("@/components/page-comments", () => ({ PageComments: () => null }));
vi.mock("@/components/page-share-control", () => ({ PageShareControl: () => null }));
vi.mock("next/dynamic", () => ({ default: () => function Editor({ onSaveStateChange }: { onSaveStateChange: (state: string) => void }) {
  useEffect(() => onSaveStateChange("saved"), [onSaveStateChange]);
  return <div>Editor</div>;
} }));
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

describe("PageEditor confirmation", () => {
  it("moves a page only after explicit confirmation", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ deleted: true }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    render(<PageEditor workspaceId="workspace" userId="user" displayName="User" collaborationGeneration={0} initialContent={[]} page={{ id: "page", title: "Notizen", icon: null, coverMediaId: null, coverPosition: 0.5, description: "", revision: 0 }} />);
    const trigger = await screen.findByRole("button", { name: "Seite in den Papierkorb verschieben" });
    await waitFor(() => expect(trigger).toBeEnabled());
    fireEvent.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "Seite in den Papierkorb verschieben?" });
    expect(dialog).toHaveTextContent("alle Unterseiten");
    fireEvent.click(within(dialog).getByRole("button", { name: "Abbrechen" }));
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(trigger);
    fireEvent.click(within(screen.getByRole("dialog", { name: "Seite in den Papierkorb verschieben?" })).getByRole("button", { name: "In den Papierkorb" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/pages/page", { method: "DELETE" }));
    expect(router.push).toHaveBeenCalledWith("/");
  });
});