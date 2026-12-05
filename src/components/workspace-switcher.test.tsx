import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { WorkspaceSwitcher } from "./workspace-switcher";

vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: import("react").ComponentProps<"a"> & { href: string }) => (
    <a href={href} {...props}>{children}</a>
  ),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }),
}));

describe("WorkspaceSwitcher", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("opens its menu and closes it on Escape with focus returned", () => {
    render(<WorkspaceSwitcher
      activeWorkspaceId="workspace-id"
      onCloseMobile={vi.fn()}
      onToggleSidebar={vi.fn()}
      sidebarCollapsed={false}
      workspaceRole="OWNER"
      workspaces={[{ id: "workspace-id", name: "My Workspace", role: "OWNER" }]}
    />);

    expect(screen.getByText("notio.")).toBeInTheDocument();
    expect(document.querySelector('img[src="/notio-symbol.png"]')).toBeInTheDocument();
    const trigger = screen.getByRole("button", { name: /My Workspace/ });
    fireEvent.click(trigger);
    expect(screen.getByRole("group", { name: "Workspace-Auswahl" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Einstellungen" })).toHaveAttribute("href", "/settings");

    fireEvent.keyDown(window, { key: "Escape" });

    expect(screen.queryByRole("group", { name: "Workspace-Auswahl" })).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it("closes the menu on an outside pointer event", () => {
    render(<WorkspaceSwitcher
      activeWorkspaceId="workspace-id"
      onCloseMobile={vi.fn()}
      onToggleSidebar={vi.fn()}
      sidebarCollapsed={false}
      workspaceRole="OWNER"
      workspaces={[{ id: "workspace-id", name: "My Workspace", role: "OWNER" }]}
    />);

    fireEvent.click(screen.getByRole("button", { name: /My Workspace/ }));
    fireEvent.pointerDown(document.body);

    expect(screen.queryByRole("group", { name: "Workspace-Auswahl" })).not.toBeInTheDocument();
  });
});