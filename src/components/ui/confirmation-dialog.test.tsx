import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConfirmationDialog } from "./confirmation-dialog";

function DialogExample({ onConfirm }: { onConfirm: () => void }) {
  const [open, setOpen] = useState(false);
  return <>
    <button onClick={() => setOpen(true)} type="button">Öffnen</button>
    <ConfirmationDialog confirmLabel="Löschen" description="Diese Aktion kann nicht rückgängig gemacht werden." destructive onCancel={() => setOpen(false)} onConfirm={() => { setOpen(false); onConfirm(); }} open={open} title="Seite löschen?" />
  </>;
}

afterEach(() => vi.restoreAllMocks());

describe("ConfirmationDialog", () => {
  it("focuses cancel, handles Escape, and returns focus without confirming", () => {
    vi.spyOn(HTMLDialogElement.prototype, "showModal").mockImplementation(function (this: HTMLDialogElement) { this.setAttribute("open", ""); });
    vi.spyOn(HTMLDialogElement.prototype, "close").mockImplementation(function (this: HTMLDialogElement) { this.removeAttribute("open"); });
    const onConfirm = vi.fn();
    render(<DialogExample onConfirm={onConfirm} />);
    const trigger = screen.getByRole("button", { name: "Öffnen" });
    trigger.focus();
    fireEvent.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "Seite löschen?" });
    expect(screen.getByRole("button", { name: "Abbrechen" })).toHaveFocus();
    fireEvent(dialog, new Event("cancel", { bubbles: false, cancelable: true }));
    expect(onConfirm).not.toHaveBeenCalled();
    expect(trigger).toHaveFocus();
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("button", { name: "Löschen" }));
    expect(onConfirm).toHaveBeenCalledOnce();
    expect(trigger).toHaveFocus();
  });
});