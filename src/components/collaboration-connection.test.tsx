import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const collaborationMocks = vi.hoisted(() => ({ sockets: [] as unknown[], providers: [] as unknown[] }));

type ProviderConfiguration = {
  name: string;
  onAuthenticated: (data: { scope: "read-write" | "readonly" }) => void;
  onSynced: (data: { state: boolean }) => void;
  onStatus: (data: { status: string }) => void;
  onUnsyncedChanges: (data: { number: number }) => void;
};

type MockProvider = {
  configuration: ProviderConfiguration;
  authorizedScope: "read-write" | "readonly" | undefined;
  isAuthenticated: boolean;
  isSynced: boolean;
  hasUnsyncedChanges: boolean;
  attach: () => void;
  destroy: () => void;
};

type MockSocket = {
  status: string;
  destroy: () => void;
};

vi.mock("@hocuspocus/provider", () => ({
  HocuspocusProviderWebsocket: class {
    status = "connecting";
    configuration: unknown;
    destroy = vi.fn();
    disconnect = vi.fn();
    constructor(configuration: unknown) {
      this.configuration = configuration;
      collaborationMocks.sockets.push(this);
    }
  },
  HocuspocusProvider: class {
    configuration: ProviderConfiguration;
    awareness = null;
    authorizedScope: "read-write" | "readonly" | undefined;
    isAuthenticated = false;
    isSynced = false;
    hasUnsyncedChanges = false;
    attach = vi.fn();
    destroy = vi.fn();
    constructor(configuration: ProviderConfiguration) {
      this.configuration = configuration;
      collaborationMocks.providers.push(this);
    }
  },
}));

import { CollaborationConnection } from "./collaboration-connection";
import { readCollaborationDraft, writeCollaborationDraft } from "@/features/collaboration/collaboration-draft";

vi.mock("server-only", () => ({}));

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  collaborationMocks.sockets.length = 0;
  collaborationMocks.providers.length = 0;
});

describe("collaboration connection lifecycle", () => {
  it("keeps recovery controls quiet while saving and exposes them when disconnected", async () => {
    render(
      <CollaborationConnection generation={0} onReadOnlyChange={vi.fn()} onStateChange={vi.fn()} pageId="page-1" userId="user-1" workspaceId="workspace-1">
        {() => null}
      </CollaborationConnection>,
    );
    const provider = collaborationMocks.providers[0] as MockProvider;
    const socket = collaborationMocks.sockets[0] as MockSocket;
    socket.status = "connected";
    provider.isAuthenticated = true;
    provider.isSynced = true;
    provider.authorizedScope = "read-write";
    await act(() => provider.configuration.onAuthenticated({ scope: "read-write" }));
    await act(() => provider.configuration.onSynced({ state: true }));
    await act(() => provider.configuration.onStatus({ status: "connected" }));
    provider.hasUnsyncedChanges = true;
    await act(() => provider.configuration.onUnsyncedChanges({ number: 1 }));
    expect(readCollaborationDraft(window.localStorage, "user-1", "page-1", 0)).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Entwurf exportieren" })).not.toBeInTheDocument();
    vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(false);
    await act(() => window.dispatchEvent(new Event("offline")));
    expect(socket.status).toBe("connected");
    expect(screen.getByRole("button", { name: "Entwurf exportieren" })).toBeInTheDocument();
  });

  it("preserves an existing recovery draft after the initial authenticated sync", async () => {
    const update = Uint8Array.from([1, 2, 3]);
    expect(writeCollaborationDraft(window.localStorage, "user-1", "page-1", update, 0)).toBe(true);
    render(
      <CollaborationConnection generation={0} onReadOnlyChange={vi.fn()} onStateChange={vi.fn()} pageId="page-1" userId="user-1" workspaceId="workspace-1">
        {() => null}
      </CollaborationConnection>,
    );
    const provider = collaborationMocks.providers[0] as MockProvider;
    (collaborationMocks.sockets[0] as MockSocket).status = "connected";
    provider.isAuthenticated = true;
    provider.isSynced = true;
    provider.authorizedScope = "read-write";
    await act(() => provider.configuration.onAuthenticated({ scope: "read-write" }));
    await act(() => provider.configuration.onSynced({ state: true }));
    expect(readCollaborationDraft(window.localStorage, "user-1", "page-1", 0)?.update).toEqual(update);
    expect(screen.getByRole("button", { name: "Lokale Änderungen wiederherstellen" })).toBeTruthy();
  });

  it("creates one provider per page and destroys the old provider/socket on switch and unmount", async () => {
    const onStateChange = vi.fn();
    const onReadOnlyChange = vi.fn();
    const renderPage = (pageId: string) => (
      <CollaborationConnection
        onReadOnlyChange={onReadOnlyChange}
        onStateChange={onStateChange}
        pageId={pageId}
        userId="user-1"
        generation={0}
        workspaceId="workspace-1"
      >
        {(connection) => <span data-testid="connection-page">{connection.provider?.configuration.name ?? "waiting"}</span>}
      </CollaborationConnection>
    );
    const view = render(renderPage("page-1"));
    const firstProvider = collaborationMocks.providers[0] as MockProvider;
    const firstSocket = collaborationMocks.sockets[0] as MockSocket;
    expect(firstProvider.attach).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("connection-page")).toBeNull();
    expect(screen.getByRole("status").textContent).toContain("synchronisiert");

    const providerConfig = firstProvider.configuration;
    const websocket = firstSocket;
    websocket.status = "connected";
    firstProvider.isAuthenticated = true;
    firstProvider.isSynced = true;
    firstProvider.authorizedScope = "read-write";
    await act(() => providerConfig.onAuthenticated({ scope: "read-write" }));
    await act(() => providerConfig.onSynced({ state: true }));
    await waitFor(() => expect(screen.getByTestId("connection-page").textContent).toContain("page-1"));

    view.rerender(renderPage("page-2"));
    await waitFor(() => expect(firstProvider.destroy).toHaveBeenCalledTimes(1));
    expect(firstSocket.destroy).toHaveBeenCalledTimes(1);
    expect(collaborationMocks.providers).toHaveLength(2);
    expect(collaborationMocks.sockets).toHaveLength(2);
    const secondProvider = collaborationMocks.providers[1] as MockProvider;
    const secondSocket = collaborationMocks.sockets[1] as MockSocket;
    expect(secondProvider.attach).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("connection-page")).toBeNull();
    expect(screen.getByRole("status").textContent).toContain("synchronisiert");

    view.unmount();
    expect(secondProvider.destroy).toHaveBeenCalledTimes(1);
    expect(secondSocket.destroy).toHaveBeenCalledTimes(1);
    expect(onStateChange).toHaveBeenCalled();
    expect(onReadOnlyChange).toHaveBeenCalledWith(true);
  });

  it("rebinds to a new document generation and returns to a read-only sync gate", async () => {
    const onStateChange = vi.fn();
    const onReadOnlyChange = vi.fn();
    const renderGeneration = (generation: number) => (
      <CollaborationConnection
        generation={generation}
        onReadOnlyChange={onReadOnlyChange}
        onStateChange={onStateChange}
        pageId="page-1"
        userId="user-1"
        workspaceId="workspace-1"
      >
        {(connection) => <span data-testid="connection-generation">{connection.provider?.configuration.name ?? "waiting"}</span>}
      </CollaborationConnection>
    );
    const view = render(renderGeneration(0));
    const oldProvider = collaborationMocks.providers[0] as MockProvider;
    expect(oldProvider.configuration.name).toBe("notio:workspace-1:page-1");
    view.rerender(renderGeneration(1));
    await waitFor(() => expect(oldProvider.destroy).toHaveBeenCalledTimes(1));
    expect(collaborationMocks.providers).toHaveLength(2);
    expect((collaborationMocks.providers[1] as MockProvider).configuration.name).toBe("notio:workspace-1:page-1:1");
    expect(onReadOnlyChange).toHaveBeenLastCalledWith(true);
    expect(screen.getByRole("status").textContent).toContain("synchronisiert");
  });
});
