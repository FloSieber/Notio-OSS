import { useState } from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SearchDialog } from "@/components/search-dialog";
import { SidebarPageItem } from "@/components/sidebar-page-item";
import { SidebarSection } from "@/components/sidebar-section";
import { WorkspaceLayout } from "@/components/workspace-layout";
import { examplePages } from "@/features/pages/page-data";

const { routeState, routerState } = vi.hoisted(() => ({
  routeState: { pathname: "/welcome" },
  routerState: { push: vi.fn(), refresh: vi.fn() },
}));

vi.mock("next/navigation", () => ({
  usePathname: () => routeState.pathname,
  useRouter: () => routerState,
}));

vi.mock("next/link", () => ({
  default: ({ href, children, onClick, ...props }: import("react").ComponentProps<"a"> & { href: string }) => (
    <a
      href={href}
      {...props}
      onClick={(event) => {
        event.preventDefault();
        onClick?.(event);
      }}
    >
      {children}
    </a>
  ),
}));

function CollapsibleSection() {
  const [expanded, setExpanded] = useState(true);

  return (
    <SidebarSection expanded={expanded} id="test" onToggle={() => setExpanded((value) => !value)} title="Privat">
      <span>Seitenliste</span>
    </SidebarSection>
  );
}

function ExpandableProjects() {
  const [expanded, setExpanded] = useState(true);
  const page = examplePages.find((item) => item.id === "projects");
  if (!page) throw new Error("Projects sample page is missing.");

  return (
    <ul>
      <SidebarPageItem
        expandedPageIds={expanded ? [page.id] : []}
        favoriteIds={[]}
        onNavigate={vi.fn()}
        onCreatePage={vi.fn()}
        onToggleExpanded={() => setExpanded((value) => !value)}
        onToggleFavorite={vi.fn()}
        page={page}
        pages={examplePages}
      />
    </ul>
  );
}

function setNavigatorPlatform(platform: string, userAgent = "", maxTouchPoints = 0) {
  Object.defineProperty(window.navigator, "platform", { configurable: true, value: platform });
  Object.defineProperty(window.navigator, "userAgent", { configurable: true, value: userAgent });
  Object.defineProperty(window.navigator, "maxTouchPoints", { configurable: true, value: maxTouchPoints });
}

describe("workspace navigation components", () => {
  beforeEach(() => {
    routeState.pathname = "/welcome";
    routerState.push.mockReset();
    routerState.refresh.mockReset();
    vi.unstubAllGlobals();
    window.localStorage.clear();
    setNavigatorPlatform("Linux x86_64", "Linux x86_64");
  });

  it("collapses and expands a sidebar section", () => {
    render(<CollapsibleSection />);

    const sectionButton = screen.getByRole("button", { name: "Privat" });
    expect(screen.getByText("Seitenliste")).toBeInTheDocument();
    fireEvent.click(sectionButton);
    expect(screen.getByText("Seitenliste")).not.toBeVisible();
    expect(sectionButton).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(sectionButton);
    expect(screen.getByText("Seitenliste")).toBeVisible();
  });

  it("provides a page URL and an accessible favorite action", () => {
    const onToggleFavorite = vi.fn();
    const page = examplePages.find((item) => item.id === "welcome");
    if (!page) throw new Error("Welcome sample page is missing.");

    render(
      <ul>
        <SidebarPageItem
          expandedPageIds={[]}
          favoriteIds={[]}
          onNavigate={vi.fn()}
          onCreatePage={vi.fn()}
          onToggleExpanded={vi.fn()}
          onToggleFavorite={onToggleFavorite}
          page={page}
          pages={examplePages}
        />
      </ul>,
    );

    expect(screen.getByRole("link", { name: "Willkommen" })).toHaveAttribute("href", "/welcome");
    expect(screen.getByRole("link", { name: "Willkommen" })).toHaveAttribute("title", "Willkommen");
    fireEvent.click(screen.getByRole("button", { name: "Zu Favoriten hinzufügen: Willkommen" }));
    expect(onToggleFavorite).toHaveBeenCalledWith("welcome");
  });

  it("reveals and hides nested pages from their parent toggle", () => {
    render(<ExpandableProjects />);

    const toggle = screen.getByRole("button", { name: "Unterseiten einklappen: Projekte" });
    expect(screen.getByRole("link", { name: "Produktentwicklung" })).toBeInTheDocument();
    fireEvent.click(toggle);
    expect(screen.queryByRole("link", { name: "Produktentwicklung" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Unterseiten ausklappen: Projekte" })).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(screen.getByRole("button", { name: "Unterseiten ausklappen: Projekte" }));
    expect(screen.getByRole("link", { name: "Produktentwicklung" })).toBeInTheDocument();
  });

  it("filters local page results and links to the matching page", async () => {
    const onNavigate = vi.fn();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        results: [{
          id: "documentation",
          title: "Dokumentation",
          context: "Technische Übersicht",
          snippet: "Technische Details",
          href: "/documentation",
          kind: "page",
        }],
      }),
    }));
    render(<SearchDialog open onClose={vi.fn()} onNavigate={onNavigate} />);

    fireEvent.change(screen.getByRole("combobox", { name: "Seiten und Datenbanken durchsuchen" }), {
      target: { value: "Technische" },
    });

    const resultLink = await screen.findByRole("option", { name: /Dokumentation/ });
    expect(resultLink).toHaveAttribute("href", "/documentation");
    expect(within(screen.getByRole("dialog")).getAllByRole("option")).toHaveLength(1);
    fireEvent.click(resultLink);
    expect(onNavigate).toHaveBeenCalledOnce();
  });

  it("supports result selection with arrow keys and opens the active result with Enter", async () => {
    const onNavigate = vi.fn();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        results: [
          { id: "page-one", title: "First page", context: "", snippet: "", href: "/page-one", kind: "page" },
          { id: "page-two", title: "Second page", context: "", snippet: "", href: "/page-two", kind: "record" },
        ],
      }),
    }));
    render(<SearchDialog open onClose={vi.fn()} onNavigate={onNavigate} />);

    const input = screen.getByRole("combobox", { name: "Seiten und Datenbanken durchsuchen" });
    expect(input).toHaveFocus();
    fireEvent.change(input, { target: { value: "page" } });
    const options = await screen.findAllByRole("option");

    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(options[0]).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(options[1]).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(input, { key: "Enter" });

    expect(onNavigate).toHaveBeenCalledOnce();
  });

  it("closes on Escape and presents search failures explicitly", async () => {
    const onClose = vi.fn();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false }));
    render(<SearchDialog open onClose={onClose} onNavigate={vi.fn()} />);
    const input = screen.getByRole("combobox", { name: "Seiten und Datenbanken durchsuchen" });

    fireEvent.change(input, { target: { value: "error" } });
    expect(await screen.findByRole("alert")).toHaveTextContent("Suche ist fehlgeschlagen");
    fireEvent.keyDown(input, { key: "Escape" });

    expect(onClose).toHaveBeenCalledOnce();
  });

  it("collapses the workspace sidebar and exposes its reopen control", () => {
    render(<WorkspaceLayout pages={examplePages}><div>Seiteninhalt</div></WorkspaceLayout>);

    const sidebar = screen.getByRole("complementary", { name: "Arbeitsbereich-Navigation" });
    expect(sidebar).toHaveAttribute("data-collapsed", "false");
    fireEvent.click(screen.getByRole("button", { name: "Seitenleiste ausblenden" }));

    expect(sidebar).toHaveAttribute("data-collapsed", "true");
    expect(screen.getByRole("button", { name: "Seitenleiste einblenden" })).toBeInTheDocument();
  });

  it("updates the page favorite from the top navigation and persists it", async () => {
    render(<WorkspaceLayout pages={examplePages}><div>Seiteninhalt</div></WorkspaceLayout>);

    const favoriteButtons = screen.getAllByRole("button", {
      name: "Aus Favoriten entfernen: Willkommen",
    });
    fireEvent.click(favoriteButtons.at(-1)!);

    await waitFor(() => {
      expect(JSON.parse(window.localStorage.getItem("notio-oss:favorites") ?? "[]"))
        .not.toContain("welcome");
    });
    expect(screen.getAllByRole("button", { name: "Zu Favoriten hinzufügen: Willkommen" })).toHaveLength(2);
  });

  it("opens local search from the workspace sidebar", () => {
    render(<WorkspaceLayout pages={examplePages}><div>Seiteninhalt</div></WorkspaceLayout>);

    fireEvent.click(screen.getByRole("button", { name: /^Suche/ }));

    expect(screen.getByRole("dialog", { name: "Suche" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Seiten und Datenbanken durchsuchen" })).toBeInTheDocument();
  });

  it("shows and opens the Windows Ctrl+K shortcut after platform detection", async () => {
    setNavigatorPlatform("Win32", "Windows NT 10.0; Win64; x64");
    render(<WorkspaceLayout pages={examplePages}><div>Seiteninhalt</div></WorkspaceLayout>);

    await waitFor(() => expect(screen.getByText("Ctrl K")).toBeInTheDocument());
    expect(screen.queryByText("⌘ K")).not.toBeInTheDocument();
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });

    expect(screen.getByRole("dialog", { name: "Suche" })).toBeInTheDocument();
  });

  it("renders a hydration-stable neutral search label on the server", () => {
    const html = renderToString(<WorkspaceLayout pages={examplePages}><div>Seiteninhalt</div></WorkspaceLayout>);

    expect(html).toContain("Ctrl / ⌘ K");
  });

  it("shows and opens the macOS Meta+K shortcut without treating Ctrl+K as equivalent", async () => {
    setNavigatorPlatform("MacIntel", "Macintosh; Intel Mac OS X");
    render(<WorkspaceLayout pages={examplePages}><div>Seiteninhalt</div></WorkspaceLayout>);

    await waitFor(() => expect(screen.getByText("⌘ K")).toBeInTheDocument());
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    expect(screen.queryByRole("dialog", { name: "Suche" })).not.toBeInTheDocument();

    fireEvent.keyDown(window, { key: "k", metaKey: true });
    expect(screen.getByRole("dialog", { name: "Suche" })).toBeInTheDocument();
  });

  it("creates a persisted root page and navigates to its stable ID", async () => {
    const pageId = "20000000-0000-4000-8000-000000000001";
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ page: { id: pageId } }),
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<WorkspaceLayout pages={examplePages}><div>Seiteninhalt</div></WorkspaceLayout>);

    fireEvent.click(screen.getByRole("button", { name: "Erstellen" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Seite" }));

    await waitFor(() => expect(routerState.push).toHaveBeenCalledWith(`/${pageId}`));
    expect(fetchMock).toHaveBeenCalledWith("/api/pages", expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ parentId: null }),
    }));
    expect(routerState.refresh).toHaveBeenCalledOnce();
  });

  it("creates a full-page database from the workspace creation menu", async () => {
    const pageId = "20000000-0000-4000-8000-000000000002";
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ databaseId: "30000000-0000-4000-8000-000000000001", pageId, title: "Neue Datenbank" }),
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<WorkspaceLayout pages={examplePages}><div>Seiteninhalt</div></WorkspaceLayout>);

    fireEvent.click(screen.getByRole("button", { name: "Erstellen" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Datenbank: Tabelle" }));

    await waitFor(() => expect(routerState.push).toHaveBeenCalledWith(`/${pageId}`));
    expect(fetchMock).toHaveBeenCalledWith("/api/databases", expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ title: "Neue Datenbank", parentId: null }),
    }));
    expect(routerState.refresh).toHaveBeenCalledOnce();
  });

  it("ignores duplicate full-page database creation requests while the first request is pending", async () => {
    const pageId = "20000000-0000-4000-8000-000000000003";
    let resolveFetch: ((response: { ok: boolean; json: () => Promise<unknown> }) => void) | undefined;
    const fetchMock = vi.fn(() => new Promise<{ ok: boolean; json: () => Promise<unknown> }>((resolve) => {
      resolveFetch = resolve;
    }));
    vi.stubGlobal("fetch", fetchMock);
    render(<WorkspaceLayout pages={examplePages}><div>Seiteninhalt</div></WorkspaceLayout>);

    fireEvent.click(screen.getByRole("button", { name: "Erstellen" }));
    const databaseItem = await screen.findByRole("menuitem", { name: "Datenbank: Tabelle" });
    fireEvent.click(databaseItem);
    fireEvent.click(databaseItem);
    expect(fetchMock).toHaveBeenCalledOnce();

    resolveFetch?.({ ok: true, json: async () => ({ databaseId: "30000000-0000-4000-8000-000000000002", pageId, title: "Neue Datenbank" }) });
    await waitFor(() => expect(routerState.push).toHaveBeenCalledWith(`/${pageId}`));
  });

  it("closes the mobile sidebar after page selection", () => {
    render(<WorkspaceLayout pages={examplePages}><div>Seiteninhalt</div></WorkspaceLayout>);

    fireEvent.click(screen.getByRole("button", { name: "Seitenleiste öffnen" }));
    expect(screen.getByRole("complementary", { name: "Arbeitsbereich-Navigation" }))
      .toHaveAttribute("data-mobile-open", "true");

    fireEvent.click(screen.getByRole("link", { name: "Produktentwicklung" }));

    expect(screen.getByRole("complementary", { name: "Arbeitsbereich-Navigation" }))
      .toHaveAttribute("data-mobile-open", "false");
  });
});