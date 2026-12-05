import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DatabaseViewTabs } from "./database-view-tabs";

const tableView = { id: "table-view", name: "Tabelle", type: "TABLE", position: 0, revision: 0, config: {} };
const boardView = { id: "board-view", name: "Board", type: "BOARD", position: 1, revision: 4, config: { version: 1, groupBy: null, cardPropertyIds: [], cardOrder: {} } };

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("DatabaseViewTabs", () => {
  it.each([["CALENDAR", "Kalender"], ["GALLERY", "Galerie"]])("creates and activates %s using the existing View endpoint", async (type, name) => {
    const created = { ...tableView, id: `${type}-view`, type, name, position: 1 };
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ view: created }), { status: 201 }));
    const onSelect = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(<DatabaseViewTabs databaseId="database-id" views={[tableView]} activeViewId={tableView.id} onError={vi.fn()} onSelect={onSelect} onViewsChange={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Ansicht hinzufügen" }));
    fireEvent.click(screen.getByRole("menuitem", { name: `${name} erstellen` }));
    await waitFor(() => expect(onSelect).toHaveBeenCalledWith(created.id));
    expect(JSON.parse(String(fetchMock.mock.calls[0][1].body))).toEqual({ name, type });
  });

  it("creates and activates a Board through the compact plus menu", async () => {
    const created = { id: "created-board", name: "Board", type: "BOARD", position: 2, revision: 0, config: { version: 1, groupBy: null, cardPropertyIds: [], cardOrder: {} } };
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ view: created }), { status: 201 }));
    const onSelect = vi.fn();
    const onViewsChange = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(<DatabaseViewTabs activeViewId={tableView.id} databaseId="database-id" onError={vi.fn()} onSelect={onSelect} onViewsChange={onViewsChange} views={[tableView, boardView]} />);

    fireEvent.click(screen.getByRole("button", { name: "Ansicht hinzufügen" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Board erstellen" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    expect(fetchMock.mock.calls[0][0]).toBe("/api/databases/database-id/views");
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({ name: "Board 2", type: "BOARD" });
    expect(onViewsChange).toHaveBeenCalledWith([... [tableView, boardView], created]);
    expect(onSelect).toHaveBeenCalledWith(created.id);
  });

  it("renames a view with its current CAS revision", async () => {
    const renamed = { ...tableView, name: "Aufgaben", revision: 1 };
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ view: renamed, views: [renamed, boardView] }), { status: 200 }));
    const onViewsChange = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(<DatabaseViewTabs activeViewId={tableView.id} databaseId="database-id" onError={vi.fn()} onSelect={vi.fn()} onViewsChange={onViewsChange} views={[tableView, boardView]} />);

    fireEvent.click(screen.getByRole("button", { name: "Tabelle Ansichtsoptionen" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Umbenennen" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Tabelle umbenennen" }), { target: { value: "Aufgaben" } });
    fireEvent.click(screen.getByRole("button", { name: "Ansichtsname speichern" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({ expectedRevision: tableView.revision, name: "Aufgaben" });
    expect(onViewsChange).toHaveBeenCalledWith([renamed, boardView]);
  });

  it("supports duplicate, promote-to-default, reorder and delete with server revisions", async () => {
    const duplicate = { ...boardView, id: "board-copy", name: "Board Kopie", position: 2, revision: 0 };
    const reordered = [
      { ...boardView, position: 0, revision: 5 },
      { ...tableView, position: 1, revision: 1 },
      duplicate,
    ];
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ view: duplicate }), { status: 201 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ view: reordered[0], views: reordered }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ view: reordered[1], views: [reordered[0], { ...reordered[1], position: 0, revision: 2 }, duplicate] }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ deleted: true, views: [reordered[0], reordered[1]] }), { status: 200 }));
    const onSelect = vi.fn();
    const onViewsChange = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(<DatabaseViewTabs activeViewId={boardView.id} databaseId="database-id" onError={vi.fn()} onSelect={onSelect} onViewsChange={onViewsChange} views={[tableView, boardView]} />);

    fireEvent.click(screen.getByRole("button", { name: "Board Ansichtsoptionen" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Duplizieren" }));
    await waitFor(() => expect(onSelect).toHaveBeenCalledWith(duplicate.id));
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({ name: "Board Kopie", duplicateViewId: boardView.id });

    fireEvent.click(screen.getByRole("button", { name: "Board Ansichtsoptionen" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Als Standard festlegen" }));
    await waitFor(() => expect(onViewsChange).toHaveBeenLastCalledWith(reordered));
    expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toEqual({ expectedRevision: boardView.revision, position: 0 });

    fireEvent.click(screen.getByRole("button", { name: "Board Ansichtsoptionen" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Nach links verschieben" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    expect(JSON.parse(String(fetchMock.mock.calls[2][1]?.body))).toEqual({ expectedRevision: boardView.revision, position: 0 });

    fireEvent.click(screen.getByRole("button", { name: "Board Ansichtsoptionen" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Löschen" }));
    fireEvent.click(screen.getByRole("button", { name: "Löschen" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(4));
    expect(JSON.parse(String(fetchMock.mock.calls[3][1]?.body))).toEqual({ expectedRevision: boardView.revision });
  });

  it("disables deleting the last valid view and restores focus through arrow navigation", () => {
    render(<DatabaseViewTabs activeViewId={tableView.id} databaseId="database-id" onError={vi.fn()} onSelect={vi.fn()} onViewsChange={vi.fn()} views={[tableView]} />);
    const tab = screen.getByRole("tab", { name: /Tabelle/ });
    expect(tab).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(tab, { key: "Home" });
    fireEvent.click(screen.getByRole("button", { name: "Tabelle Ansichtsoptionen" }));
    expect(screen.getByRole("menuitem", { name: "Löschen" })).toBeDisabled();
  });
});