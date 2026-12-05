import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { calendarDate, calendarDays, DatabaseCalendar } from "./database-calendar";

const now = new Date();
const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
const dateProperty = { id: "date", name: "Termin", type: "DATE", config: { includeTime: false }, isTitle: false, position: 1, revision: 0 };
const view = { id: "calendar", name: "Kalender", type: "CALENDAR", config: { version: 1, datePropertyId: "date" }, position: 1, revision: 0 };
const records = [
  { id: "scheduled", pageId: "scheduled-page", title: "Planung", position: 0, revision: 2, values: { date: `${month}-15` } },
  { id: "unplanned", pageId: "unplanned-page", title: "Noch offen", position: 1, revision: 0, values: {} },
];
const props = { view, records, properties: [dateProperty], onCreate: vi.fn().mockResolvedValue(true), onDateChange: vi.fn().mockResolvedValue(true), onUpdateConfig: vi.fn().mockResolvedValue(true) };
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.clearAllMocks(); });

describe("DatabaseCalendar", () => {
  it("uses validated date-only values and Monday-first leap-year grids", () => {
    expect(calendarDate("2028-02-29")).toBe("2028-02-29");
    expect(calendarDate("2027-02-29")).toBeNull();
    expect(calendarDate("2028-02-29T23:00:00Z")).toBeNull();
    expect(calendarDate({ start: "2028-02-29" })).toBeNull();
    const days = calendarDays("2028-02");
    expect(days).toHaveLength(35);
    expect(new Date(`${days[0]}T12:00:00Z`).getUTCDay()).toBe(1);
    expect(days).toContain("2028-02-29");
  });
  it("renders shared Page links and keeps unscheduled records accessible while navigating months", () => {
    render(<DatabaseCalendar {...props} />);
    const heading = screen.getByRole("heading").textContent;
    expect(screen.getByRole("link", { name: "Planung" })).toHaveAttribute("href", "/scheduled-page");
    expect(screen.getByRole("link", { name: "Noch offen" })).toHaveAttribute("href", "/unplanned-page");
    expect(screen.getByText("Ohne Datum")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Nächster Monat" }));
    expect(screen.getByRole("heading").textContent).not.toBe(heading);
    expect(screen.queryByRole("link", { name: "Planung" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Noch offen" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Heute" }));
    expect(screen.getByRole("heading").textContent).toBe(heading);
  });
  it("creates through a day cell using its date and title", async () => {
    render(<DatabaseCalendar {...props} />);
    fireEvent.click(screen.getByRole("button", { name: `Eintrag am ${month}-16 erstellen` }));
    expect(screen.getByLabelText("Datum für neuen Eintrag")).toHaveValue(`${month}-16`);
    fireEvent.change(screen.getByLabelText("Titel für Kalendereintrag"), { target: { value: "Neuer Termin" } });
    fireEvent.click(screen.getByRole("button", { name: "Erstellen" }));
    await waitFor(() => expect(props.onCreate).toHaveBeenCalledWith(`${month}-16`, "Neuer Termin"));
  });
  it("assigns an unscheduled record without drag and preserves the confirmed state on failure", async () => {
    const onDateChange = vi.fn().mockResolvedValue(false);
    render(<DatabaseCalendar {...props} onDateChange={onDateChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Datum ändern: Noch offen" }));
    fireEvent.change(screen.getByLabelText("Datum für Noch offen"), { target: { value: `${month}-18` } });
    fireEvent.click(screen.getByRole("button", { name: "Speichern" }));
    await waitFor(() => expect(onDateChange).toHaveBeenCalledWith(records[1], `${month}-18`));
    expect(await screen.findByText("Das Datum wurde nicht gespeichert.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Noch offen" }).closest("details")).toBeInTheDocument();
  });
  it("persists a date-property selection per view and disables creation for missing properties", async () => {
    const { rerender } = render(<DatabaseCalendar {...props} />);
    fireEvent.change(screen.getByRole("combobox", { name: "Kalender-Datumsproperty" }), { target: { value: "" } });
    await waitFor(() => expect(props.onUpdateConfig).toHaveBeenCalledWith({ version: 1, datePropertyId: null }));
    rerender(<DatabaseCalendar {...props} properties={[]} />);
    expect(screen.getByRole("button", { name: "Kalendereintrag erstellen" })).toBeDisabled();
    expect(screen.getByRole("link", { name: "Planung" })).toBeInTheDocument();
  });
  it("moves a calendar entry into an empty day via the existing pointer engine", async () => {
    const originalRect = HTMLElement.prototype.getBoundingClientRect;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const cell = this.closest<HTMLElement>("[data-date]");
      if (!cell) return originalRect.call(this);
      const index = [...document.querySelectorAll("[data-date]")].indexOf(cell);
      return new DOMRect((index % 7) * 110, Math.floor(index / 7) * 112, 110, 112);
    });
    render(<DatabaseCalendar {...props} records={[records[0]]} />);
    const handle = screen.getByRole("button", { name: "Planung verschieben" });
    const source = handle.getBoundingClientRect();
    const target = screen.getByRole("region", { name: `${month}-16` }).getBoundingClientRect();
    fireEvent.pointerDown(handle, { pointerId: 12, pointerType: "mouse", isPrimary: true, button: 0, clientX: source.x + 10, clientY: source.y + 10 });
    fireEvent.pointerMove(handle, { pointerId: 12, pointerType: "mouse", isPrimary: true, button: 0, clientX: source.x + 30, clientY: source.y + 10 });
    fireEvent.pointerMove(handle, { pointerId: 12, pointerType: "mouse", isPrimary: true, button: 0, clientX: target.x + 50, clientY: target.y + 50 });
    await waitFor(() => expect(screen.getByRole("region", { name: `${month}-16` })).toHaveAttribute("data-drop-active", "true"));
    fireEvent.pointerUp(handle, { pointerId: 12, pointerType: "mouse", isPrimary: true, button: 0, clientX: target.x + 50, clientY: target.y + 50 });
    await waitFor(() => expect(props.onDateChange).toHaveBeenCalledWith(records[0], `${month}-16`));
    await new Promise((resolve) => setTimeout(resolve, 60));
  });
});