import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SelectMenu } from "./select-menu";

afterEach(cleanup);

describe("SelectMenu", () => {
  it("opens by keyboard, navigates with arrows, selects with Enter, and restores focus", async () => {
    const onValueChange = vi.fn();
    render(<SelectMenu ariaLabel="Sortierrichtung" onValueChange={onValueChange} options={[{ value: "asc", label: "Aufsteigend" }, { value: "desc", label: "Absteigend" }]} value="asc" />);

    const trigger = screen.getByRole("button", { name: "Sortierrichtung" });
    trigger.focus();
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    const ascending = await screen.findByRole("option", { name: "Aufsteigend" });
    await waitFor(() => expect(ascending).toHaveFocus());
    fireEvent.keyDown(ascending, { key: "ArrowDown" });
    const descending = screen.getByRole("option", { name: "Absteigend" });
    expect(descending).toHaveFocus();
    fireEvent.keyDown(descending, { key: "Enter" });

    expect(onValueChange).toHaveBeenCalledWith("desc");
    await waitFor(() => expect(screen.queryByRole("listbox")).not.toBeInTheDocument());
    expect(trigger).toHaveFocus();
  });

  it("keeps multi-selection open, toggles values, and closes on Escape with focus return", async () => {
    const onValueChange = vi.fn();
    render(<SelectMenu ariaLabel="Filterwert" multiple onValueChange={onValueChange} options={[{ value: "todo", label: "Zu erledigen" }, { value: "done", label: "Erledigt" }]} value={["todo"]} />);

    const trigger = screen.getByRole("button", { name: "Filterwert" });
    fireEvent.click(trigger);
    fireEvent.click(await screen.findByRole("option", { name: "Erledigt" }));
    expect(onValueChange).toHaveBeenCalledWith(["todo", "done"]);
    expect(screen.getByRole("listbox", { name: "Filterwert Optionen" })).toBeInTheDocument();

    fireEvent.keyDown(screen.getByRole("option", { name: "Erledigt" }), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("listbox")).not.toBeInTheDocument());
    expect(trigger).toHaveFocus();
  });

  it("supports Home and End navigation across long option lists", async () => {
    const options = Array.from({ length: 30 }, (_, index) => ({ value: String(index), label: `Option ${index + 1}` }));
    render(<SelectMenu ariaLabel="Property" onValueChange={vi.fn()} options={options} value="" />);

    fireEvent.click(screen.getByRole("button", { name: "Property" }));
    const firstOption = await screen.findByRole("option", { name: "Option 1" });
    fireEvent.keyDown(firstOption, { key: "End" });
    expect(screen.getByRole("option", { name: "Option 30" })).toHaveFocus();
    fireEvent.keyDown(screen.getByRole("option", { name: "Option 30" }), { key: "Home" });
    expect(firstOption).toHaveFocus();
  });
});