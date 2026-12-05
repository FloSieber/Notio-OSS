import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DatabaseRecordPropertyPanel, DatabaseTable } from "./database-table";
import { databaseUpdatedEvent } from "./database-events";
import { emptyQuery } from "./database-query";

const router = { refresh: vi.fn(), push: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe("DatabaseTable column sizing", () => {
  it("shows page sharing only for managers on standalone database pages", () => {
    const database = { id: "database-id", pageId: "database-page", title: "Projekte", revision: 0, properties: [], views: [], records: [] };
    const view = render(<DatabaseTable database={database} canManageGrants />);
    expect(screen.getByRole("button", { name: "Seite teilen" })).toBeInTheDocument();
    view.rerender(<DatabaseTable database={database} canManageGrants embedded />);
    expect(screen.queryByRole("button", { name: "Seite teilen" })).not.toBeInTheDocument();
    view.rerender(<DatabaseTable database={database} />);
    expect(screen.queryByRole("button", { name: "Seite teilen" })).not.toBeInTheDocument();
  });

  it("requires explicit confirmation before deleting property values", async () => {
    const title = { id: "title", name: "Titel", type: "TITLE", config: {}, position: 0, isTitle: true, revision: 0 };
    const notes = { id: "notes", name: "Notizen", type: "TEXT", config: {}, position: 1, isTitle: false, revision: 0 };
    const view = { id: "table", name: "Tabelle", type: "TABLE", position: 0, revision: 0, config: {} };
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ deleted: true }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    render(<DatabaseTable database={{ id: "database", pageId: "page", title: "QA", revision: 0, properties: [title, notes], views: [view], records: [] }} />);
    fireEvent.click(screen.getByRole("button", { name: "Notizen löschen" }));
    const dialog = screen.getByRole("dialog", { name: "Property löschen?" });
    expect(dialog).toHaveTextContent("alle zugehörigen Werte");
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Property löschen" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/databases/database/properties/notes", expect.objectContaining({ method: "DELETE" })));
  });

  it("keeps database deletion unavailable while a title change is unconfirmed", async () => {
    const database = { id: "database-id", pageId: "database-page", title: "Projekte", revision: 0, properties: [], views: [], records: [] };
    const response = Promise.withResolvers<Response>();
    vi.stubGlobal("fetch", vi.fn().mockReturnValue(response.promise));
    render(<DatabaseTable database={database} />);
    const title = screen.getByRole("textbox", { name: "Datenbanktitel" });
    const deleteButton = screen.getByRole("button", { name: "Datenbankseite in den Papierkorb verschieben" });
    fireEvent.change(title, { target: { value: "Neue Projekte" } });
    expect(deleteButton).toBeDisabled();
    fireEvent.blur(title);
    expect(deleteButton).toBeDisabled();
    response.resolve(new Response(JSON.stringify({ title: "Neue Projekte", revision: 1 }), { status: 200 }));
    await waitFor(() => expect(deleteButton).toBeEnabled());
  });

  it("moves only an editable standalone database page to the trash after confirmation", async () => {
    const database = { id: "database-id", pageId: "database-page", title: "Projekte", revision: 0, properties: [], views: [], records: [] };
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ deleted: true }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const view = render(<DatabaseTable database={database} />);

    fireEvent.click(screen.getByRole("button", { name: "Datenbankseite in den Papierkorb verschieben" }));
    expect(fetchMock).not.toHaveBeenCalled();
    const dialog = screen.getByRole("dialog", { name: "Datenbank in den Papierkorb verschieben?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Abbrechen" }));
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Datenbankseite in den Papierkorb verschieben" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Datenbank in den Papierkorb verschieben?" })).getByRole("button", { name: "In den Papierkorb" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/pages/database-page", { method: "DELETE" }));
    await waitFor(() => expect(router.push).toHaveBeenCalledWith("/"));
    expect(router.refresh).toHaveBeenCalled();

    view.rerender(<DatabaseTable database={database} readOnly />);
    expect(screen.getByRole("button", { name: "Datenbankseite in den Papierkorb verschieben" })).toBeDisabled();
    view.rerender(<DatabaseTable database={database} embedded />);
    expect(screen.queryByRole("button", { name: "Datenbankseite in den Papierkorb verschieben" })).not.toBeInTheDocument();
  });

  it("does not replace the selected View results with a late default-view server refresh", async () => {
    const title = { id: "title", name: "Titel", type: "TITLE", config: {}, position: 0, isTitle: true, revision: 0 };
    const table = { id: "late-table", name: "Tabelle", type: "TABLE", position: 0, revision: 0, config: { columnOrder: ["title"], columnWidths: { title: 280 } } };
    const board = { id: "late-board", name: "Board", type: "BOARD", position: 1, revision: 0, config: { version: 1, groupBy: null, cardPropertyIds: [], cardOrder: {} } };
    const tableRow = { id: "table-row", pageId: "table-page", title: "Nur Tabelle", position: 0, revision: 0, values: {} };
    const boardRow = { id: "board-row", pageId: "board-page", title: "Nur Board", position: 1, revision: 0, values: {} };
    const initial = { id: "late-refresh", pageId: "page", title: "QA", revision: 0, properties: [title], views: [table, board], records: [tableRow], queryViewId: table.id, filteredCount: 1, totalCount: 2 };
    const fetchMock = vi.fn(async (url: unknown) => { const boardSelected = String(url).includes(board.id); return new Response(JSON.stringify({ database: { ...initial, queryViewId: boardSelected ? board.id : table.id, records: [boardSelected ? boardRow : tableRow] } })); });
    vi.stubGlobal("fetch", fetchMock);
    const { rerender } = render(<DatabaseTable database={initial} />);
    fireEvent.click(screen.getByRole("tab", { name: "Board" }));
    expect(await screen.findByRole("link", { name: "Nur Board" })).toBeInTheDocument();
    rerender(<DatabaseTable database={{ ...initial, records: [tableRow] }} />);
    await waitFor(() => expect(fetchMock.mock.calls.filter(([url]) => String(url).includes(board.id)).length).toBeGreaterThanOrEqual(2));
    expect(screen.getByRole("link", { name: "Nur Board" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Nur Tabelle" })).not.toBeInTheDocument();
  });

  it("requeries after a record stops matching and restores it when the filter is removed", async () => {
    const title = { id: "title", name: "Titel", type: "TITLE", config: {}, position: 0, isTitle: true, revision: 0 };
    const check = { id: "check", name: "Fertig", type: "CHECKBOX", config: {}, position: 1, isTitle: false, revision: 0 };
    let stored = { id: "record", pageId: "record-page", title: "Erhalten", position: 0, revision: 0, values: { check: true } };
    let view = { id: "server-view", name: "Tabelle", type: "TABLE", position: 0, revision: 0, config: { version: 1, columnOrder: ["title", "check"], visiblePropertyIds: ["title", "check"], columnWidths: { title: 280, check: 180 }, query: { ...emptyQuery(), filter: { conjunction: "and" as const, children: [{ propertyId: "check", operator: "checked" }] } } } };
    const initial = { id: "requery-test", pageId: "page", title: "QA", revision: 0, properties: [title, check], views: [view], records: [stored], queryViewId: view.id, filteredCount: 1, totalCount: 1 };
    const fetchMock = vi.fn(async (url: unknown, init?: RequestInit) => {
      if (init?.method === "PATCH") {
        const body = JSON.parse(String(init.body));
        if (String(url).includes("/records/")) { stored = { ...stored, revision: 1, values: { check: body.value } }; return new Response(JSON.stringify({ revision: 1, value: body.value })); }
        view = { ...view, revision: 1, config: body.config };
        return new Response(JSON.stringify({ view }));
      }
      const matches = !view.config.query.filter.children.length || stored.values.check;
      return new Response(JSON.stringify({ database: { ...initial, views: [view], records: matches ? [stored] : [], filteredCount: matches ? 1 : 0 } }));
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<DatabaseTable database={initial} viewId={view.id} />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("checkbox", { name: "Fertig: Erhalten" }));
    await waitFor(() => expect(screen.queryByLabelText("Titel: Erhalten")).not.toBeInTheDocument());
    expect(stored.title).toBe("Erhalten");
    fireEvent.click(screen.getByRole("button", { name: "Filter" }));
    fireEvent.click(screen.getByRole("button", { name: "Zurücksetzen" }));
    fireEvent.click(screen.getByRole("button", { name: "Anwenden" }));
    expect(await screen.findByLabelText("Titel: Erhalten")).toHaveValue("Erhalten");
    expect(stored.revision).toBe(1);
  });

  it.each(["STATUS", "SELECT", "CHECKBOX"])("groups Table by %s with persistent collapse and group creation", async (type) => {
    const optionId = "00000000-0000-4000-8000-000000000002";
    const title = { id: "title", name: "Titel", type: "TITLE", config: {}, position: 0, isTitle: true, revision: 0 };
    const option = { id: optionId, name: "Offen", color: "blue" };
    const group = { id: "group", name: "Gruppe", type, config: type === "STATUS" ? { groups: [{ id: "00000000-0000-4000-8000-000000000003", name: "Offen", color: "blue", options: [option] }] } : type === "SELECT" ? { options: [option] } : {}, position: 1, isTitle: false, revision: 0 };
    const value = type === "CHECKBOX" ? true : optionId;
    const name = type === "CHECKBOX" ? "Aktiviert" : "Offen";
    const groupId = type === "CHECKBOX" ? "true" : optionId;
    const view = { id: "grouped-table", name: "Tabelle", type: "TABLE", position: 0, revision: 0, config: { version: 1, columnOrder: ["title", "group"], visiblePropertyIds: ["title", "group"], columnWidths: { title: 280, group: 180 }, query: { ...emptyQuery(), groupBy: "group" } } };
    const fetchMock = vi.fn(async (_url: unknown, init?: RequestInit) => { const body = JSON.parse(String(init?.body)); return new Response(JSON.stringify({ view: { ...view, config: body.config, revision: 1 } })); });
    vi.stubGlobal("fetch", fetchMock);
    render(<DatabaseTable database={{ id: `grouping-${type}`, pageId: "page", title: "QA", revision: 0, properties: [title, group], views: [view], records: [{ id: "record", pageId: "record-page", title: "Gruppiert", position: 0, revision: 0, values: { group: value } }] }} viewId={view.id} />);
    expect(screen.getByRole("button", { name: new RegExp(`^${name} 1$`) })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: "Ohne Wert 0" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: `Eintrag in ${name} erstellen` })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${name} 1$`) }));
    await waitFor(() => expect(screen.queryByLabelText("Titel: Gruppiert")).not.toBeInTheDocument());
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body)).config.query.collapsedGroups).toEqual([groupId]);
  });

  it("shares a Calendar date update with Table and Gallery without duplicating the Page", async () => {
    window.localStorage.removeItem("notio-oss:database-view:calendar-shared");
    const title = { id: "title", name: "Titel", type: "TITLE", config: {}, position: 0, isTitle: true, revision: 0 };
    const date = { id: "date", name: "Termin", type: "DATE", config: { includeTime: false }, position: 1, isTitle: false, revision: 0 };
    const record = { id: "record", pageId: "shared-page", title: "Gemeinsam", position: 0, revision: 3, values: {} };
    const table = { id: "table", name: "Tabelle", type: "TABLE", position: 0, revision: 0, config: { columnOrder: ["title", "date"], visiblePropertyIds: ["title", "date"], columnWidths: { title: 280, date: 180 } } };
    const calendar = { id: "calendar", name: "Kalender", type: "CALENDAR", position: 1, revision: 0, config: { version: 1, datePropertyId: "date" } };
    const gallery = { id: "gallery", name: "Galerie", type: "GALLERY", position: 2, revision: 0, config: { version: 1, imageSource: "none", cardSize: "medium", cardPropertyIds: ["date"] } };
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ revision: 4, value: "2028-02-29" })));
    vi.stubGlobal("fetch", fetchMock);
    render(<DatabaseTable database={{ id: "calendar-shared", pageId: "database-page", title: "QA", revision: 0, properties: [title, date], records: [record], views: [table, calendar, gallery] }} />);
    fireEvent.click(screen.getByRole("tab", { name: "Kalender" }));
    expect(screen.queryByText("Dieser Ansichtstyp wird nicht unterstützt.")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Datum ändern: Gemeinsam" }));
    fireEvent.change(screen.getByLabelText("Datum für Gemeinsam"), { target: { value: "2028-02-29" } });
    fireEvent.click(screen.getByRole("button", { name: "Speichern" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    expect(JSON.parse(String(fetchMock.mock.calls[0][1].body))).toEqual({ expectedRevision: 3, propertyId: "date", value: "2028-02-29" });
    await waitFor(() => expect(screen.queryByRole("button", { name: "Speichern" })).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole("tab", { name: /Tabelle/ }));
    expect(screen.getByLabelText("Termin: Gemeinsam")).toHaveValue("2028-02-29");
    fireEvent.click(screen.getByRole("tab", { name: "Galerie" }));
    expect(screen.queryByText("Dieser Ansichtstyp wird nicht unterstützt.")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Gemeinsam/ })).toHaveAttribute("href", "/shared-page");
    expect(screen.getByText("2028-02-29")).toBeInTheDocument();
  });

  it("renders a single title label and exposes property creation at the table header end", () => {
    const titleProperty = { id: "title-property", name: "Titel", type: "TITLE", config: {}, position: 0, isTitle: true, revision: 0 };
    const view = {
      id: "table-view", name: "Tabelle", type: "TABLE", position: 0, revision: 0,
      config: { version: 1, visiblePropertyIds: [titleProperty.id], columnOrder: [titleProperty.id], columnWidths: { [titleProperty.id]: 280 }, filters: [], sorts: [], groupBy: null },
    };
    render(<DatabaseTable database={{ id: "database-id", pageId: "database-page", title: "QA", revision: 0, properties: [titleProperty], views: [view], records: [] }} />);

    const titleHeader = screen.getByRole("columnheader", { name: /Titel/ });
    expect(titleHeader.querySelectorAll(".database-column-name")).toHaveLength(1);
    expect(titleHeader.querySelector(".database-column-type")).toBeNull();
    expect(screen.getByRole("button", { name: "Property hinzufügen" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Property-Name")).not.toBeInTheDocument();
  });

  it("switches between Table and Board while rendering the same database records", async () => {
    const titleProperty = { id: "title-property", name: "Titel", type: "TITLE", config: {}, position: 0, isTitle: true, revision: 0 };
    const statusProperty = {
      id: "status-property", name: "Status", type: "STATUS", position: 1, isTitle: false, revision: 0,
      config: { groups: [{ id: "group", name: "Offen", color: "gray", options: [{ id: "open", name: "Offen", color: "gray" }] }] },
    };
    const record = { id: "record-id", pageId: "record-page", title: "Gemeinsamer Eintrag", position: 0, revision: 0, values: { [titleProperty.id]: "Gemeinsamer Eintrag", [statusProperty.id]: "open" } };
    const tableView = {
      id: "table-view", name: "Tabelle", type: "TABLE", position: 0, revision: 0,
      config: { version: 1, visiblePropertyIds: [titleProperty.id, statusProperty.id], columnOrder: [titleProperty.id, statusProperty.id], columnWidths: { [titleProperty.id]: 280, [statusProperty.id]: 180 } },
    };
    const boardView = {
      id: "board-view", name: "Board", type: "BOARD", position: 1, revision: 0,
      config: { version: 1, groupBy: statusProperty.id, cardPropertyIds: [], cardOrder: {} },
    };
    render(<DatabaseTable database={{ id: "database-id", pageId: "database-page", title: "QA", revision: 0, properties: [titleProperty, statusProperty], views: [tableView, boardView], records: [record] }} />);

    expect(screen.getByRole("table")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: /Board/ }));
    expect(await screen.findByRole("region", { name: "Board Board" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Gemeinsamer Eintrag" })).toHaveAttribute("href", "/record-page");
    expect(screen.queryByRole("table")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: /Tabelle/ }));
    await waitFor(() => expect(screen.getByRole("table")).toBeInTheDocument());
    expect(screen.getByRole("textbox", { name: "Titel: Gemeinsamer Eintrag" })).toHaveValue("Gemeinsamer Eintrag");
  });

  it("creates and immediately activates a Board view", async () => {
    const titleProperty = { id: "title-property", name: "Titel", type: "TITLE", config: {}, position: 0, isTitle: true, revision: 0 };
    const tableView = {
      id: "table-view", name: "Tabelle", type: "TABLE", position: 0, revision: 0,
      config: { version: 1, visiblePropertyIds: [titleProperty.id], columnOrder: [titleProperty.id], columnWidths: { [titleProperty.id]: 280 } },
    };
    const createdView = { id: "board-view", name: "Board", type: "BOARD", position: 1, revision: 0, config: { version: 1, groupBy: null, cardPropertyIds: [], cardOrder: {} } };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ view: createdView }), { status: 201 })));
    render(<DatabaseTable database={{ id: "database-id", pageId: "database-page", title: "QA", revision: 0, properties: [titleProperty], views: [tableView], records: [] }} />);

    fireEvent.click(screen.getByRole("button", { name: "Ansicht hinzufügen" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Board erstellen" }));

    await waitFor(() => expect(screen.getByRole("tab", { name: "Board" })).toHaveAttribute("aria-selected", "true"));
    expect(screen.getByRole("region", { name: "Board Board" })).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("restores the full-page view after remount and remembers a promoted default", async () => {
    window.localStorage.removeItem("notio-oss:database-view:database-id");
    const titleProperty = { id: "title-property", name: "Titel", type: "TITLE", config: {}, position: 0, isTitle: true, revision: 0 };
    const tableView = {
      id: "table-view", name: "Tabelle", type: "TABLE", position: 0, revision: 0,
      config: { version: 1, visiblePropertyIds: [titleProperty.id], columnOrder: [titleProperty.id], columnWidths: { [titleProperty.id]: 280 } },
    };
    const boardView = { id: "board-view", name: "Board", type: "BOARD", position: 1, revision: 0, config: { version: 1, groupBy: null, cardPropertyIds: [], cardOrder: {} } };
    const database = { id: "database-id", pageId: "database-page", title: "QA", revision: 0, properties: [titleProperty], views: [tableView, boardView], records: [] };
    const promotedViews = [
      { ...boardView, position: 0, revision: 1 },
      { ...tableView, position: 1, revision: 1 },
    ];
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ view: promotedViews[0], views: promotedViews }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const firstMount = render(<DatabaseTable database={database} />);
    fireEvent.click(screen.getByRole("tab", { name: /Board/ }));
    expect(window.localStorage.getItem("notio-oss:database-view:database-id")).toBe("board-view");
    firstMount.unmount();

    render(<DatabaseTable database={database} />);
    await waitFor(() => expect(screen.getByRole("tab", { name: /Board/ })).toHaveAttribute("aria-selected", "true"));
    fireEvent.click(screen.getByRole("tab", { name: /Tabelle/ }));
    fireEvent.click(screen.getByRole("button", { name: "Board Ansichtsoptionen" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Als Standard festlegen" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    await waitFor(() => expect(window.localStorage.getItem("notio-oss:database-view:database-id")).toBe("board-view"));
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({ expectedRevision: 0, position: 0 });
  });

  it("clamps keyboard resizing to the 120px minimum and 800px maximum", async () => {
    const titleProperty = { id: "title-property", name: "Titel", type: "TITLE", config: {}, position: 0, isTitle: true, revision: 0 };
    const notesProperty = { id: "notes-property", name: "Notizen", type: "TEXT", config: {}, position: 1, isTitle: false, revision: 0 };
    const view = {
      id: "table-view", name: "Tabelle", type: "TABLE", position: 0, revision: 0,
      config: { version: 1, visiblePropertyIds: [titleProperty.id, notesProperty.id], columnOrder: [titleProperty.id, notesProperty.id], columnWidths: { [titleProperty.id]: 280, [notesProperty.id]: 180 }, filters: [], sorts: [], groupBy: null },
    };
    let revision = view.revision;
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { config: typeof view.config };
      revision += 1;
      return new Response(JSON.stringify({ view: { ...view, revision, config: body.config } }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<DatabaseTable database={{ id: "database-id", pageId: "database-page", title: "QA", revision: 0, properties: [titleProperty, notesProperty], views: [view], records: [] }} />);
    const handle = screen.getByRole("separator", { name: "Breite der Spalte Notizen ändern" });

    fireEvent.keyDown(handle, { key: "Home" });
    expect(handle).toHaveAttribute("aria-valuemin", "120");
    expect(handle).toHaveAttribute("aria-valuenow", "120");
    fireEvent.keyDown(handle, { key: "ArrowLeft" });
    expect(handle).toHaveAttribute("aria-valuenow", "120");
    fireEvent.keyDown(handle, { key: "End" });
    expect(handle).toHaveAttribute("aria-valuemax", "800");
    expect(handle).toHaveAttribute("aria-valuenow", "800");
    fireEvent.keyDown(handle, { key: "ArrowRight" });
    expect(handle).toHaveAttribute("aria-valuenow", "800");

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(4));
    const finalRequest = fetchMock.mock.calls.at(-1);
    expect(JSON.parse(String(finalRequest?.[1]?.body))).toMatchObject({ expectedRevision: 3, config: { columnWidths: { [notesProperty.id]: 800 } } });
  });

  it("creates a property from the table-end popover and focuses its new column", async () => {
    const titleProperty = { id: "title-property", name: "Titel", type: "TITLE", config: {}, position: 0, isTitle: true, revision: 0 };
    const createdProperty = { id: "estimate-property", name: "Aufwand", type: "NUMBER", config: { format: "number" }, position: 1, isTitle: false, revision: 0 };
    const view = {
      id: "table-view", name: "Tabelle", type: "TABLE", position: 0, revision: 0,
      config: { version: 1, visiblePropertyIds: [titleProperty.id], columnOrder: [titleProperty.id], columnWidths: { [titleProperty.id]: 280 }, filters: [], sorts: [], groupBy: null },
    };
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ property: createdProperty }), {
      status: 201,
      headers: { "Content-Type": "application/json" },
    }));
    vi.stubGlobal("fetch", fetchMock);
    render(<DatabaseTable database={{ id: "database-id", pageId: "database-page", title: "QA", revision: 0, properties: [titleProperty], views: [view], records: [] }} />);

    fireEvent.click(screen.getByRole("button", { name: "Property hinzufügen" }));
    fireEvent.change(screen.getByLabelText("Property-Name"), { target: { value: "Aufwand" } });
    fireEvent.click(screen.getByRole("button", { name: "Property-Typ" }));
    const typeList = await screen.findByRole("listbox", { name: "Property-Typ" });
    fireEvent.keyDown(typeList, { key: "ArrowDown" });
    fireEvent.keyDown(screen.getByRole("option", { name: "Zahl" }), { key: "Enter" });
    fireEvent.click(screen.getByRole("button", { name: "Hinzufügen" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toMatchObject({
      name: "Aufwand",
      type: "NUMBER",
      config: { format: "number" },
    });
    const newColumn = screen.getByRole("separator", { name: "Breite der Spalte Aufwand ändern" });
    expect(newColumn).toHaveAttribute("aria-valuenow", "180");
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Aufwand umbenennen" })));
  });

  it("opens property type choices in a themed portal and restores focus after Escape", async () => {
    const titleProperty = { id: "title-property", name: "Titel", type: "TITLE", config: {}, position: 0, isTitle: true, revision: 0 };
    const notesProperty = { id: "notes-property", name: "Notizen", type: "TEXT", config: {}, position: 1, isTitle: false, revision: 0 };
    const view = {
      id: "table-view", name: "Tabelle", type: "TABLE", position: 0, revision: 0,
      config: { version: 1, visiblePropertyIds: [titleProperty.id, notesProperty.id], columnOrder: [titleProperty.id, notesProperty.id], columnWidths: { [titleProperty.id]: 280, [notesProperty.id]: 180 } },
    };
    render(<DatabaseTable database={{ id: "database-id", pageId: "database-page", title: "QA", revision: 0, properties: [titleProperty, notesProperty], views: [view], records: [] }} />);

    const trigger = screen.getByRole("button", { name: "Notizen Typ" });
    fireEvent.click(trigger);
    const typeList = await screen.findByRole("listbox", { name: "Notizen Typ" });
    expect(typeList).toHaveClass("database-property-type-popover");
    const options = within(typeList).getAllByRole("option");
    expect(options).toHaveLength(9);
    expect(options[0]).toHaveFocus();
    fireEvent.keyDown(options[0], { key: "ArrowDown" });
    expect(options[1]).toHaveFocus();
    fireEvent.keyDown(options[1], { key: "Escape" });

    await waitFor(() => expect(screen.queryByRole("listbox", { name: "Notizen Typ" })).not.toBeInTheDocument());
    expect(trigger).toHaveFocus();
  });

  it("changes an existing property type through the keyboard picker with its current revision", async () => {
    const titleProperty = { id: "title-property", name: "Titel", type: "TITLE", config: {}, position: 0, isTitle: true, revision: 0 };
    const notesProperty = { id: "notes-property", name: "Notizen", type: "TEXT", config: {}, position: 1, isTitle: false, revision: 3 };
    const view = {
      id: "table-view", name: "Tabelle", type: "TABLE", position: 0, revision: 0,
      config: { version: 1, visiblePropertyIds: [titleProperty.id, notesProperty.id], columnOrder: [titleProperty.id, notesProperty.id], columnWidths: { [titleProperty.id]: 280, [notesProperty.id]: 180 } },
    };
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ property: { ...notesProperty, type: "NUMBER", config: { format: "number" }, revision: 4 } }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    render(<DatabaseTable database={{ id: "database-id", pageId: "database-page", title: "QA", revision: 0, properties: [titleProperty, notesProperty], views: [view], records: [] }} />);

    fireEvent.click(screen.getByRole("button", { name: "Notizen Typ" }));
    await screen.findByRole("listbox", { name: "Notizen Typ" });
    const selectedOption = screen.getByRole("option", { name: "Text" });
    expect(selectedOption).toHaveFocus();
    fireEvent.keyDown(selectedOption, { key: "ArrowDown" });
    const numberOption = screen.getByRole("option", { name: "Zahl" });
    expect(numberOption).toHaveFocus();
    fireEvent.keyDown(numberOption, { key: "Enter" });

    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    expect(fetchMock.mock.calls[0][0]).toBe("/api/databases/database-id/properties/notes-property");
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toMatchObject({
      type: "NUMBER",
      expectedRevision: 3,
      config: { format: "number" },
    });
    await waitFor(() => expect(screen.queryByRole("listbox", { name: "Notizen Typ" })).not.toBeInTheDocument());
  });

  it("persists keyboard width changes to the active view with its current revision", async () => {
    const titleProperty = { id: "title-property", name: "Titel", type: "TITLE", config: {}, position: 0, isTitle: true, revision: 0 };
    const notesProperty = { id: "notes-property", name: "Notizen", type: "TEXT", config: {}, position: 1, isTitle: false, revision: 0 };
    const view = {
      id: "table-view",
      name: "Tabelle",
      type: "TABLE",
      position: 0,
      revision: 4,
      config: {
        version: 1,
        visiblePropertyIds: [titleProperty.id, notesProperty.id],
        columnOrder: [titleProperty.id, notesProperty.id],
        columnWidths: { [titleProperty.id]: 280, [notesProperty.id]: 180 },
        filters: [],
        sorts: [],
        groupBy: null,
      },
    };
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { config: typeof view.config };
      return new Response(JSON.stringify({ view: { ...view, revision: view.revision + 1, config: body.config } }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<DatabaseTable database={{
      id: "database-id",
      pageId: "database-page",
      title: "QA",
      revision: 0,
      properties: [titleProperty, notesProperty],
      views: [view],
      records: [],
    }} />);

    const table = document.querySelector<HTMLTableElement>(".database-table");
    expect(table).toHaveStyle({ width: "504px" });
    fireEvent.keyDown(screen.getByRole("separator", { name: "Breite der Spalte Notizen ändern" }), { key: "ArrowRight" });
    expect(table).toHaveStyle({ width: "516px" });
    expect(document.querySelector('[data-property-id="title-property"]')).toHaveStyle({ width: "280px" });
    expect(document.querySelector('[data-property-id="notes-property"]')).toHaveStyle({ width: "192px" });

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [url, request] = fetchMock.mock.calls[0];
    expect(url).toBe(`/api/databases/database-id/views/${view.id}`);
    expect(JSON.parse(String(request?.body))).toMatchObject({
      expectedRevision: 4,
      config: { columnWidths: { [notesProperty.id]: 192 } },
    });
  });

  it("updates width during pointer drag and persists only the final width", async () => {
    const titleProperty = { id: "title-property", name: "Titel", type: "TITLE", config: {}, position: 0, isTitle: true, revision: 0 };
    const notesProperty = { id: "notes-property", name: "Notizen", type: "TEXT", config: {}, position: 1, isTitle: false, revision: 0 };
    const view = {
      id: "table-view",
      name: "Tabelle",
      type: "TABLE",
      position: 0,
      revision: 2,
      config: { version: 1, visiblePropertyIds: [titleProperty.id, notesProperty.id], columnOrder: [titleProperty.id, notesProperty.id], columnWidths: { [titleProperty.id]: 280, [notesProperty.id]: 180 }, filters: [], sorts: [], groupBy: null },
    };
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { config: typeof view.config };
      return new Response(JSON.stringify({ view: { ...view, revision: view.revision + 1, config: body.config } }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
    Object.defineProperty(HTMLElement.prototype, "setPointerCapture", { configurable: true, value: vi.fn() });

    render(<DatabaseTable database={{ id: "database-id", pageId: "database-page", title: "QA", revision: 0, properties: [titleProperty, notesProperty], views: [view], records: [] }} />);
    const handle = screen.getByRole("separator", { name: "Breite der Spalte Notizen ändern" });
    fireEvent.pointerDown(handle, { pointerId: 7, pointerType: "mouse", button: 0, clientX: 100 });
    fireEvent.pointerMove(handle, { pointerId: 7, clientX: 220 });
    expect(handle).toHaveAttribute("aria-valuenow", "300");
    fireEvent.pointerUp(handle, { pointerId: 7, clientX: 220 });

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [, request] = fetchMock.mock.calls[0];
    expect(JSON.parse(String(request?.body))).toMatchObject({ expectedRevision: 2, config: { columnWidths: { [notesProperty.id]: 300 } } });
  });

  it("resizes multiple columns independently across sequential view revisions", async () => {
    const titleProperty = { id: "title-property", name: "Titel", type: "TITLE", config: {}, position: 0, isTitle: true, revision: 0 };
    const notesProperty = { id: "notes-property", name: "Notizen", type: "TEXT", config: {}, position: 1, isTitle: false, revision: 0 };
    const phaseProperty = { id: "phase-property", name: "Phase", type: "STATUS", config: {}, position: 2, isTitle: false, revision: 0 };
    const view = {
      id: "table-view", name: "Tabelle", type: "TABLE", position: 0, revision: 5,
      config: { version: 1, visiblePropertyIds: [titleProperty.id, notesProperty.id, phaseProperty.id], columnOrder: [titleProperty.id, notesProperty.id, phaseProperty.id], columnWidths: { [titleProperty.id]: 280, [notesProperty.id]: 180, [phaseProperty.id]: 160 } },
    };
    let revision = view.revision;
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { config: typeof view.config };
      revision += 1;
      return new Response(JSON.stringify({ view: { ...view, revision, config: body.config } }), { status: 200 });
    });

    vi.stubGlobal("fetch", fetchMock);
    Object.defineProperty(HTMLElement.prototype, "setPointerCapture", { configurable: true, value: vi.fn() });
    render(<DatabaseTable database={{ id: "database-id", pageId: "database-page", title: "QA", revision: 0, properties: [titleProperty, notesProperty, phaseProperty], views: [view], records: [] }} />);

    const notesHandle = screen.getByRole("separator", { name: "Breite der Spalte Notizen ändern" });
    fireEvent.pointerDown(notesHandle, { pointerId: 11, pointerType: "mouse", button: 0, clientX: 100 });
    fireEvent.pointerMove(notesHandle, { pointerId: 11, clientX: 140 });
    fireEvent.pointerUp(notesHandle, { pointerId: 11, clientX: 140 });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    const phaseHandle = screen.getByRole("separator", { name: "Breite der Spalte Phase ändern" });
    fireEvent.keyDown(phaseHandle, { key: "ArrowLeft" });
    expect(notesHandle).toHaveAttribute("aria-valuenow", "220");
    expect(phaseHandle).toHaveAttribute("aria-valuenow", "148");
    expect(screen.getByRole("separator", { name: "Breite der Spalte Titel ändern" })).toHaveAttribute("aria-valuenow", "280");
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));

    const firstConfig = JSON.parse(String(fetchMock.mock.calls[0][1]?.body)).config;
    const secondRequest = fetchMock.mock.calls[1][1];
    expect(firstConfig.columnWidths).toMatchObject({ [titleProperty.id]: 280, [notesProperty.id]: 220, [phaseProperty.id]: 160 });
    expect(JSON.parse(String(secondRequest?.body))).toMatchObject({
      expectedRevision: 6,
      config: { columnWidths: { [titleProperty.id]: 280, [notesProperty.id]: 220, [phaseProperty.id]: 148 } },
    });
  });

  it("preserves rapid width changes while earlier view saves are in flight", async () => {
    const title = { id: "title-property", name: "Titel", type: "TITLE", config: {}, position: 0, isTitle: true, revision: 0 };
    const notes = { id: "notes-property", name: "Notizen", type: "TEXT", config: {}, position: 1, isTitle: false, revision: 0 };
    const phase = { id: "phase-property", name: "Phase", type: "STATUS", config: {}, position: 2, isTitle: false, revision: 0 };
    const view = {
      id: "table-view", name: "Tabelle", type: "TABLE", position: 0, revision: 5,
      config: { version: 1, visiblePropertyIds: [title.id, notes.id, phase.id], columnOrder: [title.id, notes.id, phase.id], columnWidths: { [title.id]: 280, [notes.id]: 180, [phase.id]: 160 } },
    };
    const responses = Array.from({ length: 3 }, () => Promise.withResolvers<Response>());
    const fetchMock = vi.fn<(url: RequestInfo | URL, init?: RequestInit) => Promise<Response>>();
    for (const response of responses) fetchMock.mockReturnValueOnce(response.promise);
    vi.stubGlobal("fetch", fetchMock);
    render(<DatabaseTable database={{ id: "database-id", pageId: "database-page", title: "QA", revision: 0, properties: [title, notes, phase], views: [view], records: [] }} />);

    const notesHandle = screen.getByRole("separator", { name: "Breite der Spalte Notizen ändern" });
    const phaseHandle = screen.getByRole("separator", { name: "Breite der Spalte Phase ändern" });
    fireEvent.keyDown(notesHandle, { key: "ArrowRight" });
    fireEvent.keyDown(notesHandle, { key: "ArrowRight" });
    fireEvent.keyDown(phaseHandle, { key: "ArrowLeft" });
    expect(notesHandle).toHaveAttribute("aria-valuenow", "204");
    expect(phaseHandle).toHaveAttribute("aria-valuenow", "148");
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    for (let index = 0; index < responses.length; index += 1) {
      const request = JSON.parse(String(fetchMock.mock.calls[index][1]?.body));
      expect(request.expectedRevision).toBe(5 + index);
      await act(async () => {
        responses[index].resolve(new Response(JSON.stringify({ view: { ...view, revision: 6 + index, config: request.config } }), { status: 200 }));
        await responses[index].promise;
      });
      if (index < responses.length - 1) await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(index + 2));
      expect(notesHandle).toHaveAttribute("aria-valuenow", "204");
      expect(phaseHandle).toHaveAttribute("aria-valuenow", "148");
    }
    expect(JSON.parse(String(fetchMock.mock.calls[2][1]?.body)).config.columnWidths).toMatchObject({
      [title.id]: 280, [notes.id]: 204, [phase.id]: 148,
    });
  });

  it("keeps an active pointer resize visible when an earlier save completes", async () => {
    const title = { id: "title", name: "Titel", type: "TITLE", config: {}, position: 0, isTitle: true, revision: 0 };
    const notes = { id: "notes", name: "Notizen", type: "TEXT", config: {}, position: 1, isTitle: false, revision: 0 };
    const view = { id: "table", name: "Tabelle", type: "TABLE", position: 0, revision: 2, config: { columnOrder: [title.id, notes.id], columnWidths: { [title.id]: 280, [notes.id]: 180 } } };
    const first = Promise.withResolvers<Response>();
    const second = Promise.withResolvers<Response>();
    const fetchMock = vi.fn<(url: RequestInfo | URL, init?: RequestInit) => Promise<Response>>()
      .mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    vi.stubGlobal("fetch", fetchMock);
    Object.defineProperty(HTMLElement.prototype, "setPointerCapture", { configurable: true, value: vi.fn() });
    render(<DatabaseTable database={{ id: "drag-while-saving", pageId: "page", title: "QA", revision: 0, properties: [title, notes], views: [view], records: [] }} />);

    fireEvent.keyDown(screen.getByRole("separator", { name: "Breite der Spalte Titel ändern" }), { key: "ArrowRight" });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const notesHandle = screen.getByRole("separator", { name: "Breite der Spalte Notizen ändern" });
    fireEvent.pointerDown(notesHandle, { pointerId: 21, pointerType: "mouse", button: 0, clientX: 100 });
    fireEvent.pointerMove(notesHandle, { pointerId: 21, clientX: 130 });
    expect(notesHandle).toHaveAttribute("aria-valuenow", "210");
    const firstRequest = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    await act(async () => {
      first.resolve(new Response(JSON.stringify({ view: { ...view, revision: 3, config: firstRequest.config } }), { status: 200 }));
      await first.promise;
    });
    expect(notesHandle).toHaveAttribute("aria-valuenow", "210");
    fireEvent.pointerUp(notesHandle, { pointerId: 21, clientX: 130 });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    const secondRequest = JSON.parse(String(fetchMock.mock.calls[1][1]?.body));
    expect(secondRequest).toMatchObject({ expectedRevision: 3, config: { columnWidths: { title: 292, notes: 210 } } });
    await act(async () => {
      second.resolve(new Response(JSON.stringify({ view: { ...view, revision: 4, config: secondRequest.config } }), { status: 200 }));
      await second.promise;
    });
  });

  it("keeps queued width saves bound to their original view when switching views", async () => {
    const title = { id: "title", name: "Titel", type: "TITLE", config: {}, position: 0, isTitle: true, revision: 0 };
    const first = { id: "first", name: "Erste", type: "TABLE", position: 0, revision: 2, config: { columnOrder: [title.id], columnWidths: { [title.id]: 280 } } };
    const second = { id: "second", name: "Zweite", type: "TABLE", position: 1, revision: 7, config: { columnOrder: [title.id], columnWidths: { [title.id]: 320 } } };
    const responses = Array.from({ length: 3 }, () => Promise.withResolvers<Response>());
    const fetchMock = vi.fn<(url: RequestInfo | URL, init?: RequestInit) => Promise<Response>>();
    for (const response of responses) fetchMock.mockReturnValueOnce(response.promise);
    vi.stubGlobal("fetch", fetchMock);
    render(<DatabaseTable database={{ id: "view-switch", pageId: "page", title: "QA", revision: 0, properties: [title], views: [first, second], records: [] }} />);

    fireEvent.keyDown(screen.getByRole("separator", { name: "Breite der Spalte Titel ändern" }), { key: "ArrowRight" });
    fireEvent.keyDown(screen.getByRole("separator", { name: "Breite der Spalte Titel ändern" }), { key: "ArrowRight" });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("tab", { name: "Zweite" }));
    const handle = screen.getByRole("separator", { name: "Breite der Spalte Titel ändern" });
    expect(handle).toHaveAttribute("aria-valuenow", "320");
    fireEvent.keyDown(handle, { key: "ArrowLeft" });
    expect(handle).toHaveAttribute("aria-valuenow", "308");

    const expected = [
      { view: first, revision: 3, url: "/api/databases/view-switch/views/first", expectedRevision: 2 },
      { view: first, revision: 4, url: "/api/databases/view-switch/views/first", expectedRevision: 3 },
      { view: second, revision: 8, url: "/api/databases/view-switch/views/second", expectedRevision: 7 },
    ];
    for (let index = 0; index < responses.length; index += 1) {
      expect(fetchMock.mock.calls[index][0]).toBe(expected[index].url);
      const request = JSON.parse(String(fetchMock.mock.calls[index][1]?.body));
      expect(request.expectedRevision).toBe(expected[index].expectedRevision);
      await act(async () => {
        responses[index].resolve(new Response(JSON.stringify({ view: { ...expected[index].view, revision: expected[index].revision, config: request.config } }), { status: 200 }));
        await responses[index].promise;
      });
      if (index < responses.length - 1) await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(index + 2));
      expect(handle).toHaveAttribute("aria-valuenow", "308");
    }
    fireEvent.click(screen.getByRole("tab", { name: /^Erste/ }));
    expect(screen.getByRole("separator", { name: "Breite der Spalte Titel ändern" })).toHaveAttribute("aria-valuenow", "304");
  });

  it("cancels a pointer drag when switching views without saving it to another view", () => {
    const title = { id: "title", name: "Titel", type: "TITLE", config: {}, position: 0, isTitle: true, revision: 0 };
    const first = { id: "first", name: "Erste", type: "TABLE", position: 0, revision: 2, config: { columnOrder: [title.id], columnWidths: { [title.id]: 280 } } };
    const second = { id: "second", name: "Zweite", type: "TABLE", position: 1, revision: 7, config: { columnOrder: [title.id], columnWidths: { [title.id]: 320 } } };
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    Object.defineProperty(HTMLElement.prototype, "setPointerCapture", { configurable: true, value: vi.fn() });
    render(<DatabaseTable database={{ id: "drag-switch", pageId: "page", title: "QA", revision: 0, properties: [title], views: [first, second], records: [] }} />);
    const handle = screen.getByRole("separator", { name: "Breite der Spalte Titel ändern" });
    fireEvent.pointerDown(handle, { pointerId: 31, pointerType: "mouse", button: 0, clientX: 100 });
    fireEvent.pointerMove(handle, { pointerId: 31, clientX: 140 });
    expect(handle).toHaveAttribute("aria-valuenow", "320");
    fireEvent.click(screen.getByRole("tab", { name: "Zweite" }));
    fireEvent.pointerUp(handle, { pointerId: 31, clientX: 140 });
    expect(screen.getByRole("separator", { name: "Breite der Spalte Titel ändern" })).toHaveAttribute("aria-valuenow", "320");
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("tab", { name: /^Erste/ }));
    expect(screen.getByRole("separator", { name: "Breite der Spalte Titel ändern" })).toHaveAttribute("aria-valuenow", "280");
  });

  it("reports a failed save, cancels dependent queued changes and permits a later retry", async () => {
    const title = { id: "title", name: "Titel", type: "TITLE", config: {}, position: 0, isTitle: true, revision: 0 };
    const notes = { id: "notes", name: "Notizen", type: "TEXT", config: {}, position: 1, isTitle: false, revision: 0 };
    const view = { id: "table", name: "Tabelle", type: "TABLE", position: 0, revision: 2, config: { columnOrder: [title.id, notes.id], columnWidths: { [title.id]: 280, [notes.id]: 180 } } };
    const first = Promise.withResolvers<Response>();
    const fetchMock = vi.fn<(url: RequestInfo | URL, init?: RequestInit) => Promise<Response>>()
      .mockReturnValueOnce(first.promise)
      .mockImplementationOnce(async (...args) => {
        const request = JSON.parse(String(args[1]?.body));
        return new Response(JSON.stringify({ view: { ...view, revision: 3, config: request.config } }), { status: 200 });
      });
    vi.stubGlobal("fetch", fetchMock);
    render(<DatabaseTable database={{ id: "failed-resize", pageId: "page", title: "QA", revision: 0, properties: [title, notes], views: [view], records: [] }} />);
    const titleHandle = screen.getByRole("separator", { name: "Breite der Spalte Titel ändern" });
    const notesHandle = screen.getByRole("separator", { name: "Breite der Spalte Notizen ändern" });
    fireEvent.keyDown(titleHandle, { key: "ArrowRight" });
    fireEvent.keyDown(notesHandle, { key: "ArrowRight" });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await act(async () => {
      first.resolve(new Response(JSON.stringify({ error: "Konflikt" }), { status: 409 }));
      await first.promise;
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("Konflikt");
    await waitFor(() => {
      expect(titleHandle).toHaveAttribute("aria-valuenow", "280");
      expect(notesHandle).toHaveAttribute("aria-valuenow", "180");
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(notesHandle, { key: "ArrowRight" });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toMatchObject({
      expectedRevision: 2, config: { columnWidths: { title: 280, notes: 192 } },
    });
  });

  it("falls back to window pointer events when native pointer capture rejects the pointer id", async () => {
    const titleProperty = { id: "title-property", name: "Titel", type: "TITLE", config: {}, position: 0, isTitle: true, revision: 0 };
    const notesProperty = { id: "notes-property", name: "Notizen", type: "TEXT", config: {}, position: 1, isTitle: false, revision: 0 };
    const view = {
      id: "table-view", name: "Tabelle", type: "TABLE", position: 0, revision: 1,
      config: { version: 1, visiblePropertyIds: [titleProperty.id, notesProperty.id], columnOrder: [titleProperty.id, notesProperty.id], columnWidths: { [titleProperty.id]: 280, [notesProperty.id]: 180 }, filters: [], sorts: [], groupBy: null },
    };
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { config: typeof view.config };
      return new Response(JSON.stringify({ view: { ...view, revision: view.revision + 1, config: body.config } }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
    Object.defineProperty(HTMLElement.prototype, "setPointerCapture", { configurable: true, value: () => { throw new DOMException("No active pointer", "NotFoundError"); } });

    render(<DatabaseTable database={{ id: "database-id", pageId: "database-page", title: "QA", revision: 0, properties: [titleProperty, notesProperty], views: [view], records: [] }} />);
    const handle = screen.getByRole("separator", { name: "Breite der Spalte Notizen ändern" });
    fireEvent.pointerDown(handle, { pointerId: 15, pointerType: "mouse", button: 0, clientX: 100 });
    fireEvent.pointerMove(window, { pointerId: 15, clientX: 160 });
    expect(handle).toHaveAttribute("aria-valuenow", "240");
    fireEvent.pointerUp(window, { pointerId: 15, clientX: 160 });

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [, request] = fetchMock.mock.calls[0];
    expect(JSON.parse(String(request?.body))).toMatchObject({ expectedRevision: 1, config: { columnWidths: { [notesProperty.id]: 240 } } });
  });

  it("rolls a cancelled pointer resize back without saving", async () => {
    const titleProperty = { id: "title-property", name: "Titel", type: "TITLE", config: {}, position: 0, isTitle: true, revision: 0 };
    const notesProperty = { id: "notes-property", name: "Notizen", type: "TEXT", config: {}, position: 1, isTitle: false, revision: 0 };
    const view = {
      id: "table-view", name: "Tabelle", type: "TABLE", position: 0, revision: 0,
      config: { version: 1, visiblePropertyIds: [titleProperty.id, notesProperty.id], columnOrder: [titleProperty.id, notesProperty.id], columnWidths: { [titleProperty.id]: 280, [notesProperty.id]: 180 }, filters: [], sorts: [], groupBy: null },
    };
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    Object.defineProperty(HTMLElement.prototype, "setPointerCapture", { configurable: true, value: vi.fn() });
    render(<DatabaseTable database={{ id: "database-id", pageId: "database-page", title: "QA", revision: 0, properties: [titleProperty, notesProperty], views: [view], records: [] }} />);
    const handle = screen.getByRole("separator", { name: "Breite der Spalte Notizen ändern" });
    fireEvent.pointerDown(handle, { pointerId: 8, pointerType: "touch", button: 0, clientX: 100 });
    fireEvent.pointerMove(handle, { pointerId: 8, clientX: 260 });
    expect(handle).toHaveAttribute("aria-valuenow", "340");
    fireEvent.pointerCancel(handle, { pointerId: 8, clientX: 260 });
    expect(handle).toHaveAttribute("aria-valuenow", "180");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("uses Escape to cancel an active resize and restore the initial width", async () => {
    const titleProperty = { id: "title-property", name: "Titel", type: "TITLE", config: {}, position: 0, isTitle: true, revision: 0 };
    const notesProperty = { id: "notes-property", name: "Notizen", type: "TEXT", config: {}, position: 1, isTitle: false, revision: 0 };
    const view = {
      id: "table-view", name: "Tabelle", type: "TABLE", position: 0, revision: 0,
      config: { version: 1, visiblePropertyIds: [titleProperty.id, notesProperty.id], columnOrder: [titleProperty.id, notesProperty.id], columnWidths: { [titleProperty.id]: 280, [notesProperty.id]: 180 }, filters: [], sorts: [], groupBy: null },
    };
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    Object.defineProperty(HTMLElement.prototype, "setPointerCapture", { configurable: true, value: vi.fn() });
    render(<DatabaseTable database={{ id: "database-id", pageId: "database-page", title: "QA", revision: 0, properties: [titleProperty, notesProperty], views: [view], records: [] }} />);
    const handle = screen.getByRole("separator", { name: "Breite der Spalte Notizen ändern" });
    fireEvent.pointerDown(handle, { pointerId: 9, pointerType: "mouse", button: 0, clientX: 100 });
    fireEvent.pointerMove(handle, { pointerId: 9, clientX: 240 });
    expect(handle).toHaveAttribute("aria-valuenow", "320");
    fireEvent.keyDown(handle, { key: "Escape" });
    expect(handle).toHaveAttribute("aria-valuenow", "180");
    expect(screen.getByRole("table").parentElement).toHaveAttribute("data-resizing", "false");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("DatabaseRecordPropertyPanel revisions", () => {
  it("does not use the property revision for the next record value save", async () => {
    const statusProperty = {
      id: "status-property",
      name: "Status",
      type: "STATUS",
      config: {
        groups: [{
          id: "group-1",
          name: "Nicht begonnen",
          color: "gray",
          options: [{ id: "option-1", name: "Nicht begonnen", color: "gray" }],
        }],
      },
      position: 1,
      isTitle: false,
      revision: 3,
    };
    const onRevisionChange = vi.fn();
    const dispatchSpy = vi.spyOn(window, "dispatchEvent");
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { config?: unknown; expectedRevision?: number };
      if (String(input).includes("/properties/")) {
        return new Response(JSON.stringify({ property: { ...statusProperty, config: body.config, revision: 4 } }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ revision: 11, value: "option-1" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<DatabaseRecordPropertyPanel
      databaseId="database-id"
      databasePageId="database-page"
      databaseTitle="QA"
      recordId="record-id"
      recordRevision={10}
      onRevisionChange={onRevisionChange}
      title="QA record"
      properties={[statusProperty]}
      initialValues={{}}
    />);

    fireEvent.click(screen.getByRole("button", { name: "Status: QA record" }));
    fireEvent.click(await screen.findByRole("button", { name: "Optionen verwalten" }));
    fireEvent.change(await screen.findByRole("textbox", { name: "Gruppe Nicht begonnen umbenennen" }), {
      target: { value: "Bereit" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Speichern" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(onRevisionChange).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("option", { name: "Nicht begonnen" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    const recordRequest = fetchMock.mock.calls[1];
    expect(recordRequest[0]).toBe("/api/databases/database-id/records/record-id");
    expect(JSON.parse(String(recordRequest[1]?.body))).toMatchObject({ expectedRevision: 10, propertyId: statusProperty.id });
    expect(onRevisionChange).toHaveBeenCalledExactlyOnceWith(11);
    expect(dispatchSpy.mock.calls.filter(([event]) => event instanceof CustomEvent && event.type === databaseUpdatedEvent))
      .toHaveLength(2);
  });
});
