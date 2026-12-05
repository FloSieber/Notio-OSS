import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DatabaseRelationPopover, DatabaseRelationSettings } from "./database-relation-popover";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const property = {
  id: "relation-property",
  name: "Projekt",
  relation: { targetDatabaseId: "target-database", targetDatabaseTitle: "Projekte", isMultiple: true },
};
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("DatabaseRelationPopover", () => {
  it("loads a bounded search page, opens linked pages and persists multiple IDs with CAS", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({ records: [{ recordId: "record-1", pageId: "page-1", title: "Projekt Eins", linked: true }], nextOffset: 20 }))
      .mockResolvedValueOnce(response({ revision: 5, affectedDatabaseId: "target-database" }));
    vi.stubGlobal("fetch", fetchMock);
    const onChange = vi.fn();
    render(<DatabaseRelationPopover databaseId="source-database" recordId="source-record" expectedRevision={4} rowTitle="Aufgabe" property={property} value={[]} onChange={onChange} />);

    fireEvent.click(screen.getByRole("button", { name: "Projekt: Aufgabe verknüpfte Seiten" }));
    const dialog = await screen.findByRole("dialog", { name: "Projekt verknüpfte Seiten" });
    const search = within(dialog).getByRole("textbox", { name: "Seiten suchen" });
    await waitFor(() => expect(search).toHaveFocus());
    expect(fetchMock.mock.calls[0][0]).toContain("recordId=source-record");
    expect(within(dialog).getByRole("option", { name: "Projekt Eins" })).toHaveAttribute("aria-selected", "false");

    fireEvent.click(within(dialog).getByRole("option", { name: "Projekt Eins" }));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith([{ recordId: "record-1", pageId: "page-1", title: "Projekt Eins" }], 5, "target-database"));
    expect(fetchMock.mock.calls[1][1]).toMatchObject({ method: "PUT" });
    expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toEqual({ recordId: "source-record", expectedRevision: 4, targetRecordIds: ["record-1"] });
    expect(screen.getByRole("link", { name: "Projekt Eins" })).toHaveAttribute("href", "/page-1");
    expect(screen.getByRole("dialog", { name: "Projekt verknüpfte Seiten" })).toBeInTheDocument();
  });

  it("paginates search results and reports server errors without losing current links", async () => {
    const firstPage = Array.from({ length: 20 }, (_, index) => ({ recordId: `record-${index}`, pageId: `page-${index}`, title: `Projekt ${index}`, linked: false }));
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({ records: firstPage, nextOffset: 20 }))
      .mockResolvedValueOnce(response({ records: [{ recordId: "record-20", pageId: "page-20", title: "Projekt 20", linked: false }], nextOffset: null }))
      .mockResolvedValueOnce(response({ error: "Datensatz wurde zwischenzeitlich geändert." }, 409));
    vi.stubGlobal("fetch", fetchMock);
    const onChange = vi.fn();
    render(<DatabaseRelationPopover databaseId="source-database" recordId="source-record" expectedRevision={4} rowTitle="Aufgabe" property={property} value={[{ recordId: "existing", pageId: "existing-page", title: "Bisheriges Projekt" }]} onChange={onChange} />);

    fireEvent.click(screen.getByRole("button", { name: "Projekt: Aufgabe verknüpfte Seiten" }));
    const dialog = await screen.findByRole("dialog", { name: "Projekt verknüpfte Seiten" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Weitere Ergebnisse" }));
    expect(await within(dialog).findByRole("option", { name: "Projekt 20" })).toBeInTheDocument();
    expect(fetchMock.mock.calls[1][0]).toContain("offset=20");

    fireEvent.click(within(dialog).getByRole("option", { name: "Projekt 20" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Datensatz wurde zwischenzeitlich geändert.");
    expect(screen.getByRole("link", { name: "Bisheriges Projekt" })).toHaveAttribute("href", "/existing-page");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("enables, renames and disables the reciprocal property through its CAS endpoint", async () => {
    const initialProperty = {
      id: "relation-property",
      name: "Projekt",
      revision: 3,
      relation: {
        targetDatabaseId: "target-database",
        targetDatabaseTitle: "Projekte",
        isMultiple: true,
        reciprocalMultiple: true,
        reciprocalPropertyId: null as string | null,
        reciprocalPropertyName: null as string | null,
      },
    };
    const updatedProperty = { ...initialProperty, revision: 4, relation: { ...initialProperty.relation, reciprocalMultiple: false, reciprocalPropertyId: "reverse-property", reciprocalPropertyName: "Aufgaben" } };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({ sourceProperty: updatedProperty, targetProperty: { id: "reverse-property" }, affectedDatabaseId: "target-database" }))
      .mockResolvedValueOnce(response({ sourceProperty: { ...updatedProperty, revision: 5, relation: { ...updatedProperty.relation, reciprocalMultiple: true, reciprocalPropertyId: null, reciprocalPropertyName: null } }, targetProperty: null, affectedDatabaseId: "target-database" }));
    vi.stubGlobal("fetch", fetchMock);
    const onUpdated = vi.fn();
    const view = (property: typeof initialProperty) => <DatabaseRelationSettings databaseId="source-database" property={property} onUpdated={onUpdated} />;
    const { rerender } = render(view(initialProperty));

    fireEvent.click(screen.getByRole("button", { name: "Projekt Relation bearbeiten" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Gegenproperty aktiv" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Name der Gegenproperty" }), { target: { value: "Aufgaben" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "Mehrere Seiten auf der Gegenseite zulassen" }));
    fireEvent.click(screen.getByRole("button", { name: "Speichern" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/databases/source-database/properties/relation-property/relations", expect.objectContaining({ method: "PATCH" })));
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({ expectedRevision: 3, reciprocal: true, reciprocalName: "Aufgaben", reciprocalMultiple: false });
    await waitFor(() => expect(onUpdated).toHaveBeenCalledWith(updatedProperty));

    rerender(view(updatedProperty));
    fireEvent.click(screen.getByRole("button", { name: "Projekt Relation bearbeiten" }));
    expect(screen.getByRole("checkbox", { name: "Gegenproperty aktiv" })).toBeChecked();
    fireEvent.click(screen.getByRole("checkbox", { name: "Gegenproperty aktiv" }));
    fireEvent.click(screen.getByRole("button", { name: "Speichern" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toEqual({ expectedRevision: 4, reciprocal: false });
  });
});
