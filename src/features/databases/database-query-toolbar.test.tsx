import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DatabaseQueryToolbar } from "./database-query-toolbar";
import { emptyQuery } from "./database-query";
const statusTodo = "00000000-0000-4000-8000-000000000001";
const statusDone = "00000000-0000-4000-8000-000000000002";
const tagDesign = "00000000-0000-4000-8000-000000000003";
const tagQa = "00000000-0000-4000-8000-000000000004";
const statusProperty = { id: "status", name: "Status", type: "STATUS", config: { groups: [{ id: "00000000-0000-4000-8000-000000000005", name: "In Arbeit", color: "blue", options: [{ id: statusTodo, name: "To-do", color: "gray" }, { id: statusDone, name: "Erledigt", color: "green" }] }] } };
const tagsProperty = { id: "tags", name: "Tags", type: "MULTI_SELECT", config: { options: [{ id: tagDesign, name: "Design", color: "purple" }, { id: tagQa, name: "QA", color: "blue" }] } };
const properties = [{ id: "title", name: "Titel", type: "TITLE", config: {} }, { id: "number", name: "Aufwand", type: "NUMBER", config: {} }, { id: "check", name: "Fertig", type: "CHECKBOX", config: {} }, statusProperty, tagsProperty];
const view = { id: "view", name: "Tabelle", type: "TABLE", revision: 0, config: { version: 1 } };
afterEach(cleanup);
describe("DatabaseQueryToolbar", () => {
  it("edits and applies a typed filter only after confirmation", async () => {
    const onSave = vi.fn().mockResolvedValue(true);
    render(<DatabaseQueryToolbar view={view} properties={properties} count={10} total={10} onSave={onSave} />);
    fireEvent.click(screen.getByRole("button", { name: "Filter" }));
    fireEvent.click(screen.getByRole("button", { name: "Bedingung" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Filterwert" }), { target: { value: "Projekt" } });
    expect(onSave).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Anwenden" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith({ version: 1, queryInvalid: false, query: { ...emptyQuery(), filter: { conjunction: "and", children: [{ propertyId: "title", operator: "contains", value: "Projekt" }] } } }));
  });

  it("edits status property, operator, value, conjunction, and nested groups", async () => {
    const onSave = vi.fn().mockResolvedValue(true);
    render(<DatabaseQueryToolbar view={view} properties={properties} count={3} total={10} onSave={onSave} />);
    fireEvent.click(screen.getByRole("button", { name: "Filter" }));
    fireEvent.click(screen.getByRole("button", { name: "Bedingung" }));
    fireEvent.click(screen.getByRole("button", { name: "Filter-Property" }));
    fireEvent.click(await screen.findByRole("option", { name: "Status" }));
    fireEvent.click(screen.getByRole("button", { name: "Filteroperator" }));
    fireEvent.click(await screen.findByRole("option", { name: "Ist nicht gleich" }));
    fireEvent.click(screen.getByRole("button", { name: "Filterwert" }));
    fireEvent.click(await screen.findByRole("option", { name: "Erledigt" }));
    fireEvent.click(screen.getByRole("button", { name: "Verknüpfung Ebene 0" }));
    fireEvent.click(await screen.findByRole("option", { name: "Eine Bedingung (ODER)" }));
    fireEvent.click(screen.getByRole("button", { name: "Gruppe" }));
    expect(screen.getByRole("button", { name: "Verknüpfung Ebene 1" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Anwenden" }));

    await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ query: expect.objectContaining({
      filter: { conjunction: "or", children: [{ propertyId: "status", operator: "neq", value: statusDone }, { conjunction: "or", children: [] }] },
    }) })));
  });

  it("selects multiple filter values without closing the listbox", async () => {
    const onSave = vi.fn().mockResolvedValue(true);
    const savedQuery = { ...emptyQuery(), filter: { conjunction: "and" as const, children: [{ propertyId: "tags", operator: "any", value: [tagDesign] }] } };
    render(<DatabaseQueryToolbar view={{ ...view, config: { version: 1, query: savedQuery } }} properties={properties} count={3} total={10} onSave={onSave} />);
    fireEvent.click(screen.getByRole("button", { name: "Filter" }));
    fireEvent.click(screen.getByRole("button", { name: "Filterwert" }));
    expect(await screen.findByRole("listbox", { name: "Filterwert Optionen" })).toHaveAttribute("aria-multiselectable", "true");
    const qaOption = await screen.findByRole("option", { name: "QA" });
    fireEvent.click(qaOption);
    expect(screen.getByRole("listbox", { name: "Filterwert Optionen" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Filterwert" })).toHaveTextContent("2 ausgewählt");
    fireEvent.keyDown(qaOption, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("listbox", { name: "Filterwert Optionen" })).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Anwenden" }));

    await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ query: expect.objectContaining({
      filter: { conjunction: "and", children: [{ propertyId: "tags", operator: "any", value: [tagDesign, tagQa] }] },
    }) })));
  });

  it("resets only the current filter and keeps the saved sort until apply", async () => {
    const onSave = vi.fn().mockResolvedValue(true);
    const savedQuery = { ...emptyQuery(), filter: { conjunction: "and" as const, children: [{ propertyId: "title", operator: "contains", value: "Draft" }] }, sorts: [{ propertyId: "number", direction: "desc" as const }] };
    render(<DatabaseQueryToolbar view={{ ...view, config: { version: 1, query: savedQuery } }} properties={properties} count={3} total={10} onSave={onSave} />);
    fireEvent.click(screen.getByRole("button", { name: "Filter" }));
    expect(screen.getByRole("textbox", { name: "Filterwert" })).toHaveValue("Draft");
    fireEvent.click(screen.getByRole("button", { name: "Zurücksetzen" }));
    expect(onSave).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Anwenden" }));

    await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ query: expect.objectContaining({
      filter: { conjunction: "and", children: [] }, sorts: [{ propertyId: "number", direction: "desc" }],
    }) })));
  });
  it("adds numeric sorting with persistent config", async () => {
    const onSave = vi.fn().mockResolvedValue(true);
    render(<DatabaseQueryToolbar view={view} properties={properties} count={3} total={10} onSave={onSave} />);
    fireEvent.click(screen.getByRole("button", { name: "Sortieren" }));
    fireEvent.click(screen.getByRole("button", { name: "Sortierung hinzufügen" }));
    fireEvent.click(screen.getByRole("button", { name: "Sortier-Property" }));
    fireEvent.click(await screen.findByRole("option", { name: "Aufwand" }));
    fireEvent.click(screen.getByRole("button", { name: "Sortierrichtung" }));
    fireEvent.click(await screen.findByRole("option", { name: "Absteigend" }));
    fireEvent.click(screen.getByRole("button", { name: "Anwenden" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ query: expect.objectContaining({ sorts: [{ propertyId: "number", direction: "desc" }] }) })));
  });

  it("changes sort priority and removes a persisted sort rule", async () => {
    const onSave = vi.fn().mockResolvedValue(true);
    const savedQuery = { ...emptyQuery(), sorts: [{ propertyId: "title", direction: "asc" as const }, { propertyId: "number", direction: "desc" as const }] };
    render(<DatabaseQueryToolbar view={{ ...view, config: { version: 1, query: savedQuery } }} properties={properties} count={3} total={10} onSave={onSave} />);
    fireEvent.click(screen.getByRole("button", { name: "Sortieren" }));
    fireEvent.click(screen.getAllByRole("button", { name: "Sortierung nach oben" })[1]);
    fireEvent.click(screen.getByRole("button", { name: "Anwenden" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ query: expect.objectContaining({
      sorts: [{ propertyId: "number", direction: "desc" }, { propertyId: "title", direction: "asc" }],
    }) })));

    fireEvent.click(screen.getByRole("button", { name: "Sortieren" }));
    fireEvent.click(screen.getAllByRole("button", { name: "Sortierung entfernen" })[0]);
    fireEvent.click(screen.getByRole("button", { name: "Anwenden" }));
    await waitFor(() => expect(onSave).toHaveBeenLastCalledWith(expect.objectContaining({ query: expect.objectContaining({
      sorts: [{ propertyId: "number", direction: "desc" }],
    }) })));
  });

  it("persists a reordered group sequence", async () => {
    const onSave = vi.fn().mockResolvedValue(true);
    const savedQuery = { ...emptyQuery(), groupBy: "status" };
    render(<DatabaseQueryToolbar view={{ ...view, config: { version: 1, query: savedQuery } }} properties={properties} count={3} total={10} onSave={onSave} />);
    fireEvent.click(screen.getByRole("button", { name: "Gruppieren" }));
    fireEvent.click(screen.getByRole("button", { name: "To-do nach unten" }));
    fireEvent.click(screen.getByRole("button", { name: "Anwenden" }));

    await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ query: expect.objectContaining({
      groupBy: "status", groupOrder: [statusDone, statusTodo, "unassigned"],
    }) })));
  });

  it("selects and persists a grouping property", async () => {
    const onSave = vi.fn().mockResolvedValue(true);
    render(<DatabaseQueryToolbar view={view} properties={properties} count={3} total={10} onSave={onSave} />);
    fireEvent.click(screen.getByRole("button", { name: "Gruppieren" }));
    fireEvent.click(screen.getByRole("button", { name: "Gruppierungs-Property" }));
    const checkboxGroup = await screen.findByRole("option", { name: "Fertig" });
    expect(checkboxGroup).toBeEnabled();
    fireEvent.click(checkboxGroup);
    await waitFor(() => expect(screen.getByRole("button", { name: "Gruppierungs-Property" })).toHaveTextContent("Fertig"));
    fireEvent.click(screen.getByRole("button", { name: "Anwenden" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ query: expect.objectContaining({ groupBy: "check" }) })));
  });

  it("removes a persisted grouping and its order on reset", async () => {
    const onSave = vi.fn().mockResolvedValue(true);
    const savedQuery = { ...emptyQuery(), groupBy: "status", collapsedGroups: [statusTodo], groupOrder: [statusDone, statusTodo, "unassigned"] };
    render(<DatabaseQueryToolbar view={{ ...view, config: { version: 1, query: savedQuery } }} properties={properties} count={3} total={10} onSave={onSave} />);
    fireEvent.click(screen.getByRole("button", { name: "Gruppieren" }));
    expect(screen.getByRole("button", { name: "Gruppierungs-Property" })).toHaveTextContent("Status");
    fireEvent.click(screen.getByRole("button", { name: "Zurücksetzen" }));
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Gruppierungs-Property" })).toHaveTextContent("Ohne Gruppierung");
    fireEvent.click(screen.getByRole("button", { name: "Anwenden" }));

    await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ query: expect.objectContaining({
      groupBy: null, collapsedGroups: [], groupOrder: [],
    }) })));
  });
});