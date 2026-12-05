import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DatabaseEmbedPreview } from "./database-embed-preview";
import { databaseUpdatedEvent } from "./database-events";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: import("react").ComponentProps<"a"> & { href: string }) => <a href={href} {...props}>{children}</a>,
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("DatabaseEmbedPreview", () => {
  it("falls back to the existing default view when another reference deletes the selected view", async () => {
    const database = { id: "fallback-db", pageId: "page", title: "Fallback", revision: 0, properties: [{ id: "title", name: "Titel", type: "TITLE", config: {}, position: 0, isTitle: true, revision: 0 }], records: [], views: [{ id: "default", name: "Tabelle", type: "TABLE", position: 0, revision: 0, config: { columnWidths: { title: 280 } } }] };
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ error: "Not found" }), { status: 404 })).mockResolvedValueOnce(new Response(JSON.stringify({ database })));
    vi.stubGlobal("fetch", fetchMock);
    render(<DatabaseEmbedPreview databaseId={database.id} viewId="deleted-view" />);
    expect(await screen.findByRole("link", { name: "Fallback" })).toHaveAttribute("href", "/page");
    expect(screen.getByRole("tab", { name: /Tabelle/ })).toHaveAttribute("aria-selected", "true");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("renders the selected table view as an interactive table and refreshes linked references", async () => {
    const database = {
      id: "database-id",
      pageId: "database-page",
      title: "Roadmap",
      revision: 0,
      properties: [{ id: "title", name: "Titel", type: "TITLE", config: {}, position: 0, isTitle: true, revision: 0 }],
      records: [{ id: "record-id", pageId: "record-page", title: "Erster Eintrag", position: 0, revision: 0, values: { title: "Erster Eintrag" } }],
      views: [
        { id: "default-view", name: "Standard", type: "TABLE", position: 0, revision: 0, config: { columnWidths: { title: 280 } } },
        { id: "linked-view", name: "Verknüpft", type: "TABLE", position: 1, revision: 0, config: { columnWidths: { title: 420 } } },
      ],
    };
    let currentDatabase = database;
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ database: currentDatabase }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }));
    vi.stubGlobal("fetch", fetchMock);

    render(<DatabaseEmbedPreview databaseId={database.id} viewId="linked-view" />);

    expect(await screen.findByRole("link", { name: "Roadmap" })).toHaveAttribute("href", "/database-page");
    expect(screen.getByRole("button", { name: "Neuer Eintrag" })).toBeInTheDocument();
    expect(screen.getByRole("separator", { name: "Breite der Spalte Titel ändern" })).toHaveAttribute("aria-valuenow", "420");
    expect(screen.getByRole("textbox", { name: "Titel: Erster Eintrag" })).toHaveValue("Erster Eintrag");

    currentDatabase = {
      ...database,
      records: [{ ...database.records[0], title: "Aktualisierter Eintrag", values: { title: "Aktualisierter Eintrag" } }],
    };
    window.dispatchEvent(new CustomEvent(databaseUpdatedEvent, { detail: database.id }));

    await waitFor(() => expect(screen.getByRole("textbox", { name: "Titel: Aktualisierter Eintrag" })).toHaveValue("Aktualisierter Eintrag"));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("refreshes every open reference to the same database", async () => {
    let currentDatabase = {
      id: "shared-database",
      pageId: "database-page",
      title: "Shared",
      revision: 0,
      properties: [{ id: "title", name: "Titel", type: "TITLE", config: {}, position: 0, isTitle: true, revision: 0 }],
      records: [{ id: "record-id", pageId: "record-page", title: "Vorher", position: 0, revision: 0, values: { title: "Vorher" } }],
      views: [{ id: "table-view", name: "Tabelle", type: "TABLE", position: 0, revision: 0, config: { columnWidths: { title: 280 } } }],
    };
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ database: currentDatabase }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }));
    vi.stubGlobal("fetch", fetchMock);
    render(
      <>
        <DatabaseEmbedPreview databaseId={currentDatabase.id} viewId="table-view" />
        <DatabaseEmbedPreview databaseId={currentDatabase.id} viewId="table-view" />
      </>,
    );
    await waitFor(() => expect(screen.getAllByRole("textbox", { name: "Titel: Vorher" })).toHaveLength(2));

    currentDatabase = {
      ...currentDatabase,
      records: [{ ...currentDatabase.records[0], title: "Nachher", values: { title: "Nachher" } }],
    };
    window.dispatchEvent(new CustomEvent(databaseUpdatedEvent, { detail: currentDatabase.id }));

    await waitFor(() => expect(screen.getAllByRole("textbox", { name: "Titel: Nachher" })).toHaveLength(2));
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("persists the selected view per embed and renders its Board without copying records", async () => {
    const database = {
      id: "shared-database",
      pageId: "database-page",
      title: "Shared",
      revision: 0,
      properties: [
        { id: "title", name: "Titel", type: "TITLE", config: {}, position: 0, isTitle: true, revision: 0 },
        { id: "status", name: "Status", type: "STATUS", config: { groups: [{ id: "group", name: "Offen", color: "gray", options: [{ id: "open", name: "Offen", color: "gray" }] }] }, position: 1, isTitle: false, revision: 0 },
      ],
      records: [{ id: "record", pageId: "record-page", title: "Eintrag", position: 0, revision: 0, values: { title: "Eintrag", status: "open" } }],
      views: [
        { id: "table-view", name: "Tabelle", type: "TABLE", position: 0, revision: 0, config: { columnWidths: { title: 280, status: 180 } } },
        { id: "board-view", name: "Board", type: "BOARD", position: 1, revision: 0, config: { version: 1, groupBy: "status", cardPropertyIds: [], cardOrder: {} } },
      ],
    };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ database }), { status: 200 })));
    const onViewChange = vi.fn();
    render(<DatabaseEmbedPreview databaseId={database.id} onViewChange={onViewChange} viewId="table-view" />);

    expect(await screen.findByRole("table")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: /Board/ }));

    await waitFor(() => expect(onViewChange).toHaveBeenCalledWith("board-view"));
    expect(await screen.findByRole("region", { name: "Board Board" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Eintrag" })).toHaveAttribute("href", "/record-page");
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });
});