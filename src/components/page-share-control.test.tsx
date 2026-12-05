import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PageShareControl } from "./page-share-control";

const shareData = {
  page: { id: "page", title: "Testseite", database: null },
  members: [
    { userId: "editor", role: "EDITOR", user: { name: "Testuser", email: "test@example.invalid" } },
    { userId: "admin", role: "ADMIN", user: { name: "Admin", email: "admin@example.invalid" } },
    { userId: "viewer", role: "VIEWER", user: { name: "Leserin", email: "viewer@example.invalid" } },
  ],
  grants: [{ userId: "viewer", permission: "READ" }],
  inheritedGrants: [],
  inheritedFrom: null,
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("page sharing", () => {
  it("searches members, shows role limits and saves the direct grants with their snapshot", async () => {
    const saved = Promise.withResolvers<Response>();
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json(shareData))
      .mockReturnValueOnce(saved.promise);
    vi.stubGlobal("fetch", fetchMock);
    render(<PageShareControl pageId="page" />);
    const trigger = screen.getByRole("button", { name: "Seite teilen" });
    trigger.focus();
    fireEvent.click(trigger);
    await screen.findByText("Testuser");
    expect(screen.getByText("Workspace-Administration · voller Zugriff")).toBeInTheDocument();
    expect(screen.getByLabelText("Zugriff für Leserin").querySelector('option[value="EDIT"]')).toBeDisabled();
    fireEvent.change(screen.getByRole("searchbox", { name: "Mitglieder suchen" }), { target: { value: "testuser" } });
    expect(screen.queryByText("Admin")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Zugriff für Testuser"), { target: { value: "READ" } });
    fireEvent.click(screen.getByRole("button", { name: "Speichern" }));
    expect(screen.getByRole("button", { name: "Speichert …" })).toBeDisabled();
    expect(JSON.parse(String(fetchMock.mock.calls[1][1].body))).toEqual({
      grants: [{ userId: "viewer", permission: "READ" }, { userId: "editor", permission: "READ" }],
      expectedGrants: shareData.grants,
    });
    saved.resolve(Response.json({ ok: true }));
    await screen.findByText("Freigaben gespeichert.");
    fireEvent.click(screen.getByRole("button", { name: "Freigaben schließen" }));
    expect(screen.getByRole("button", { name: "Seite teilen" })).toHaveFocus();
  });

  it("reports a conflict and reloads current grants instead of silently overwriting them", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json(shareData))
      .mockResolvedValueOnce(Response.json({ error: "Zwischenzeitlich geändert." }, { status: 409 }))
      .mockResolvedValueOnce(Response.json({ ...shareData, grants: [] }));
    vi.stubGlobal("fetch", fetchMock);
    render(<PageShareControl pageId="page" />);
    fireEvent.click(screen.getByRole("button", { name: "Seite teilen" }));
    await screen.findByText("Testuser");
    fireEvent.click(screen.getByRole("button", { name: "Speichern" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Zwischenzeitlich geändert.");
    fireEvent.click(screen.getByRole("button", { name: "Neu laden" }));
    await waitFor(() => expect(screen.getByLabelText("Zugriff für Leserin")).toHaveValue("NONE"));
  });

  it("explains inherited database access instead of presenting it as no access", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({
      ...shareData,
      inheritedFrom: { pageId: "database", title: "Projekte" },
      inheritedGrants: [{ userId: "editor", permission: "EDIT" }],
    })));
    render(<PageShareControl pageId="record" />);
    fireEvent.click(screen.getByRole("button", { name: "Seite teilen" }));
    expect(await screen.findByText("Datenbankfreigabe: Bearbeiten (ohne direkte Freigabe)")).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Keine direkte Freigabe" })).toBeInTheDocument();
  });
});
