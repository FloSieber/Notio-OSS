import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DatabasePropertyPopover } from "./database-property-popover";

const selectProperty = {
  id: "property-select",
  name: "Phase",
  type: "SELECT",
  config: {
    options: [
      { id: "todo", name: "To-do", color: "gray" },
      { id: "done", name: "Erledigt", color: "green" },
    ],
  },
};

describe("DatabasePropertyPopover", () => {
  it("renders status choices as consistent colored badges and supports keyboard selection", async () => {
    const onSelect = vi.fn().mockResolvedValue(true);
    const options = [
      { id: "todo", name: "Nicht begonnen", color: "gray" },
      { id: "doing", name: "In Bearbeitung", color: "blue" },
      { id: "done", name: "Erledigt", color: "green" },
    ];
    const property = { id: "status", name: "Status", type: "STATUS", config: { groups: options.map((option) => ({ id: `group-${option.id}`, name: option.name, color: option.color, options: [option] })) } };
    render(<DatabasePropertyPopover property={property} rowTitle="Aufgabe" value={null} onSelect={onSelect} />);
    fireEvent.click(screen.getByRole("button", { name: "Status: Aufgabe" }));
    const list = await screen.findByRole("listbox", { name: "Status Auswahl" });
    for (const option of options) {
      const badge = within(list).getByRole("option", { name: option.name }).querySelector(".database-option-tag");
      expect(badge).toHaveAttribute("data-color", option.color);
    }
    const first = within(list).getByRole("option", { name: "Nicht begonnen" });
    first.focus();
    fireEvent.keyDown(first, { key: "ArrowDown" });
    const second = within(list).getByRole("option", { name: "In Bearbeitung" });
    expect(second).toHaveFocus();
    fireEvent.click(second);
    await waitFor(() => expect(onSelect).toHaveBeenCalledWith("doing"));
  });

  it("filters options and supports arrow/enter selection plus Escape focus return", async () => {
    const onSelect = vi.fn().mockResolvedValue(true);
    render(<DatabasePropertyPopover property={selectProperty} rowTitle="QA row" value={null} onSelect={onSelect} />);
    const trigger = screen.getByRole("button", { name: "Phase: QA row" });
    fireEvent.click(trigger);
    const search = await screen.findByPlaceholderText("Suchen in Phase");
    fireEvent.change(search, { target: { value: "To-do" } });
    fireEvent.keyDown(search, { key: "ArrowDown" });
    fireEvent.keyDown(search, { key: "Enter" });

    await waitFor(() => expect(onSelect).toHaveBeenCalledWith("todo"));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Phase Optionen" })).not.toBeInTheDocument());

    fireEvent.click(trigger);
    const reopenedSearch = await screen.findByPlaceholderText("Suchen in Phase");
    fireEvent.keyDown(reopenedSearch, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Phase Optionen" })).not.toBeInTheDocument());
    expect(document.activeElement).toBe(trigger);
  });

  it("toggles multi-select values without closing and keeps selected options as tags", async () => {
    const onSelect = vi.fn().mockResolvedValue(true);
    render(<DatabasePropertyPopover property={{ ...selectProperty, type: "MULTI_SELECT" }} rowTitle="QA row" value={["todo"]} onSelect={onSelect} />);
    fireEvent.click(screen.getByRole("button", { name: "Phase: QA row" }));
    const dialog = await screen.findByRole("dialog", { name: "Phase Optionen" });
    fireEvent.click(within(dialog).getByRole("option", { name: "Erledigt" }));
    await waitFor(() => expect(onSelect).toHaveBeenCalledWith(["todo", "done"]));
    expect(screen.getByRole("dialog", { name: "Phase Optionen" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Phase: QA row" })).toHaveTextContent("To-do");
  });

  it("edits option labels and colors without changing stable IDs", async () => {
    const onUpdateConfig = vi.fn().mockResolvedValue(true);
    render(<DatabasePropertyPopover mode="manage" property={selectProperty} rowTitle="" value={null} onUpdateConfig={onUpdateConfig} />);
    fireEvent.click(screen.getByRole("button", { name: "Phase Optionen bearbeiten" }));
    const dialog = await screen.findByRole("dialog", { name: "Phase Optionen" });
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Option To-do umbenennen" }), { target: { value: "Bereit" } });
    const colorGroup = within(dialog).getByRole("radiogroup", { name: "Farbe für Bereit" });
    const gray = within(colorGroup).getByRole("radio", { name: "Grau" });
    gray.focus();
    fireEvent.keyDown(gray, { key: "ArrowRight" });
    expect(within(colorGroup).getByRole("radio", { name: "Braun" })).toHaveFocus();
    fireEvent.click(within(colorGroup).getByRole("radio", { name: "Orange" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Speichern" }));

    await waitFor(() => expect(onUpdateConfig).toHaveBeenCalled());
    const config = onUpdateConfig.mock.calls[0][0] as { options: Array<{ id: string; name: string; color: string }> };
    expect(config.options[0]).toEqual({ id: "todo", name: "Bereit", color: "orange" });
  });

  it("creates a new option from the search field and selects its stable ID", async () => {
    const onSelect = vi.fn().mockResolvedValue(true);
    const onUpdateConfig = vi.fn().mockResolvedValue(true);
    render(<DatabasePropertyPopover property={selectProperty} rowTitle="QA row" value={null} onSelect={onSelect} onUpdateConfig={onUpdateConfig} />);
    fireEvent.click(screen.getByRole("button", { name: "Phase: QA row" }));
    fireEvent.change(await screen.findByPlaceholderText("Suchen in Phase"), { target: { value: "Geplant" } });
    fireEvent.click(screen.getByRole("button", { name: /Geplant.*erstellen/ }));

    await waitFor(() => expect(onUpdateConfig).toHaveBeenCalled());
    const config = onUpdateConfig.mock.calls[0][0] as { options: Array<{ id: string; name: string }> };
    expect(config.options.at(-1)).toMatchObject({ name: "Geplant" });
    await waitFor(() => expect(onSelect).toHaveBeenCalledWith(config.options.at(-1)?.id));
  });

  it("keeps the editor open when deleting an option would lose existing values", async () => {
    const onUpdateConfig = vi.fn().mockResolvedValue(false);
    render(<DatabasePropertyPopover mode="manage" property={selectProperty} rowTitle="" value={null} onUpdateConfig={onUpdateConfig} />);
    fireEvent.click(screen.getByRole("button", { name: "Phase Optionen bearbeiten" }));
    const dialog = await screen.findByRole("dialog", { name: "Phase Optionen" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Option To-do entfernen" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Speichern" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Bestehende Werte dürfen nicht verloren gehen");
    expect(onUpdateConfig).toHaveBeenCalledWith({ options: [{ id: "done", name: "Erledigt", color: "green" }] });
  });

  it("keeps status values grouped and editable through the same data config", async () => {
    const onUpdateConfig = vi.fn().mockResolvedValue(true);
    const statusProperty = {
      id: "property-status",
      name: "Status",
      type: "STATUS",
      config: { groups: [{ id: "doing", name: "In Arbeit", color: "blue", options: [{ id: "active", name: "Aktiv", color: "blue" }] }] },
    };
    render(<DatabasePropertyPopover mode="manage" property={statusProperty} rowTitle="QA row" value="active" onSelect={vi.fn().mockResolvedValue(true)} onUpdateConfig={onUpdateConfig} />);
    fireEvent.click(screen.getByRole("button", { name: "Status Optionen bearbeiten" }));
    const dialog = await screen.findByRole("dialog", { name: "Status Optionen" });
    expect(within(dialog).getByRole("textbox", { name: "Gruppe In Arbeit umbenennen" })).toHaveValue("In Arbeit");
    expect(within(dialog).getByRole("textbox", { name: "Option Aktiv umbenennen" })).toHaveValue("Aktiv");
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Gruppe In Arbeit umbenennen" }), { target: { value: "In Bearbeitung" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Speichern" }));
    await waitFor(() => expect(onUpdateConfig).toHaveBeenCalledWith({ groups: [{ id: "doing", name: "In Bearbeitung", color: "blue", options: [{ id: "active", name: "Aktiv", color: "blue" }] }] }));
  });
});