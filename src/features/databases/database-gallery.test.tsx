import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DatabaseGallery } from "./database-gallery";
import { emptyQuery } from "./database-query";

const image = "/api/media/00000000-0000-4000-8000-000000000002";
const contentImage = "/api/media/00000000-0000-4000-8000-000000000003";
const property = { id: "note", name: "Notiz", type: "TEXT", config: {}, isTitle: false, position: 1, revision: 0 };
const view = { id: "gallery", name: "Galerie", type: "GALLERY", config: { version: 1, imageSource: "cover", cardSize: "medium", cardPropertyIds: ["note"] }, position: 1, revision: 0 };
const records = [
  { id: "record", pageId: "page", title: "Projekt", position: 0, revision: 0, coverUrl: image, contentImageUrl: contentImage, values: { note: "Inhalt" } },
  { id: "empty", pageId: "empty-page", title: "Ohne Bild", position: 1, revision: 0, values: {} },
];
const props = { view, records, properties: [property], onCreate: vi.fn().mockResolvedValue(undefined), onUpdateConfig: vi.fn().mockResolvedValue(true) };
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("DatabaseGallery", () => {
  it("renders optional groups and persists collapse without hiding records from storage", async () => {
    const check = { ...property, id: "check", name: "Fertig", type: "CHECKBOX" };
    const onUpdateConfig = vi.fn().mockResolvedValue(true);
    const grouped = { ...view, config: { ...view.config, query: { ...emptyQuery(), groupBy: check.id } } };
    const { rerender } = render(<DatabaseGallery {...props} view={grouped} properties={[property, check]} records={[{ ...records[0], values: { ...records[0].values, check: true } }, records[1]]} onUpdateConfig={onUpdateConfig} />);
    fireEvent.click(screen.getByRole("button", { name: "Aktiviert 1" }));
    await waitFor(() => expect(onUpdateConfig).toHaveBeenCalledWith({ ...grouped.config, query: { ...grouped.config.query, collapsedGroups: ["true"] } }));
    rerender(<DatabaseGallery {...props} view={{ ...grouped, config: { ...grouped.config, query: { ...grouped.config.query, collapsedGroups: ["true"] } } }} properties={[property, check]} records={[{ ...records[0], values: { ...records[0].values, check: true } }, records[1]]} onUpdateConfig={onUpdateConfig} />);
    expect(screen.queryByRole("link", { name: /Projekt/ })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Ohne Bild" })).toBeInTheDocument();
    expect(records).toHaveLength(2);
  });

  it("renders responsive Page-linked cards and lazy safe cover images without broken frames", () => {
    const { container } = render(<DatabaseGallery {...props} />);
    expect(screen.getByRole("link", { name: /Projekt/ })).toHaveAttribute("href", "/page");
    expect(screen.getByText("Inhalt")).toBeInTheDocument();
    const preview = container.querySelector("img")!;
    expect(preview).toHaveAttribute("src", image);
    expect(preview).toHaveAttribute("loading", "lazy");
    expect(container.querySelectorAll('[data-fallback="true"]')).toHaveLength(1);
    fireEvent.error(preview);
    expect(container.querySelector("img")).not.toBeInTheDocument();
    expect(container.querySelectorAll('[data-fallback="true"]')).toHaveLength(2);
  });
  it("switches to existing content images or no preview and preserves reloaded config", () => {
    const { container, rerender } = render(<DatabaseGallery {...props} view={{ ...view, config: { ...view.config, imageSource: "content", cardSize: "small" } }} />);
    expect(container.querySelector("img")).toHaveAttribute("src", contentImage);
    expect(container.querySelector(".database-gallery-grid")).toHaveAttribute("data-size", "small");
    rerender(<DatabaseGallery {...props} view={{ ...view, config: { ...view.config, imageSource: "none" } }} />);
    expect(container.querySelector(".database-gallery-preview")).not.toBeInTheDocument();
  });
  it("persists source, density and visible property settings per view", async () => {
    render(<DatabaseGallery {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Galerie-Einstellungen" }));
    fireEvent.change(screen.getByRole("combobox", { name: "Galerie-Bildquelle" }), { target: { value: "content" } });
    await waitFor(() => expect(props.onUpdateConfig).toHaveBeenCalledWith({ ...view.config, imageSource: "content" }));
    fireEvent.change(screen.getByRole("combobox", { name: "Galerie-Kartengröße" }), { target: { value: "large" } });
    await waitFor(() => expect(props.onUpdateConfig).toHaveBeenCalledWith({ ...view.config, cardSize: "large" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Notiz" }));
    await waitFor(() => expect(props.onUpdateConfig).toHaveBeenCalledWith({ ...view.config, cardPropertyIds: [] }));
  });
  it("creates a shared record and rejects external preview URLs", async () => {
    const { container } = render(<DatabaseGallery {...props} records={[{ ...records[0], coverUrl: "https://external.invalid/image.jpg" }]} />);
    fireEvent.click(screen.getByRole("button", { name: "Neuer Eintrag" }));
    await waitFor(() => expect(props.onCreate).toHaveBeenCalled());
    expect(container.querySelector("img")).not.toBeInTheDocument();
  });
});