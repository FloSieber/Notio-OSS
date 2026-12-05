import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DatabaseBoard } from "./database-board";

const statusProperty = {
  id: "status-property", name: "Status", type: "STATUS", position: 1, isTitle: false, revision: 0,
  config: { groups: [
    { id: "group-open", name: "Offen", color: "gray", options: [{ id: "status-open", name: "Offen", color: "gray" }] },
    { id: "group-doing", name: "In Arbeit", color: "blue", options: [{ id: "status-doing", name: "In Arbeit", color: "blue" }] },
  ] },
};
const priorityProperty = {
  id: "priority-property", name: "Priorität", type: "SELECT", position: 2, isTitle: false, revision: 0,
  config: { options: [{ id: "priority-high", name: "Hoch", color: "red" }] },
};
const view = {
  id: "board-view", name: "Board", type: "BOARD", position: 1, revision: 5,
  config: { version: 1, groupBy: statusProperty.id, cardPropertyIds: [priorityProperty.id], cardOrder: {} },
};
const records = [
  { id: "record-open", pageId: "page-open", title: "Offene Aufgabe", position: 0, revision: 2, values: { [statusProperty.id]: "status-open", [priorityProperty.id]: "priority-high" } },
  { id: "record-doing", pageId: "page-doing", title: "Lange laufende Aufgabe mit einem ausführlichen Titel", position: 1, revision: 3, values: { [statusProperty.id]: "status-doing" } },
  { id: "record-empty", pageId: "page-empty", title: "Noch ohne Status", position: 2, revision: 1, values: {} },
];

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("DatabaseBoard", () => {
  it("honors server sorting instead of stored manual order and retains the status picker", () => {
    const sortedView = { ...view, config: { ...view.config, cardOrder: { "status-open": [records[0].id] }, query: { version: 1, filter: { conjunction: "and", children: [] }, sorts: [{ propertyId: "title", direction: "asc" }], groupBy: null, collapsedGroups: [], groupOrder: [] } } };
    render(<DatabaseBoard view={sortedView} properties={[statusProperty]} records={[records[0]]} onCreate={vi.fn()} onMove={vi.fn()} onUpdateConfig={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Offene Aufgabe verschieben" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Status: Offene Aufgabe" })).not.toBeDisabled();
    expect(screen.getByText("Sortierung aktiv. Manuelle Kartenreihenfolge ist deaktiviert.")).toBeInTheDocument();
  });

  it("renders each status heading once with its count and keeps empty columns available", () => {
    render(<DatabaseBoard view={view} properties={[statusProperty]} records={[records[0]]} onCreate={vi.fn()} onMove={vi.fn()} onUpdateConfig={vi.fn()} />);
    for (const name of ["Offen", "In Arbeit", "Ohne Status"]) {
      const column = screen.getByRole("heading", { name }).closest("section")!;
      expect(within(column.querySelector("header")!).getAllByText(name)).toHaveLength(1);
      expect(within(column).getByText(name === "Offen" ? "1" : "0")).toBeInTheDocument();
      expect(within(column).getByRole("button", { name: `Karte zu ${name} hinzufügen` })).toBeInTheDocument();
      expect(column.querySelector(".database-board-card-list")).toBeInTheDocument();
    }
    expect(screen.queryByText("Keine Karten")).not.toBeInTheDocument();
  });

  it("groups the shared records by stable status IDs and shows unassigned values and configured card properties", () => {
    render(<DatabaseBoard view={view} properties={[{ id: "title-property", name: "Titel", type: "TITLE", position: 0, isTitle: true, revision: 0, config: {} }, statusProperty, priorityProperty]} records={records} onCreate={vi.fn()} onMove={vi.fn().mockResolvedValue(true)} onUpdateConfig={vi.fn().mockResolvedValue(true)} />);

    expect(screen.getByRole("heading", { name: "Offen" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "In Arbeit" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Ohne Status" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Offene Aufgabe" })).toHaveAttribute("href", "/page-open");
    expect(screen.getByText("Priorität")).toBeInTheDocument();
    expect(screen.getByText("Hoch")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Status: Noch ohne Status" })).toBeInTheDocument();
    expect(document.querySelectorAll(".database-board-card")).toHaveLength(3);
  });

  it("creates a card for its selected group through the transactional callback", async () => {
    const onCreate = vi.fn().mockResolvedValue(true);
    render(<DatabaseBoard view={view} properties={[statusProperty, priorityProperty]} records={[]} onCreate={onCreate} onMove={vi.fn().mockResolvedValue(true)} onUpdateConfig={vi.fn().mockResolvedValue(true)} />);
    fireEvent.click(screen.getByRole("button", { name: "Karte zu Offen hinzufügen" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Titel für Karte in Offen" }), { target: { value: "Neue Aufgabe" } });
    fireEvent.click(screen.getByRole("button", { name: "Erstellen" }));

    await waitFor(() => expect(onCreate).toHaveBeenCalledWith("status-open", "Neue Aufgabe"));
  });

  it("hides the grouping value by default and restores explicitly selected card properties", async () => {
    const onUpdateConfig = vi.fn().mockResolvedValue(true);
    const props = { view, properties: [statusProperty, priorityProperty], records: [records[0]], onCreate: vi.fn(), onMove: vi.fn(), onUpdateConfig };
    const { rerender, unmount } = render(<DatabaseBoard {...props} />);
    const card = screen.getByRole("article");
    expect(within(card).queryByText("Offen")).not.toBeInTheDocument();
    expect(within(card).getByText("Hoch")).toBeInTheDocument();
    expect(within(card).getByRole("button", { name: "Status: Offene Aufgabe" })).toHaveAttribute("title", "Status ändern");
    fireEvent.click(screen.getByRole("button", { name: "Board-Einstellungen" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Status" }));
    const configuredView = { ...view, config: { ...view.config, cardPropertyIds: [priorityProperty.id, statusProperty.id] } };
    await waitFor(() => expect(onUpdateConfig).toHaveBeenCalledWith(configuredView.config));
    rerender(<DatabaseBoard {...props} view={configuredView} />);
    expect(within(screen.getByRole("article")).getByText("Offen")).toHaveAttribute("data-color", "gray");
    fireEvent.click(screen.getByRole("checkbox", { name: "Status" }));
    await waitFor(() => expect(onUpdateConfig).toHaveBeenLastCalledWith(view.config));
    unmount();
    render(<DatabaseBoard {...props} view={configuredView} />);
    expect(within(screen.getByRole("article")).getByText("Offen")).toBeInTheDocument();
    expect(within(screen.getByRole("article")).getByText("Hoch")).toBeInTheDocument();
  });

  it("keeps the status picker open with feedback when a write fails", async () => {
    render(<DatabaseBoard view={view} properties={[statusProperty]} records={[records[2]]} onCreate={vi.fn()} onMove={vi.fn().mockResolvedValue(false)} onUpdateConfig={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Status: Noch ohne Status" }));
    fireEvent.click(await screen.findByRole("option", { name: "Offen" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("nicht gespeichert");
    expect(screen.getByRole("dialog", { name: "Status Optionen" })).toBeInTheDocument();
  });

  it("routes a pointer drag from the card handle to the target status column", async () => {
    const onMove = vi.fn().mockResolvedValue(true);
    const originalRect = HTMLElement.prototype.getBoundingClientRect;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const element = this as HTMLElement;
      const column = element.closest(".database-board-column");
      if (column) {
        const columns = [...document.querySelectorAll<HTMLElement>(".database-board-column")];
        const columnIndex = columns.indexOf(column as HTMLElement);
        const left = columnIndex * 300;
        if (element === column) return new DOMRect(left, 0, 272, 420);
        const card = element.closest(".database-board-card");
        if (card) {
          const cards = [...column.querySelectorAll<HTMLElement>(".database-board-card")];
          const cardIndex = cards.indexOf(card as HTMLElement);
          return new DOMRect(left + 8, 40 + cardIndex * 88, 256, 80);
        }
      }
      return originalRect.call(element);
    });
    render(<DatabaseBoard view={view} properties={[statusProperty]} records={[records[0]]} onCreate={vi.fn()} onMove={onMove} onUpdateConfig={vi.fn().mockResolvedValue(true)} />);
    const handle = screen.getByLabelText("Offene Aufgabe verschieben");
    fireEvent.pointerDown(handle, { pointerId: 17, pointerType: "mouse", isPrimary: true, button: 0, clientX: 20, clientY: 60 });
    fireEvent.pointerMove(handle, { pointerId: 17, pointerType: "mouse", isPrimary: true, button: 0, clientX: 38, clientY: 70 });
    fireEvent.pointerMove(handle, { pointerId: 17, pointerType: "mouse", isPrimary: true, button: 0, clientX: 390, clientY: 60 });
    await waitFor(() => expect(screen.getByRole("region", { name: "In Arbeit" })).toHaveAttribute("data-drop-active", "true"));
    fireEvent.pointerUp(handle, { pointerId: 17, pointerType: "mouse", isPrimary: true, button: 0, clientX: 390, clientY: 60 });

    await waitFor(() => expect(onMove).toHaveBeenCalledWith(records[0], "status-doing", null));
    await new Promise((resolve) => setTimeout(resolve, 60));
  });

  it("changes an unassigned status by keyboard-friendly Select/Status controls without drag", async () => {
    const onMove = vi.fn().mockResolvedValue(true);
    render(<DatabaseBoard view={view} properties={[statusProperty]} records={[records[2]]} onCreate={vi.fn()} onMove={onMove} onUpdateConfig={vi.fn().mockResolvedValue(true)} />);
    fireEvent.click(screen.getByRole("button", { name: "Status: Noch ohne Status" }));
    const dialog = await screen.findByRole("dialog", { name: "Status Optionen" });
    const search = screen.getByPlaceholderText("Suchen in Status");
    fireEvent.keyDown(search, { key: "ArrowDown" });
    fireEvent.keyDown(search, { key: "Enter" });

    await waitFor(() => expect(onMove).toHaveBeenCalledWith(records[2], "status-open"));
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
  });

  it("changes grouping per view without changing shared record properties", async () => {
    const onUpdateConfig = vi.fn().mockResolvedValue(true);
    render(<DatabaseBoard view={view} properties={[statusProperty, priorityProperty]} records={records} onCreate={vi.fn()} onMove={vi.fn().mockResolvedValue(true)} onUpdateConfig={onUpdateConfig} />);
    fireEvent.click(screen.getByRole("button", { name: "Board-Einstellungen" }));
    fireEvent.click(screen.getByRole("button", { name: "Priorität" }));

    await waitFor(() => expect(onUpdateConfig).toHaveBeenCalledWith({ ...view.config, groupBy: priorityProperty.id, cardOrder: {} }));
    expect(records[0].values[statusProperty.id]).toBe("status-open");
    expect(records[0].values[priorityProperty.id]).toBe("priority-high");
  });
});