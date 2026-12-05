// @vitest-environment node
import { createHash, randomUUID } from "node:crypto";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { readFileSync } from "node:fs";
import { createConnection, createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { HocuspocusProvider, HocuspocusProviderWebsocket } from "@hocuspocus/provider";
import WebSocket from "ws";
import * as Y from "yjs";
import * as encoding from "lib0/encoding";
import { writeUpdate } from "y-protocols/sync";
import { Prisma } from "@/generated/prisma/client";
import { auth, createAuth } from "@/server/auth";
import { appendCollaborationUpdate, authorizeCollaboration, compactCollaborationDocument, collaborationDocumentName, countCollaborationUpdates, createManualPageVersion, getPageVersion, listPageVersions, loadCollaborationDocument, restorePageVersion, syncDocumentReferences, type CollaborationIdentity } from "../../../services/collaboration/collaboration-service";
import { createYDocFromLegacyContent, readYDocAsBlocks } from "@/features/collaboration/blocknote-yjs";
import { getCollaborationSaveState } from "@/features/collaboration/collaboration-state";
import { createCollaborationServer } from "../../../services/collaboration/server";
import { savePageContent } from "@/features/pages/page-repository";
import { withWorkspaceContext } from "@/server/workspace-context";
import { prisma } from "@/server/database";

vi.mock("server-only", () => ({}));

const baseURL = process.env.BETTER_AUTH_URL ?? "http://127.0.0.1:3000";
const password = "Collaboration-Integration-Password-009A!";
const fixtureAuth = createAuth({ allowSignUp: true });
const unique = randomUUID();
const userEmails = {
  owner: `collab-owner-${unique}@example.invalid`,
  editor: `collab-editor-${unique}@example.invalid`,
  viewerRead: `collab-viewer-read-${unique}@example.invalid`,
  viewerEdit: `collab-viewer-edit-${unique}@example.invalid`,
  otherOwner: `collab-other-owner-${unique}@example.invalid`,
};
let userIds: Record<keyof typeof userEmails, string>;
let cookies: Record<keyof typeof userEmails, string>;
let workspaceId = "";
let otherWorkspaceId = "";
let legacyPageId = "";
let sharedPageId = "";
let privatePageId = "";
let persistenceFailurePageId = "";
let viewerReadPageId = "";
let viewerFirstPageId = "";
let viewerEditPageId = "";
let databasePageId = "";
let databaseRecordPageId = "";
let otherWorkspacePageId = "";
let historyPageId = "";
let databaseId = "";
let server = createCollaborationServer({ port: 0, revalidateMs: 100 });
let websocketUrl = "";
let signInIndex = 0;
const providers = new Set<HocuspocusProvider>();

async function createUser(name: string, email: string) {
  const result = await fixtureAuth.api.signUpEmail({ body: { name, email, password } });
  return result.user.id;
}

async function signInCookie(email: string) {
  const response = await auth.handler(new Request(new URL("/api/auth/sign-in/email", baseURL), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: baseURL,
      "X-Forwarded-For": `198.51.100.${220 + ++signInIndex}`,
    },
    body: JSON.stringify({ email, password, rememberMe: true }),
  }));
  if (!response.ok) throw new Error(`Synthetic collaboration test login failed with HTTP ${response.status}.`);
  const responseHeaders = response.headers as Headers & { getSetCookie?: () => string[] };
  return (responseHeaders.getSetCookie?.() ?? [response.headers.get("set-cookie") ?? ""])
    .map((cookie) => cookie.split(";", 1)[0])
    .filter(Boolean)
    .join("; ");
}

function encodeLegacyContent(content: unknown) {
  const document = createYDocFromLegacyContent(content);
  try { return Uint8Array.from(Y.encodeStateAsUpdate(document)); } finally { document.destroy(); }
}

function findXmlText(value: unknown): Y.XmlText | null {
  if (value instanceof Y.XmlText) return value;
  if (value instanceof Y.XmlElement || value instanceof Y.XmlFragment) {
    for (const child of value.toArray()) {
      const text = findXmlText(child);
      if (text) return text;
    }
  }
  return null;
}

function waitFor<T>(read: () => T | false | Promise<T | false>, description: string, timeoutMs = 5000): Promise<T> {
  return new Promise((resolve, reject) => {
    const deadline = Date.now() + timeoutMs;
    const check = async () => {
      try {
        const value = await read();
        if (value) return resolve(value);
        if (Date.now() >= deadline) return reject(new Error(`Timed out waiting for ${description}.`));
        setTimeout(() => { void check(); }, 20);
      } catch (error) {
        reject(error);
      }
    };
    void check();
  });
}

function waitForPromise<T>(promise: Promise<T>, description: string, timeoutMs = 5000) {
  return Promise.race([
    promise,
    new Promise<never>((_resolve, reject) => setTimeout(() => reject(new Error(`Timed out waiting for ${description}.`)), timeoutMs)),
  ]);
}

function connect(cookie: string, targetWorkspaceId: string, pageId: string, document = new Y.Doc(), origin = baseURL, generation = 0) {
  let resolveAuthentication!: (scope: string) => void;
  let resolveSynced!: () => void;
  let resolveClosed!: () => void;
  const authentication = new Promise<string>((resolve) => { resolveAuthentication = resolve; });
  const synced = new Promise<void>((resolve) => { resolveSynced = resolve; });
  const closed = new Promise<void>((resolve) => { resolveClosed = resolve; });
  const statusHistory: string[] = [];
  class CookieWebSocket extends WebSocket {
    constructor(url: string | URL) {
      super(url, { headers: { Cookie: cookie, Origin: origin } });
    }
  }
  const websocketProvider = new HocuspocusProviderWebsocket({
    url: websocketUrl,
    WebSocketPolyfill: CookieWebSocket,
    autoConnect: true,
    onStatus: ({ status }) => statusHistory.push(`socket-provider:${status}`),
    onOpen: () => statusHistory.push("websocket-provider-open"),
    onClose: ({ event }) => statusHistory.push(`websocket-provider-close:${event.code}`),
    onMaxAttemptsFailed: ({ error }) => statusHistory.push(`socket-failed:${error instanceof Error ? error.message : "unknown"}`),
    maxAttempts: 1,
    initialDelay: 0,
    delay: 20,
    minDelay: 20,
    maxDelay: 20,
    jitter: false,
    timeout: 5000,
  });
  const provider = new HocuspocusProvider({
    websocketProvider,
    name: collaborationDocumentName({ workspaceId: targetWorkspaceId, pageId, generation }),
    document,
    token: null,
    onAuthenticated: ({ scope }) => resolveAuthentication(scope),
    onAuthenticationFailed: ({ reason }) => { statusHistory.push(`auth-failed:${reason}`); resolveAuthentication("denied"); },
    onStatus: ({ status }) => statusHistory.push(status),
    onOpen: () => statusHistory.push("socket-open"),
    onSynced: () => resolveSynced(),
    onClose: ({ event }) => { statusHistory.push(`socket-close:${event.code}`); resolveClosed(); },
    onStateless: ({ payload }) => statusHistory.push(`stateless:${payload}`),
  });
  provider.attach();
  providers.add(provider);
  return { provider, websocketProvider, document, authentication, synced, closed, statusHistory, websocketUrl };
}

async function startServer() {
  server = createCollaborationServer({ port: 0, revalidateMs: 100 });
  const address = await server.listen();
  websocketUrl = `ws://127.0.0.1:${address.port}`;
  await new Promise<void>((resolve, reject) => {
    const probe = new WebSocket(websocketUrl, { headers: { Origin: baseURL } });
    const timeout = setTimeout(() => reject(new Error("Loopback WebSocket upgrade timed out.")), 2000);
    probe.once("open", () => {
      clearTimeout(timeout);
      probe.close();
      resolve();
    });
    probe.once("error", (error) => {
      clearTimeout(timeout);
      reject(new Error(`Loopback WebSocket upgrade failed: ${error.message}`));
    });
  });
}

async function startIsolatedProcess() {
  const listener = createServer();
  await new Promise<void>((resolve, reject) => {
    listener.once("error", reject);
    listener.listen(0, "127.0.0.1", resolve);
  });
  const address = listener.address();
  if (!address || typeof address === "string") throw new Error("Could not reserve a loopback port.");
  const port = address.port;
  await new Promise<void>((resolve, reject) => listener.close((error) => error ? reject(error) : resolve()));
  const child = spawn(process.execPath, ["--import", "tsx", "services/collaboration/cli.ts"], {
    env: { ...process.env, TSX_TSCONFIG_PATH: "services/collaboration/tsconfig.json", COLLABORATION_HOST: "127.0.0.1", COLLABORATION_PORT: String(port) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stdout.on("data", (data: Buffer) => { output += data.toString(); });
  child.stderr.on("data", (data: Buffer) => { output += data.toString(); });
  try {
    await waitFor(() => {
      if (child.exitCode !== null) throw new Error(`Isolated collaboration process exited: ${output}`);
      return output.includes("Notio collaboration listening") || false;
    }, "isolated collaboration process", 30000);
  } catch (error) {
    child.kill("SIGKILL");
    throw new Error(`Isolated collaboration process failed: ${output}`, { cause: error });
  }
  return { child, url: `ws://127.0.0.1:${port}` };
}

async function killIsolatedProcess(child: ChildProcess) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
  if (!child.kill("SIGKILL")) throw new Error("Could not terminate isolated collaboration process.");
  await waitForPromise(exited, "forced collaboration process termination");
}

describe("P009A Hocuspocus authorization and persistence", () => {
  beforeAll(async () => {
    const entries = await Promise.all(Object.entries(userEmails).map(async ([name, email]) => [
      name,
      await createUser(name, email),
    ] as const));
    userIds = Object.fromEntries(entries) as Record<keyof typeof userEmails, string>;
    workspaceId = randomUUID();
    otherWorkspaceId = randomUUID();
    legacyPageId = randomUUID();
    sharedPageId = randomUUID();
    privatePageId = randomUUID();
    persistenceFailurePageId = randomUUID();
    viewerReadPageId = randomUUID();
    viewerFirstPageId = randomUUID();
    viewerEditPageId = randomUUID();
    databasePageId = randomUUID();
    databaseRecordPageId = randomUUID();
    otherWorkspacePageId = randomUUID();
    historyPageId = randomUUID();
    databaseId = randomUUID();

    await prisma.workspace.createMany({ data: [
      { id: workspaceId, name: "Collaboration integration" },
      { id: otherWorkspaceId, name: "Other collaboration workspace" },
    ] });
    await prisma.workspaceMembership.createMany({ data: [
      { workspaceId, userId: userIds.owner, role: "OWNER" },
      { workspaceId, userId: userIds.editor, role: "EDITOR" },
      { workspaceId, userId: userIds.viewerRead, role: "VIEWER" },
      { workspaceId, userId: userIds.viewerEdit, role: "VIEWER" },
      { workspaceId: otherWorkspaceId, userId: userIds.otherOwner, role: "OWNER" },
    ] });
    await Promise.all([
      prisma.workspace.update({ where: { id: workspaceId }, data: { ownerUserId: userIds.owner } }),
      prisma.workspace.update({ where: { id: otherWorkspaceId }, data: { ownerUserId: userIds.otherOwner } }),
    ]);
    const originalContent = [
      { id: "legacy-paragraph", type: "paragraph", content: [{ type: "text", text: "Preserve this legacy page", styles: {} }] },
      { id: "legacy-heading", type: "heading", props: { level: 2 }, content: "Still JSON-CAS" },
    ];
    await prisma.page.createMany({ data: [
      { id: legacyPageId, workspaceId, title: "Legacy page", content: originalContent },
      { id: sharedPageId, workspaceId, title: "Shared editor page" },
      { id: privatePageId, workspaceId, title: "Editor private page" },
      { id: persistenceFailurePageId, workspaceId, title: "Collaboration persistence failure page" },
      { id: viewerReadPageId, workspaceId, title: "Viewer read page" },
      {
        id: viewerFirstPageId,
        workspaceId,
        title: "Viewer first collaboration reader",
        content: [
          { id: "reader-first-paragraph", type: "paragraph", content: [{ type: "text", text: "Readable before any editor opens", styles: {} }] },
          { id: "reader-first-heading", type: "heading", props: { level: 2 }, content: "Still valid legacy JSON" },
        ],
      },
      { id: viewerEditPageId, workspaceId, title: "Viewer edit grant page" },
      { id: databasePageId, workspaceId, title: "Shared database" },
      { id: databaseRecordPageId, workspaceId, title: "Shared database record" },
      { id: otherWorkspacePageId, workspaceId: otherWorkspaceId, title: "Foreign workspace page" },
      {
        id: historyPageId,
        workspaceId,
        title: "Version history page",
        content: [{ id: "history-base", type: "paragraph", content: "Initial verified content" }],
      },
    ] });
    await prisma.database.create({ data: { id: databaseId, workspaceId, pageId: databasePageId, title: "Collaboration database" } });
    await prisma.databaseRecord.create({ data: { workspaceId, databaseId, pageId: databaseRecordPageId, position: 0 } });
    await prisma.pageGrant.createMany({ data: [
      { workspaceId, pageId: sharedPageId, userId: userIds.editor, permission: "EDIT" },
      { workspaceId, pageId: persistenceFailurePageId, userId: userIds.editor, permission: "EDIT" },
      { workspaceId, pageId: viewerReadPageId, userId: userIds.viewerRead, permission: "READ" },
      { workspaceId, pageId: viewerFirstPageId, userId: userIds.viewerRead, permission: "READ" },
      { workspaceId, pageId: viewerEditPageId, userId: userIds.viewerEdit, permission: "EDIT" },
      { workspaceId, pageId: databasePageId, userId: userIds.viewerEdit, permission: "EDIT" },
      { workspaceId, pageId: historyPageId, userId: userIds.editor, permission: "EDIT" },
      { workspaceId, pageId: historyPageId, userId: userIds.viewerRead, permission: "READ" },
    ] });
    cookies = Object.fromEntries(await Promise.all(Object.entries(userEmails).map(async ([name, email]) => [name, await signInCookie(email)]))) as Record<keyof typeof userEmails, string>;
    const ownerSession = await prisma.session.findFirstOrThrow({ where: { userId: userIds.owner, expiresAt: { gt: new Date() } }, select: { id: true } });
    for (const pageId of [viewerReadPageId, viewerEditPageId, databaseRecordPageId]) {
      await authorizeCollaboration({ workspaceId, pageId, userId: userIds.owner, sessionId: ownerSession.id }, true, encodeLegacyContent);
    }
    await startServer();
  }, 30000);

  afterAll(async () => {
    for (const provider of providers) provider.destroy();
    await server.destroy();
    await prisma.pageMediaReference.deleteMany({ where: { workspaceId: { in: [workspaceId, otherWorkspaceId].filter(Boolean) } } });
    await prisma.workspace.deleteMany({ where: { id: { in: [workspaceId, otherWorkspaceId].filter(Boolean) } } });
    await prisma.user.deleteMany({ where: { id: { in: Object.values(userIds ?? {}) } } });
    await prisma.$disconnect();
  });

  it("seeds the first Yjs document without changing legacy JSON or allowing further CAS writes", async () => {
    const original = await prisma.page.findUniqueOrThrow({ where: { id: legacyPageId }, select: { content: true, revision: true } });
    const client = connect(cookies.owner, workspaceId, legacyPageId);
    try {
      const ownerScope = await waitForPromise(client.authentication, "owner authentication").catch(() => {
        throw new Error(`Owner WebSocket authentication timed out at ${client.websocketUrl}; provider states: ${client.statusHistory.join(",") || "none"}.`);
      });
      expect(ownerScope).toBe("read-write");
      await waitForPromise(client.synced, "legacy document sync");
      const current = await prisma.page.findUniqueOrThrow({ where: { id: legacyPageId }, select: { content: true, revision: true, contentMode: true } });
      expect(current.content).toEqual(original.content);
      expect(current.revision).toBe(original.revision);
      expect(current.contentMode).toBe("YJS");
      expect(readYDocAsBlocks(client.document)).toMatchObject([
        { id: "legacy-paragraph", content: [{ type: "text", text: "Preserve this legacy page" }] },
        { id: "legacy-heading", type: "heading", content: [{ type: "text", text: "Still JSON-CAS" }] },
      ]);
      const casResult = await withWorkspaceContext({ workspaceId, userId: userIds.owner, role: "OWNER" }, () =>
        savePageContent(legacyPageId, original.revision, original.content as never));
      expect(casResult.kind).toBe("collaboration-enabled");
    } finally {
      client.provider.destroy();
      client.document.destroy();
    }
  }, 20000);

  it("synchronizes concurrent clients and confirms durable updates before provider acknowledgement", async () => {
    const first = connect(cookies.editor, workspaceId, sharedPageId);
    const second = connect(cookies.editor, workspaceId, sharedPageId);
    try {
      expect(await waitForPromise(first.authentication, "first editor authentication")).toBe("read-write");
      expect(await waitForPromise(second.authentication, "second editor authentication")).toBe("read-write");
      await Promise.all([waitForPromise(first.synced, "first editor sync"), waitForPromise(second.synced, "second editor sync")]);
      const firstMap = first.document.getMap("parallel");
      const secondMap = second.document.getMap("parallel");
      firstMap.set("left", "one");
      secondMap.set("right", "two");
      await waitFor(() => firstMap.get("right") === "two" && secondMap.get("left") === "one", "convergent concurrent state");
      await waitFor(async () => await countCollaborationUpdates({ workspaceId, pageId: sharedPageId }) >= 2, "durable update log");
      await waitFor(() => !first.provider.hasUnsyncedChanges && !second.provider.hasUnsyncedChanges, "durable provider acknowledgement");
      const stored = await loadCollaborationDocument({ workspaceId, pageId: sharedPageId });
      expect(stored.getMap("parallel").toJSON()).toEqual({ left: "one", right: "two" });
      stored.destroy();
    } finally {
      first.provider.destroy();
      second.provider.destroy();
      first.document.destroy();
      second.document.destroy();
    }
  }, 20000);

  it("reconciles database, image, and file references atomically and rejects unavailable embeds", async () => {
    const ownerSession = await prisma.session.findFirstOrThrow({ where: { userId: userIds.owner, expiresAt: { gt: new Date() } }, select: { id: true } });
    const media = await prisma.mediaAsset.create({
      data: {
        workspaceId,
        createdByUserId: userIds.owner,
        originalFilename: "collaboration-reference.png",
        storageKey: `collaboration-reference/${randomUUID()}`,
        mimeType: "image/png",
        byteSize: 64,
        status: "STAGED",
      },
      select: { id: true },
    });
    const blocks = [
      { id: "collab-reference-database", type: "databaseEmbed", props: { databaseId, viewId: "" } },
      { id: "collab-reference-image", type: "image", props: { url: `/api/media/${media.id}`, name: "" } },
      { id: "collab-reference-file", type: "file", props: { url: `/api/media/${media.id}`, name: "collaboration-reference.png" } },
    ];
    const identity: CollaborationIdentity = { workspaceId, pageId: sharedPageId, userId: userIds.owner, sessionId: ownerSession.id };
    await authorizeCollaboration(identity, true, encodeLegacyContent);
    await prisma.$transaction((transaction) => syncDocumentReferences(transaction, identity, "OWNER", blocks), {
      isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
    });
    await expect(prisma.pageDatabaseReference.findFirstOrThrow({ where: { workspaceId, pageId: sharedPageId, databaseId, blockId: "collab-reference-database" } })).resolves.toBeTruthy();
    await expect(prisma.pageMediaReference.count({ where: { workspaceId, pageId: sharedPageId, mediaId: media.id } })).resolves.toBe(2);
    await expect(prisma.mediaAsset.findUniqueOrThrow({ where: { id: media.id }, select: { status: true } })).resolves.toEqual({ status: "ACTIVE" });

    await expect(prisma.$transaction((transaction) => syncDocumentReferences(transaction, identity, "OWNER", [
      { id: "unavailable-database-embed", type: "databaseEmbed", props: { databaseId: randomUUID(), viewId: "" } },
    ]), { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })).rejects.toThrow("A database embed is unavailable.");
    await expect(prisma.pageDatabaseReference.findFirstOrThrow({ where: { workspaceId, pageId: sharedPageId, databaseId, blockId: "collab-reference-database" } })).resolves.toBeTruthy();
    await expect(prisma.pageMediaReference.count({ where: { workspaceId, pageId: sharedPageId, mediaId: media.id } })).resolves.toBe(2);
  }, 20000);

  it("keeps a malformed WebSocket update unacknowledged when durable persistence fails", async () => {
    const client = connect(cookies.editor, workspaceId, persistenceFailurePageId);
    try {
      expect(await waitForPromise(client.authentication, "editor authentication before persistence failure")).toBe("read-write");
      await waitForPromise(client.synced, "editor initial sync before persistence failure");
      await waitFor(() => !client.provider.hasUnsyncedChanges, "initial sync durable acknowledgement before malformed update");
      await new Promise((resolve) => setTimeout(resolve, 50));
      const before = await countCollaborationUpdates({ workspaceId, pageId: persistenceFailurePageId });
      client.document.emit("update", [Uint8Array.from([255]), null, client.document, null as never]);
      await waitFor(() => client.statusHistory.includes("stateless:notio:persistence-error"), "server persistence error notification");
      expect(client.provider.hasUnsyncedChanges).toBe(true);
      expect(await countCollaborationUpdates({ workspaceId, pageId: persistenceFailurePageId })).toBe(before);
      const persisted = await loadCollaborationDocument({ workspaceId, pageId: persistenceFailurePageId });
      expect(readYDocAsBlocks(persisted)).not.toContainEqual(expect.objectContaining({ id: "malformed" }));
      expect(readYDocAsBlocks(persisted)).toHaveLength(1);
      persisted.destroy();
    } finally {
      client.provider.destroy();
      client.document.destroy();
    }
  }, 20000);

  it("replaces forged awareness identity with the authenticated session identity", async () => {
    const client = connect(cookies.editor, workspaceId, sharedPageId);
    try {
      expect(await waitForPromise(client.authentication, "editor authentication for awareness")).toBe("read-write");
      await waitForPromise(client.synced, "editor sync for awareness");
      const awareness = client.provider.awareness;
      expect(awareness).not.toBeNull();
      awareness?.setLocalStateField("user", { name: "Spoofed Owner", color: "#ffffff", userId: userIds.owner, email: "spoof@example.invalid" });

      const serverDocument = server.server.hocuspocus.documents.get(collaborationDocumentName({ workspaceId, pageId: sharedPageId }));
      const authenticatedUser = await waitFor(() => {
        const state = serverDocument?.awareness.getStates().get(awareness!.clientID);
        const user = state?.user;
        return typeof user === "object" && user !== null && !Array.isArray(user) ? user : false;
      }, "authenticated awareness identity");
      expect(authenticatedUser).toMatchObject({ name: "editor", userId: userIds.editor });
      expect(authenticatedUser.color).not.toBe("#ffffff");
      expect(authenticatedUser).not.toHaveProperty("email");
    } finally {
      client.provider.destroy();
      client.document.destroy();
    }
  }, 20000);

  it("removes a collaborator's awareness state when their WebSocket disconnects", async () => {
    const editor = connect(cookies.editor, workspaceId, sharedPageId);
    const owner = connect(cookies.owner, workspaceId, sharedPageId);
    try {
      expect(await waitForPromise(editor.authentication, "editor authentication for presence disconnect")).toBe("read-write");
      expect(await waitForPromise(owner.authentication, "owner authentication for presence disconnect")).toBe("read-write");
      await Promise.all([waitForPromise(editor.synced, "editor sync for presence disconnect"), waitForPromise(owner.synced, "owner sync for presence disconnect")]);
      const editorClientId = editor.provider.awareness?.clientID;
      const ownerClientId = owner.provider.awareness?.clientID;
      expect(editorClientId).toBeDefined();
      expect(ownerClientId).toBeDefined();
      editor.provider.awareness?.setLocalStateField("user", { name: "Spoofed Editor", color: "#ffffff", userId: userIds.owner });
      owner.provider.awareness?.setLocalStateField("user", { name: "Spoofed Owner", color: "#000000", userId: userIds.editor });
      const document = server.server.hocuspocus.documents.get(collaborationDocumentName({ workspaceId, pageId: sharedPageId }));
      await waitFor(() => document?.awareness.getStates().has(editorClientId!) && document.awareness.getStates().has(ownerClientId!), "both authenticated awareness states");

      editor.provider.destroy();
      await waitFor(() => !document?.awareness.getStates().has(editorClientId!), "editor presence removal after disconnect");
      expect(document?.awareness.getStates().has(ownerClientId!)).toBe(true);
    } finally {
      owner.provider.destroy();
      editor.document.destroy();
      owner.document.destroy();
    }
  }, 20000);

  it("lets the first READ Viewer initialize and read a legacy page without gaining write access", async () => {
    const original = await prisma.page.findUniqueOrThrow({ where: { id: viewerFirstPageId }, select: { content: true, revision: true, contentMode: true } });
    expect(original.contentMode).toBe("JSON_CAS");
    expect(await prisma.collaborationDocument.count({ where: { workspaceId, pageId: viewerFirstPageId } })).toBe(0);

    const client = connect(cookies.viewerRead, workspaceId, viewerFirstPageId);
    try {
      expect(await waitForPromise(client.authentication, "first READ Viewer authentication")).toBe("readonly");
      await waitForPromise(client.synced, "first READ Viewer legacy content sync");
      expect(readYDocAsBlocks(client.document)).toMatchObject([
        { id: "reader-first-paragraph", content: [{ type: "text", text: "Readable before any editor opens" }] },
        { id: "reader-first-heading", type: "heading", content: [{ type: "text", text: "Still valid legacy JSON" }] },
      ]);

      const transitioned = await prisma.page.findUniqueOrThrow({ where: { id: viewerFirstPageId }, select: { content: true, revision: true, contentMode: true } });
      expect(transitioned).toMatchObject({ content: original.content, revision: original.revision, contentMode: "YJS" });
      expect(await prisma.collaborationDocument.count({ where: { workspaceId, pageId: viewerFirstPageId } })).toBe(1);
      expect(await countCollaborationUpdates({ workspaceId, pageId: viewerFirstPageId })).toBe(0);

      client.document.getMap("viewer-first-write-attempt").set("should-not-persist", true);
      await new Promise((resolve) => setTimeout(resolve, 200));
      const serverDocument = server.server.hocuspocus.documents.get(collaborationDocumentName({ workspaceId, pageId: viewerFirstPageId }));
      expect(serverDocument?.getMap("viewer-first-write-attempt").size ?? 0).toBe(0);
      expect(await countCollaborationUpdates({ workspaceId, pageId: viewerFirstPageId })).toBe(0);
    } finally {
      client.provider.destroy();
      client.document.destroy();
    }
  }, 20000);

  it("rejects private and cross-workspace document names before loading content", async () => {
    const privatePage = connect(cookies.editor, workspaceId, privatePageId);
    const crossWorkspace = connect(cookies.owner, workspaceId, otherWorkspacePageId);
    const anonymous = connect("", workspaceId, sharedPageId);
    const crossSite = connect(cookies.owner, workspaceId, sharedPageId, new Y.Doc(), "https://attacker.invalid");
    try {
      expect(await waitForPromise(privatePage.authentication, "private-page denial")).toBe("denied");
      expect(await waitForPromise(crossWorkspace.authentication, "cross-workspace denial")).toBe("denied");
      expect(await waitForPromise(anonymous.authentication, "anonymous denial")).toBe("denied");
      expect(await waitForPromise(crossSite.authentication, "cross-site origin denial")).toBe("denied");
      expect(await prisma.collaborationDocument.count({ where: { workspaceId, pageId: privatePageId } })).toBe(0);
      expect(await prisma.collaborationDocument.count({ where: { workspaceId, pageId: otherWorkspacePageId } })).toBe(0);
    } finally {
      privatePage.provider.destroy();
      crossWorkspace.provider.destroy();
      anonymous.provider.destroy();
      crossSite.provider.destroy();
      privatePage.document.destroy();
      crossWorkspace.document.destroy();
      anonymous.document.destroy();
      crossSite.document.destroy();
    }
  }, 20000);

  it("keeps READ Viewers read-only for both READ and stored EDIT grants", async () => {
    const readViewerSession = await prisma.session.findFirstOrThrow({ where: { userId: userIds.viewerRead }, select: { id: true } });
    const editViewerSession = await prisma.session.findFirstOrThrow({ where: { userId: userIds.viewerEdit }, select: { id: true } });
    expect(await authorizeCollaboration({ workspaceId, pageId: viewerReadPageId, userId: userIds.viewerRead, sessionId: readViewerSession.id }))
      .toMatchObject({ canWrite: false });
    expect(await authorizeCollaboration({ workspaceId, pageId: viewerEditPageId, userId: userIds.viewerEdit, sessionId: editViewerSession.id }))
      .toMatchObject({ canWrite: false });
    expect(await authorizeCollaboration({ workspaceId, pageId: databaseRecordPageId, userId: userIds.viewerEdit, sessionId: editViewerSession.id }))
      .toMatchObject({ canWrite: false });
    const readViewer = connect(cookies.viewerRead, workspaceId, viewerReadPageId);
    const editViewer = connect(cookies.viewerEdit, workspaceId, viewerEditPageId);
    const recordViewer = connect(cookies.viewerEdit, workspaceId, databaseRecordPageId);
    try {
      expect(await waitForPromise(readViewer.authentication, "READ Viewer authentication")).toBe("readonly");
      expect(await waitForPromise(editViewer.authentication, "EDIT-granted Viewer authentication")).toBe("readonly");
      expect(await waitForPromise(recordViewer.authentication, "database-record Viewer authentication")).toBe("readonly");
      await Promise.all([
        waitForPromise(readViewer.synced, "READ Viewer sync"),
        waitForPromise(editViewer.synced, "EDIT-granted Viewer sync"),
        waitForPromise(recordViewer.synced, "database-record Viewer sync"),
      ]);
      const before = await Promise.all([
        countCollaborationUpdates({ workspaceId, pageId: viewerReadPageId }),
        countCollaborationUpdates({ workspaceId, pageId: viewerEditPageId }),
        countCollaborationUpdates({ workspaceId, pageId: databaseRecordPageId }),
      ]);
      readViewer.document.getMap("viewer-attempt").set("read", true);
      editViewer.document.getMap("viewer-attempt").set("edit", true);
      recordViewer.document.getMap("viewer-attempt").set("inherited-edit", true);
      await new Promise((resolve) => setTimeout(resolve, 200));
      const serverRead = server.server.hocuspocus.documents.get(collaborationDocumentName({ workspaceId, pageId: viewerReadPageId }));
      const serverEdit = server.server.hocuspocus.documents.get(collaborationDocumentName({ workspaceId, pageId: viewerEditPageId }));
      const serverRecord = server.server.hocuspocus.documents.get(collaborationDocumentName({ workspaceId, pageId: databaseRecordPageId }));
      expect(serverRead?.getMap("viewer-attempt").size ?? 0).toBe(0);
      expect(serverEdit?.getMap("viewer-attempt").size ?? 0).toBe(0);
      expect(serverRecord?.getMap("viewer-attempt").size ?? 0).toBe(0);
      expect(await Promise.all([
        countCollaborationUpdates({ workspaceId, pageId: viewerReadPageId }),
        countCollaborationUpdates({ workspaceId, pageId: viewerEditPageId }),
        countCollaborationUpdates({ workspaceId, pageId: databaseRecordPageId }),
      ])).toEqual(before);
    } finally {
      readViewer.provider.destroy();
      editViewer.provider.destroy();
      recordViewer.provider.destroy();
      readViewer.document.destroy();
      editViewer.document.destroy();
      recordViewer.document.destroy();
    }
  }, 20000);

  it("closes an active connection immediately after a page grant is revoked", async () => {
    const client = connect(cookies.editor, workspaceId, sharedPageId);
    try {
      expect(await waitForPromise(client.authentication, "editor authentication")).toBe("read-write");
      await waitForPromise(client.synced, "editor sync");
      await prisma.pageGrant.delete({ where: { workspaceId_pageId_userId: { workspaceId, pageId: sharedPageId, userId: userIds.editor } } });
      await waitForPromise(client.closed, "connection close after grant revocation", 5000);
      await waitFor(() => client.statusHistory.includes("stateless:notio:access-revoked"), "explicit server access-revoked event");
      const updates = await countCollaborationUpdates({ workspaceId, pageId: sharedPageId });
      client.document.getMap("revoked").set("blocked", true);
      await new Promise((resolve) => setTimeout(resolve, 150));
      expect(await countCollaborationUpdates({ workspaceId, pageId: sharedPageId })).toBe(updates);
      await prisma.pageGrant.create({ data: { workspaceId, pageId: sharedPageId, userId: userIds.editor, permission: "EDIT" } });
    } finally {
      client.provider.destroy();
      client.document.destroy();
    }
  }, 20000);

  it("closes an active connection after its Better Auth session expires", async () => {
    const client = connect(cookies.viewerRead, workspaceId, viewerReadPageId);
    try {
      expect(await waitForPromise(client.authentication, "Viewer authentication")).toBe("readonly");
      await waitForPromise(client.synced, "Viewer sync");
      await prisma.session.updateMany({ where: { userId: userIds.viewerRead }, data: { expiresAt: new Date(Date.now() - 1000) } });
      await waitForPromise(client.closed, "connection close after session expiry", 5000);
      await waitFor(() => client.statusHistory.includes("stateless:notio:access-revoked"), "explicit session-expired event");
    } finally {
      client.provider.destroy();
      client.document.destroy();
    }
  }, 20000);

  it("closes active connections when an account is disabled or its session is revoked", async () => {
    const disabledAccount = connect(cookies.viewerEdit, workspaceId, viewerEditPageId);
    try {
      expect(await waitForPromise(disabledAccount.authentication, "Viewer authentication before account disable")).toBe("readonly");
      await waitForPromise(disabledAccount.synced, "Viewer sync before account disable");
      const beforeDisabledWrite = await countCollaborationUpdates({ workspaceId, pageId: viewerEditPageId });
      await prisma.user.update({ where: { id: userIds.viewerEdit }, data: { accountStatus: "DISABLED" } });
      disabledAccount.document.getMap("disabled-account").set("blocked", true);
      await waitForPromise(disabledAccount.closed, "connection close after account disable");
      expect(await countCollaborationUpdates({ workspaceId, pageId: viewerEditPageId })).toBe(beforeDisabledWrite);
    } finally {
      disabledAccount.provider.destroy();
      disabledAccount.document.destroy();
      await prisma.user.update({ where: { id: userIds.viewerEdit }, data: { accountStatus: "ACTIVE" } });
    }

    const editorSession = await prisma.session.findFirstOrThrow({ where: { userId: userIds.editor }, select: { id: true } });
    const revokedSession = connect(cookies.editor, workspaceId, sharedPageId);
    try {
      expect(await waitForPromise(revokedSession.authentication, "Editor authentication before session revoke")).toBe("read-write");
      await waitForPromise(revokedSession.synced, "Editor sync before session revoke");
      await prisma.session.delete({ where: { id: editorSession.id } });
      await waitForPromise(revokedSession.closed, "connection close after session revoke");
      cookies.editor = await signInCookie(userEmails.editor);
    } finally {
      revokedSession.provider.destroy();
      revokedSession.document.destroy();
    }
  }, 20000);

  it("replays committed updates after clean server restart and client reconnect", async () => {
    const identitySession = await prisma.session.findFirstOrThrow({ where: { userId: userIds.owner }, select: { id: true } });
    const identity: CollaborationIdentity = { workspaceId, pageId: sharedPageId, userId: userIds.owner, sessionId: identitySession.id };
    await authorizeCollaboration(identity, true, encodeLegacyContent);
    const updateDocument = new Y.Doc();
    updateDocument.getMap("restart").set("committed", "survives");
    const update = Y.encodeStateAsUpdate(updateDocument);
    await appendCollaborationUpdate(identity, update);
    updateDocument.destroy();

    await server.destroy();
    await startServer();
    const client = connect(cookies.owner, workspaceId, sharedPageId);
    try {
      expect(await waitForPromise(client.authentication, "post-restart owner authentication")).toBe("read-write");
      await waitForPromise(client.synced, "post-restart document sync");
      expect(client.document.getMap("restart").get("committed")).toBe("survives");
    } finally {
      client.provider.destroy();
      client.document.destroy();
    }
  }, 20000);

  it("deduplicates repeated updates and compacts them losslessly", async () => {
    const identitySession = await prisma.session.findFirstOrThrow({ where: { userId: userIds.owner }, select: { id: true } });
    const identity: CollaborationIdentity = { workspaceId, pageId: viewerReadPageId, userId: userIds.owner, sessionId: identitySession.id };
    await authorizeCollaboration(identity, true, encodeLegacyContent);
    const duplicateDocument = new Y.Doc();
    duplicateDocument.getMap("dedupe").set("same", "update");
    const duplicateUpdate = Y.encodeStateAsUpdate(duplicateDocument);
    expect((await appendCollaborationUpdate(identity, duplicateUpdate)).kind).toBe("stored");
    expect((await appendCollaborationUpdate(identity, duplicateUpdate)).kind).toBe("duplicate");
    duplicateDocument.destroy();

    const compactIdentity: CollaborationIdentity = { ...identity, pageId: viewerEditPageId };
    await authorizeCollaboration(compactIdentity, true, encodeLegacyContent);
    const source = new Y.Doc();
    const map = source.getMap("compact");
    for (let index = 0; index < 64; index += 1) {
      map.set(`key-${index}`, index);
      await appendCollaborationUpdate(compactIdentity, Y.encodeStateAsUpdate(source));
    }
    expect(await compactCollaborationDocument({ workspaceId, pageId: viewerEditPageId })).toBe(true);
    expect(await countCollaborationUpdates({ workspaceId, pageId: viewerEditPageId })).toBe(0);
    const rebuilt = await loadCollaborationDocument({ workspaceId, pageId: viewerEditPageId });
    expect(rebuilt.getMap("compact").size).toBe(64);
    expect(rebuilt.getMap("compact").get("key-63")).toBe(63);
    source.destroy();
    rebuilt.destroy();
  }, 30000);

  it("preserves immutable checkpoints through compaction and restores into a fenced live generation", async () => {
    const ownerSession = await prisma.session.findFirstOrThrow({ where: { userId: userIds.owner, expiresAt: { gt: new Date() } }, select: { id: true } });
    const ownerIdentity: CollaborationIdentity = { workspaceId, pageId: historyPageId, userId: userIds.owner, sessionId: ownerSession.id, generation: 0 };
    await authorizeCollaboration(ownerIdentity, true, encodeLegacyContent);
    const initialList = await listPageVersions(ownerIdentity);
    const initialVersion = initialList.versions.find(({ kind }) => kind === "INITIAL");
    expect(initialVersion).toBeDefined();
    const immutableInitial = await getPageVersion(ownerIdentity, initialVersion!.id);
    expect(immutableInitial?.blocks).toMatchObject([{ id: "history-base", content: "Initial verified content" }]);
    await prisma.pageVersion.updateMany({
      where: { id: initialVersion!.id },
      data: { createdAt: new Date("2000-01-01T00:00:00.000Z") },
    });

    const source = await loadCollaborationDocument(ownerIdentity);
    const text = findXmlText(source.getXmlFragment("prosemirror"));
    expect(text).not.toBeNull();
    text!.insert(text!.length, " with a durable edit");
    await appendCollaborationUpdate(ownerIdentity, Y.encodeStateAsUpdate(source));
    expect(await compactCollaborationDocument(ownerIdentity)).toBe(true);
    expect(await countCollaborationUpdates(ownerIdentity)).toBe(1);
    const earlyCheckpoint = await prisma.pageVersion.findFirstOrThrow({
      where: { workspaceId, pageId: historyPageId, documentGeneration: 0, kind: "AUTOMATIC" },
      select: { content: true },
    });
    expect(earlyCheckpoint.content).toMatchObject([{ id: "history-base", content: [{ type: "text", text: "Initial verified content with a durable edit" }] }]);
    const stressMap = source.getMap("history-compaction");
    for (let index = 0; index < 63; index += 1) {
      stressMap.set(`entry-${index}`, index);
      await appendCollaborationUpdate(ownerIdentity, Y.encodeStateAsUpdate(source));
    }
    const checkpointStartedAt = performance.now();
    expect(await compactCollaborationDocument(ownerIdentity)).toBe(true);
    const checkpointDurationMs = performance.now() - checkpointStartedAt;
    expect(await countCollaborationUpdates(ownerIdentity)).toBe(0);
    const compactedHistory = await listPageVersions(ownerIdentity);
    const automaticVersion = compactedHistory.versions.find(({ kind }) => kind === "AUTOMATIC");
    expect(automaticVersion).toBeDefined();
    const compactedBytes = await prisma.$queryRaw<Array<{ snapshot_bytes: bigint; update_log_bytes: bigint }>>(Prisma.sql`
      SELECT
        COALESCE((SELECT pg_column_size(snapshot_state)::bigint FROM collaboration_documents WHERE workspace_id = ${workspaceId}::uuid AND page_id = ${historyPageId}::uuid), 0)::bigint AS snapshot_bytes,
        COALESCE((SELECT SUM(pg_column_size(update_bytes))::bigint FROM collaboration_updates WHERE workspace_id = ${workspaceId}::uuid AND page_id = ${historyPageId}::uuid), 0)::bigint AS update_log_bytes
    `);
    expect(compactedBytes[0].update_log_bytes).toBe(BigInt(0));
    expect((await getPageVersion(ownerIdentity, automaticVersion!.id))?.blocks).toMatchObject([
      { id: "history-base", content: [{ type: "text", text: "Initial verified content with a durable edit" }] },
    ]);
    const immutableAfterCompaction = await getPageVersion(ownerIdentity, initialVersion!.id);
    expect(immutableAfterCompaction?.blocks).toEqual(immutableInitial?.blocks);

    const previewStartedAt = performance.now();
    await getPageVersion(ownerIdentity, automaticVersion!.id);
    const previewDurationMs = performance.now() - previewStartedAt;
    const staleEditor = connect(cookies.editor, workspaceId, historyPageId);
    const staleOwner = connect(cookies.owner, workspaceId, historyPageId);
    let restoredEditor: ReturnType<typeof connect> | undefined;
    let restoredOwner: ReturnType<typeof connect> | undefined;
    try {
      expect(await waitForPromise(staleEditor.authentication, "stale editor authentication")).toBe("read-write");
      expect(await waitForPromise(staleOwner.authentication, "stale owner authentication")).toBe("read-write");
      await Promise.all([waitForPromise(staleEditor.synced, "stale editor sync"), waitForPromise(staleOwner.synced, "stale owner sync")]);

      const stateVectorBeforeRestore = Y.decodeStateVector(Y.encodeStateVector(staleOwner.document));
      const restoreStartedAt = performance.now();
      const restored = await restorePageVersion(ownerIdentity, initialVersion!.id, 0);
      const restoreDurationMs = performance.now() - restoreStartedAt;
      expect(restored).toMatchObject({ kind: "restored", generation: 1 });
      await Promise.all([waitForPromise(staleEditor.closed, "old editor generation close"), waitForPromise(staleOwner.closed, "old owner generation close")]);
      await expect(loadCollaborationDocument(ownerIdentity)).rejects.toThrow("epoch changed");
      await expect(appendCollaborationUpdate(ownerIdentity, Y.encodeStateAsUpdate(source))).rejects.toThrow("epoch changed");
      expect(await compactCollaborationDocument(ownerIdentity)).toBe(false);

      restoredEditor = connect(cookies.editor, workspaceId, historyPageId, new Y.Doc(), baseURL, 1);
      restoredOwner = connect(cookies.owner, workspaceId, historyPageId, new Y.Doc(), baseURL, 1);
      expect(await waitForPromise(restoredEditor.authentication, "new editor generation authentication")).toBe("read-write");
      expect(await waitForPromise(restoredOwner.authentication, "new owner generation authentication")).toBe("read-write");
      await Promise.all([waitForPromise(restoredEditor.synced, "new editor generation sync"), waitForPromise(restoredOwner.synced, "new owner generation sync")]);
      const stateVectorAfterRestore = Y.decodeStateVector(Y.encodeStateVector(restoredOwner.document));
      for (const [clientId, clock] of stateVectorBeforeRestore) {
        expect(stateVectorAfterRestore.get(clientId)).toBeGreaterThanOrEqual(clock);
      }
      expect(restoredOwner.document.getMap("history-compaction").get("entry-62")).toBe(62);
      expect(readYDocAsBlocks(restoredEditor.document)).toMatchObject([
        { id: "history-base", content: [{ type: "text", text: "Initial verified content" }] },
      ]);
      expect(readYDocAsBlocks(restoredOwner.document)).toEqual(readYDocAsBlocks(restoredEditor.document));
      const restoredRows = await prisma.pageVersion.findMany({
        where: { workspaceId, pageId: historyPageId },
        orderBy: [{ documentGeneration: "asc" }, { sourceSequence: "asc" }],
        select: { kind: true, documentGeneration: true, actorUserId: true },
      });
      expect(restoredRows).toContainEqual({ kind: "PRE_RESTORE", documentGeneration: 0, actorUserId: userIds.owner });
      expect(restoredRows).toContainEqual({ kind: "RESTORE", documentGeneration: 1, actorUserId: userIds.owner });
      expect(restoredRows.some(({ kind, documentGeneration }) => kind === "INITIAL" && documentGeneration === 0)).toBe(true);
      const storage = await prisma.$queryRaw<Array<{ version_count: bigint; json_bytes: bigint }>>(Prisma.sql`
        SELECT COUNT(*)::bigint AS version_count, COALESCE(SUM(pg_column_size(content_json)), 0)::bigint AS json_bytes
        FROM page_versions WHERE workspace_id = ${workspaceId}::uuid AND page_id = ${historyPageId}::uuid
      `);
      process.stdout.write(`P009C_METRICS ${JSON.stringify({
        updatesBeforeCompaction: 64,
        checkpointDurationMs: Number(checkpointDurationMs.toFixed(2)),
        previewDurationMs: Number(previewDurationMs.toFixed(2)),
        restoreDurationMs: Number(restoreDurationMs.toFixed(2)),
        versionRows: Number(storage[0].version_count),
        versionJsonBytes: Number(storage[0].json_bytes),
        compactedSnapshotBytes: Number(compactedBytes[0].snapshot_bytes),
        updateLogBytesAfterCompaction: Number(compactedBytes[0].update_log_bytes),
      })}\n`);
    } finally {
      staleEditor.provider.destroy();
      staleOwner.provider.destroy();
      restoredEditor?.provider.destroy();
      restoredOwner?.provider.destroy();
      source.destroy();
      staleEditor.document.destroy();
      staleOwner.document.destroy();
      restoredEditor?.document.destroy();
      restoredOwner?.document.destroy();
    }
  }, 30000);

  it("authorizes history per page and hides inaccessible historical references", async () => {
    cookies.owner = await signInCookie(userEmails.owner);
    cookies.viewerRead = await signInCookie(userEmails.viewerRead);
    cookies.otherOwner = await signInCookie(userEmails.otherOwner);
    const ownerSession = await prisma.session.findFirstOrThrow({ where: { userId: userIds.owner, expiresAt: { gt: new Date() } }, select: { id: true } });
    const viewerSession = await prisma.session.findFirstOrThrow({ where: { userId: userIds.viewerRead, expiresAt: { gt: new Date() } }, select: { id: true } });
    const otherOwnerSession = await prisma.session.findFirstOrThrow({ where: { userId: userIds.otherOwner, expiresAt: { gt: new Date() } }, select: { id: true } });
    const ownerIdentity: CollaborationIdentity = { workspaceId, pageId: historyPageId, userId: userIds.owner, sessionId: ownerSession.id, generation: 1 };
    const viewerIdentity: CollaborationIdentity = { ...ownerIdentity, userId: userIds.viewerRead, sessionId: viewerSession.id };
    const foreignIdentity: CollaborationIdentity = { ...ownerIdentity, workspaceId: otherWorkspaceId, userId: userIds.otherOwner, sessionId: otherOwnerSession.id };
    const media = await prisma.mediaAsset.create({
      data: {
        workspaceId,
        createdByUserId: userIds.owner,
        originalFilename: "history-private.png",
        storageKey: `history-private/${randomUUID()}`,
        mimeType: "image/png",
        byteSize: 64,
        status: "ACTIVE",
      },
      select: { id: true },
    });
    await prisma.pageMediaReference.create({
      data: { workspaceId, pageId: privatePageId, mediaId: media.id, blockId: "private-history-image" },
    });
    const blocks = [
      { id: "private-history-image", type: "image", props: { url: `/api/media/${media.id}`, name: "" } },
      { id: "private-history-database", type: "databaseEmbed", props: { databaseId, viewId: "" } },
    ];
    const version = await prisma.pageVersion.create({
      data: {
        workspaceId,
        pageId: historyPageId,
        documentGeneration: 1,
        sourceSequence: BigInt(0),
        kind: "MANUAL",
        content: blocks as Prisma.InputJsonValue,
        contentHash: createHash("sha256").update(JSON.stringify(blocks)).digest("hex"),
        actorUserId: userIds.owner,
      },
      select: { id: true },
    });

    const viewerHistory = await listPageVersions(viewerIdentity);
    expect(viewerHistory.versions.some(({ id }) => id === version.id)).toBe(true);
    expect((await getPageVersion(viewerIdentity, version.id))?.unavailableReferences).toBe(2);
    const preview = await getPageVersion(viewerIdentity, version.id);
    expect(JSON.stringify(preview)).not.toContain(media.id);
    expect(JSON.stringify(preview)).not.toContain(databaseId);
    expect(await restorePageVersion(viewerIdentity, version.id, 1)).toMatchObject({ kind: "forbidden" });
    await expect(listPageVersions(foreignIdentity)).rejects.toThrow("Collaboration access denied.");

    await prisma.pageGrant.create({ data: { workspaceId, pageId: privatePageId, userId: userIds.viewerRead, permission: "READ" } });
    try {
      expect((await getPageVersion(viewerIdentity, version.id))?.unavailableReferences).toBe(1);
      await prisma.page.update({ where: { id: privatePageId }, data: { deletedAt: new Date() } });
      const deletedPagePreview = await getPageVersion(viewerIdentity, version.id);
      expect(deletedPagePreview?.unavailableReferences).toBe(2);
      expect(JSON.stringify(deletedPagePreview)).not.toContain(media.id);
      expect((await getPageVersion(ownerIdentity, version.id))?.unavailableReferences).toBe(1);
    } finally {
      await prisma.page.update({ where: { id: privatePageId }, data: { deletedAt: null } });
      await prisma.pageGrant.delete({ where: { workspaceId_pageId_userId: { workspaceId, pageId: privatePageId, userId: userIds.viewerRead } } });
    }

    await prisma.mediaAsset.update({ where: { id: media.id }, data: { status: "DELETE_PENDING" } });
    await prisma.database.update({ where: { id: databaseId }, data: { deletedAt: new Date() } });
    expect(await restorePageVersion(ownerIdentity, version.id, 1)).toMatchObject({ kind: "unavailable-references", count: 2 });
    expect(await prisma.collaborationDocument.findUniqueOrThrow({ where: { pageId_workspaceId: { pageId: historyPageId, workspaceId } }, select: { generation: true } })).toEqual({ generation: 1 });
    expect(await prisma.pageVersion.count({ where: { workspaceId, pageId: historyPageId, documentGeneration: 1, kind: "PRE_RESTORE" } })).toBe(0);
    const restored = await restorePageVersion(ownerIdentity, version.id, 1, true);
    expect(restored).toMatchObject({ kind: "restored", generation: 2, omittedReferences: 2 });
    const safeDocument = await loadCollaborationDocument({ workspaceId, pageId: historyPageId, generation: 2 });
    expect(readYDocAsBlocks(safeDocument)).toMatchObject([
      { id: "private-history-image", type: "paragraph", content: [{ type: "text", text: "Mediendatei nicht mehr verfügbar." }] },
      { id: "private-history-database", type: "paragraph", content: [{ type: "text", text: "Eingebettete Datenbank nicht mehr verfügbar." }] },
    ]);
    safeDocument.destroy();
  }, 30000);

  it("retries history listing after a real serializable document conflict", async () => {
    const pageId = randomUUID();
    await prisma.page.create({ data: { id: pageId, workspaceId, title: "History conflict", content: [{ id: "history-conflict", type: "paragraph", content: "Original" }] } });
    const session = await prisma.session.findFirstOrThrow({ where: { userId: userIds.owner, expiresAt: { gt: new Date() } }, select: { id: true } });
    const identity: CollaborationIdentity = { workspaceId, pageId, userId: userIds.owner, sessionId: session.id, generation: 0 };
    await authorizeCollaboration(identity, true, encodeLegacyContent);
    const ready = Promise.withResolvers<number>();
    const release = Promise.withResolvers<void>();
    const blocker = prisma.$transaction(async (transaction) => {
      const [backend] = await transaction.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`;
      await transaction.$queryRaw(Prisma.sql`SELECT page_id FROM collaboration_documents WHERE workspace_id = ${workspaceId}::uuid AND page_id = ${pageId}::uuid FOR UPDATE`);
      ready.resolve(backend.pid);
      await release.promise;
      await transaction.collaborationDocument.update({ where: { pageId_workspaceId: { pageId, workspaceId } }, data: { updatedAt: new Date() } });
    }, { timeout: 30000 });
    const transactionSpy = vi.spyOn(prisma, "$transaction");
    try {
      const blockerPid = await waitForPromise(ready.promise, "history conflict row lock");
      const history = listPageVersions(identity);
      void history.catch(() => {});
      await waitFor(async () => {
        const rows = await prisma.$queryRaw<Array<{ waiting: boolean }>>(Prisma.sql`
          SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database()
            AND ${blockerPid} = ANY(pg_blocking_pids(pid)) AND query LIKE '%snapshot_sequence, next_sequence%'
            AND query LIKE '%FOR UPDATE%') AS waiting
        `);
        return rows[0].waiting;
      }, "history transaction waiting on document lock", 15000);
      release.resolve();
      await blocker;
      expect((await history).versions.some(({ kind }) => kind === "INITIAL")).toBe(true);
      expect(transactionSpy).toHaveBeenCalledTimes(2);
    } finally {
      release.resolve();
      await blocker;
      transactionSpy.mockRestore();
    }
  }, 45000);

  it("preserves every confirmed write racing with a restore", async () => {
    cookies.owner = await signInCookie(userEmails.owner);
    const ownerSession = await prisma.session.findFirstOrThrow({ where: { userId: userIds.owner, expiresAt: { gt: new Date() } }, select: { id: true } });
    const pageId = randomUUID();
    await prisma.page.create({
      data: { id: pageId, workspaceId, title: "Concurrent restore", content: [{ id: "concurrent-block", type: "paragraph", content: "Before" }] },
    });
    const identity: CollaborationIdentity = { workspaceId, pageId, userId: userIds.owner, sessionId: ownerSession.id, generation: 0 };
    await authorizeCollaboration(identity, true, encodeLegacyContent);
    const initial = (await listPageVersions(identity)).versions.find(({ kind }) => kind === "INITIAL");
    expect(initial).toBeDefined();
    const source = await loadCollaborationDocument(identity);
    try {
      const text = findXmlText(source.getXmlFragment("prosemirror"));
      expect(text).not.toBeNull();
      text!.insert(text!.length, " confirmed concurrent edit");
      const [writeResult, restoreResult] = await Promise.allSettled([
        appendCollaborationUpdate(identity, Y.encodeStateAsUpdate(source)),
        restorePageVersion(identity, initial!.id, 0),
      ]);
      expect(restoreResult.status).toBe("fulfilled");
      if (restoreResult.status !== "fulfilled") throw restoreResult.reason;
      expect(restoreResult.value.kind).toBe("restored");
      const beforeRestore = await prisma.pageVersion.findFirstOrThrow({ where: { workspaceId, pageId, kind: "PRE_RESTORE" } });
      if (writeResult.status === "fulfilled") {
        expect(writeResult.value.kind).toBe("stored");
        expect(JSON.stringify(beforeRestore.content)).toContain("confirmed concurrent edit");
      } else {
        expect(writeResult.reason).toBeInstanceOf(Error);
      }
    } finally {
      source.destroy();
    }
  }, 20000);

  it("creates attributed manual versions and keeps READ grants preview-only", async () => {
    cookies.owner = await signInCookie(userEmails.owner);
    cookies.viewerRead = await signInCookie(userEmails.viewerRead);
    const ownerSession = await prisma.session.findFirstOrThrow({ where: { userId: userIds.owner, expiresAt: { gt: new Date() } }, select: { id: true } });
    const viewerSession = await prisma.session.findFirstOrThrow({ where: { userId: userIds.viewerRead, expiresAt: { gt: new Date() } }, select: { id: true } });
    const ownerIdentity: CollaborationIdentity = { workspaceId, pageId: viewerFirstPageId, userId: userIds.owner, sessionId: ownerSession.id, generation: 0 };
    const viewerIdentity: CollaborationIdentity = { ...ownerIdentity, userId: userIds.viewerRead, sessionId: viewerSession.id };
    const source = await loadCollaborationDocument(ownerIdentity);
    const text = findXmlText(source.getXmlFragment("prosemirror"));
    expect(text).not.toBeNull();
    text!.insert(text!.length, " Manual checkpoint content.");
    await appendCollaborationUpdate(ownerIdentity, Y.encodeStateAsUpdate(source));
    source.destroy();
    const manual = await createManualPageVersion(ownerIdentity);
    expect(manual.kind).toBe("created");
    if (manual.kind !== "created") throw new Error("Changed content did not create a manual page version.");
    expect(manual.version).toMatchObject({ kind: "MANUAL", actorUserId: userIds.owner, documentGeneration: 0 });
    const history = await listPageVersions(ownerIdentity);
    expect(history.versions[0].id).toBe(manual.version.id);
    expect(history.versions[0].authorName).toBe("owner");
    expect(await createManualPageVersion(viewerIdentity)).toEqual({ kind: "forbidden" });
    await expect(getPageVersion(viewerIdentity, manual.version.id)).resolves.toMatchObject({ id: manual.version.id, authorName: "owner" });

    await prisma.pageVersion.createMany({
      data: Array.from({ length: 20 }, (_, index) => ({
        workspaceId,
        pageId: viewerFirstPageId,
        documentGeneration: 0,
        sourceSequence: BigInt(100 + index),
        kind: "MANUAL" as const,
        content: [{ id: `daily-manual-${index}`, type: "paragraph", content: `Manual ${index}` }] as Prisma.InputJsonValue,
        contentHash: createHash("sha256").update(`Manual ${index}`).digest("hex"),
        actorUserId: userIds.owner,
        actorNameSnapshot: "owner",
      })),
    });
    expect(await createManualPageVersion(ownerIdentity)).toEqual({ kind: "rate-limited" });
  }, 20000);

  it("recovers confirmed snapshots and history after a hard collaboration process crash", async () => {
    const previousUrl = websocketUrl;
    const pageId = randomUUID();
    await prisma.page.create({ data: { id: pageId, workspaceId, title: "Crash recovery", content: [{ id: "crash-block", type: "paragraph", content: "Original" }] } });
    const ownerSession = await prisma.session.findFirstOrThrow({ where: { userId: userIds.owner, expiresAt: { gt: new Date() } }, select: { id: true } });
    const identity: CollaborationIdentity = { workspaceId, pageId, userId: userIds.owner, sessionId: ownerSession.id, generation: 0 };
    let processInstance = await startIsolatedProcess();
    websocketUrl = processInstance.url;
    const client = connect(cookies.owner, workspaceId, pageId);
    let recovered: ReturnType<typeof connect> | undefined;
    let afterRestore: ReturnType<typeof connect> | undefined;
    try {
      expect(await waitForPromise(client.authentication, "isolated owner authentication")).toBe("read-write");
      await waitForPromise(client.synced, "isolated initial sync");
      const initial = (await listPageVersions(identity)).versions.find(({ kind }) => kind === "INITIAL");
      expect(initial).toBeDefined();
      const text = findXmlText(client.document.getXmlFragment("prosemirror"));
      expect(text).not.toBeNull();
      for (const suffix of [" confirmed-one", " confirmed-two"]) {
        text!.insert(text!.length, suffix);
        await waitFor(async () => {
          if (client.provider.hasUnsyncedChanges) return false;
          const persisted = await loadCollaborationDocument(identity);
          try { return JSON.stringify(readYDocAsBlocks(persisted)).includes(suffix); } finally { persisted.destroy(); }
        }, `durable acknowledgement ${suffix}`);
      }
      const checkpoint = await createManualPageVersion(identity);
      expect(checkpoint.kind).toBe("created");
      expect((await prisma.collaborationDocument.findUniqueOrThrow({ where: { pageId_workspaceId: { pageId, workspaceId } }, select: { snapshotState: true } })).snapshotState).not.toBeNull();
      client.websocketProvider.disconnect();
      await waitFor(() => client.websocketProvider.status !== "connected", "client offline before crash");
      text!.insert(text!.length, " unconfirmed-offline");
      expect(client.provider.hasUnsyncedChanges).toBe(true);
      expect(getCollaborationSaveState({ authenticated: true, synced: true, connected: false, connecting: false, everConnected: true, hasUnsyncedChanges: true, readOnly: false, accessDenied: false, persistenceFailed: false })).not.toBe("saved");
      await killIsolatedProcess(processInstance.child);
      await new Promise<void>((resolve, reject) => {
        const address = new URL(processInstance.url);
        const probe = createConnection({ host: address.hostname, port: Number(address.port) });
        probe.once("connect", () => { probe.destroy(); reject(new Error("Crashed collaboration process still accepts connections.")); });
        probe.once("error", (error: NodeJS.ErrnoException) => error.code === "ECONNREFUSED" ? resolve() : reject(error));
      });
      processInstance = await startIsolatedProcess();
      websocketUrl = processInstance.url;
      recovered = connect(cookies.owner, workspaceId, pageId);
      expect(await waitForPromise(recovered.authentication, "post-crash authentication")).toBe("read-write");
      await waitForPromise(recovered.synced, "post-crash sync");
      const recoveredBlocks = JSON.stringify(readYDocAsBlocks(recovered.document));
      expect(recoveredBlocks).toContain("Original confirmed-one confirmed-two");
      expect(recoveredBlocks).not.toContain("unconfirmed-offline");
      expect(client.provider.hasUnsyncedChanges).toBe(true);
      const history = await listPageVersions(identity);
      expect(history.versions.some(({ id }) => id === initial!.id)).toBe(true);
      if (checkpoint.kind !== "created") throw new Error("Manual checkpoint missing.");
      expect((await getPageVersion(identity, checkpoint.version.id))?.blocks).toEqual(readYDocAsBlocks(recovered.document));
      expect(await restorePageVersion(identity, initial!.id, 0)).toMatchObject({ kind: "restored", generation: 1 });
      afterRestore = connect(cookies.owner, workspaceId, pageId, new Y.Doc(), baseURL, 1);
      expect(await waitForPromise(afterRestore.authentication, "post-crash restored authentication")).toBe("read-write");
      await waitForPromise(afterRestore.synced, "post-crash restored sync");
      expect(JSON.stringify(readYDocAsBlocks(afterRestore.document))).toContain("Original");
      expect(JSON.stringify(readYDocAsBlocks(afterRestore.document))).not.toContain("confirmed-one");
      expect((await listPageVersions({ ...identity, generation: 1 })).versions.some(({ kind }) => kind === "PRE_RESTORE")).toBe(true);
    } finally {
      client.provider.destroy();
      client.websocketProvider.destroy();
      client.document.destroy();
      recovered?.provider.destroy();
      recovered?.document.destroy();
      afterRestore?.provider.destroy();
      afterRestore?.document.destroy();
      await killIsolatedProcess(processInstance.child);
      websocketUrl = previousUrl;
    }
  }, 90000);

  it("recovers an in-flight update interrupted before durable acknowledgement without duplicating retries", async () => {
    const previousUrl = websocketUrl;
    const pageId = randomUUID();
    await prisma.page.create({ data: { id: pageId, workspaceId, title: "In-flight crash recovery", content: [{ id: "flight-block", type: "paragraph", content: "Original" }] } });
    const ownerSession = await prisma.session.findFirstOrThrow({ where: { userId: userIds.owner, expiresAt: { gt: new Date() } }, select: { id: true } });
    const identity: CollaborationIdentity = { workspaceId, pageId, userId: userIds.owner, sessionId: ownerSession.id, generation: 0 };
    let processInstance = await startIsolatedProcess();
    websocketUrl = processInstance.url;
    const client = connect(cookies.owner, workspaceId, pageId);
    let recovered: ReturnType<typeof connect> | undefined;
    let releaseLock: (() => void) | undefined;
    let lockTransaction: Promise<void> | undefined;
    try {
      expect(await waitForPromise(client.authentication, "in-flight owner authentication")).toBe("read-write");
      await waitForPromise(client.synced, "in-flight initial sync");
      const initial = await prisma.pageVersion.findFirstOrThrow({ where: { workspaceId, pageId, kind: "INITIAL" }, select: { id: true } });
      const text = findXmlText(client.document.getXmlFragment("prosemirror"));
      expect(text).not.toBeNull();
      text!.insert(text!.length, " confirmed");
      await waitFor(async () => {
        if (client.provider.hasUnsyncedChanges) return false;
        const persisted = await loadCollaborationDocument(identity);
        try { return JSON.stringify(readYDocAsBlocks(persisted)).includes("Original confirmed"); } finally { persisted.destroy(); }
      }, "confirmed edit before in-flight crash");
      const checkpoint = await createManualPageVersion(identity);
      expect(checkpoint.kind).toBe("created");

      let lockReady!: (pid: number) => void;
      const locked = new Promise<number>((resolve) => { lockReady = resolve; });
      const release = Promise.withResolvers<void>();
      releaseLock = release.resolve;
      lockTransaction = prisma.$transaction(async (transaction) => {
        const [backend] = await transaction.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`;
        await transaction.$queryRaw(Prisma.sql`SELECT page_id FROM collaboration_documents WHERE workspace_id = ${workspaceId}::uuid AND page_id = ${pageId}::uuid FOR UPDATE`);
        lockReady(backend.pid);
        await release.promise;
      }, { timeout: 40000 });
      const blockerPid = await waitForPromise(locked, "scratch document lock");
      let interruptedUpdate: Uint8Array | undefined;
      const captureUpdate = (update: Uint8Array) => { interruptedUpdate = Uint8Array.from(update); };
      client.document.on("update", captureUpdate);
      text!.insert(text!.length, " in-flight");
      client.document.off("update", captureUpdate);
      expect(interruptedUpdate).toBeDefined();
      await waitFor(async () => {
        const rows = await prisma.$queryRaw<Array<{ waiting: boolean }>>(Prisma.sql`
          SELECT EXISTS (
            SELECT 1 FROM pg_stat_activity
            WHERE datname = current_database() AND ${blockerPid} = ANY(pg_blocking_pids(pid))
              AND query LIKE '%next_sequence, snapshot_state, snapshot_sequence%'
              AND query LIKE '%FOR UPDATE%'
          ) AS waiting
        `);
        return rows[0].waiting;
      }, "received update waiting for the document row lock", 15000);
      expect(client.provider.hasUnsyncedChanges).toBe(true);
      expect(getCollaborationSaveState({ authenticated: true, synced: true, connected: true, connecting: false, everConnected: true, hasUnsyncedChanges: true, readOnly: false, accessDenied: false, persistenceFailed: false })).not.toBe("saved");
      await killIsolatedProcess(processInstance.child);
      await waitForPromise(client.closed, "in-flight client disconnected after crash");
      client.websocketProvider.disconnect();
      expect(client.provider.hasUnsyncedChanges).toBe(true);
      expect(getCollaborationSaveState({ authenticated: true, synced: true, connected: false, connecting: false, everConnected: true, hasUnsyncedChanges: true, readOnly: false, accessDenied: false, persistenceFailed: false })).not.toBe("saved");
      release.resolve();
      releaseLock = undefined;
      await lockTransaction;
      lockTransaction = undefined;
      const interruptedHash = createHash("sha256").update(interruptedUpdate!).digest("hex");
      expect(await prisma.collaborationUpdate.count({ where: { workspaceId, pageId, updateHash: interruptedHash } })).toBe(0);

      processInstance = await startIsolatedProcess();
      websocketUrl = processInstance.url;
      recovered = connect(cookies.owner, workspaceId, pageId);
      expect(await waitForPromise(recovered.authentication, "in-flight recovery authentication")).toBe("read-write");
      await waitForPromise(recovered.synced, "in-flight recovery sync");
      expect(JSON.stringify(readYDocAsBlocks(recovered.document))).toContain("Original confirmed");
      expect(JSON.stringify(readYDocAsBlocks(recovered.document))).not.toContain("in-flight");
      if (checkpoint.kind !== "created") throw new Error("Manual checkpoint missing.");
      expect((await getPageVersion(identity, checkpoint.version.id))?.blocks).toEqual(readYDocAsBlocks(recovered.document));
      Y.applyUpdate(recovered.document, interruptedUpdate!);
      await waitFor(async () => !recovered!.provider.hasUnsyncedChanges && await prisma.collaborationUpdate.count({ where: { workspaceId, pageId, updateHash: interruptedHash } }) === 1, "replayed update durable acknowledgement");
      const stateAfterReplay = await prisma.collaborationDocument.findUniqueOrThrow({ where: { pageId_workspaceId: { pageId, workspaceId } }, select: { nextSequence: true, snapshotState: true } });
      expect(stateAfterReplay.snapshotState).not.toBeNull();
      const message = encoding.createEncoder();
      encoding.writeVarString(message, collaborationDocumentName(identity));
      encoding.writeVarUint(message, 0);
      writeUpdate(message, interruptedUpdate!);
      const bytes = encoding.toUint8Array(message);
      recovered.websocketProvider.send(bytes);
      recovered.websocketProvider.send(bytes);
      const recoveredText = findXmlText(recovered.document.getXmlFragment("prosemirror"));
      expect(recoveredText).not.toBeNull();
      recoveredText!.insert(recoveredText!.length, " barrier");
      await waitFor(async () => {
        if (recovered!.provider.hasUnsyncedChanges) return false;
        const document = await loadCollaborationDocument(identity);
        try { return JSON.stringify(readYDocAsBlocks(document)).includes("in-flight barrier"); } finally { document.destroy(); }
      }, "barrier after duplicate update transmissions");
      const finalState = await prisma.collaborationDocument.findUniqueOrThrow({ where: { pageId_workspaceId: { pageId, workspaceId } }, select: { nextSequence: true } });
      expect(finalState.nextSequence).toBe(stateAfterReplay.nextSequence + BigInt(1));
      expect(await prisma.collaborationUpdate.count({ where: { workspaceId, pageId, updateHash: interruptedHash } })).toBe(1);
      const persisted = await loadCollaborationDocument(identity);
      try {
        expect(readYDocAsBlocks(persisted)).toEqual(readYDocAsBlocks(recovered.document));
        expect(JSON.stringify(readYDocAsBlocks(persisted))).toContain("Original confirmed in-flight barrier");
      } finally { persisted.destroy(); }
      expect(await restorePageVersion(identity, initial!.id, 0)).toMatchObject({ kind: "restored", generation: 1 });
      const history = await listPageVersions({ ...identity, generation: 1 });
      const preRestore = history.versions.find(({ kind }) => kind === "PRE_RESTORE");
      expect(preRestore).toBeDefined();
      expect(JSON.stringify((await getPageVersion({ ...identity, generation: 1 }, preRestore!.id))?.blocks)).toContain("Original confirmed in-flight barrier");
      const restored = await loadCollaborationDocument({ ...identity, generation: 1 });
      try {
        expect(JSON.stringify(readYDocAsBlocks(restored))).toContain("Original");
        expect(JSON.stringify(readYDocAsBlocks(restored))).not.toContain("confirmed");
      } finally { restored.destroy(); }
    } finally {
      releaseLock?.();
      await lockTransaction?.catch(() => {});
      client.provider.destroy();
      client.websocketProvider.destroy();
      client.document.destroy();
      recovered?.provider.destroy();
      recovered?.websocketProvider.destroy();
      recovered?.document.destroy();
      await killIsolatedProcess(processInstance.child);
      websocketUrl = previousUrl;
    }
  }, 90000);

  it.skipIf(!process.env.P009C_SCRATCH_PGDATA)("recovers confirmed changes and history after an isolated PostgreSQL restart", async () => {
    const data = process.env.P009C_SCRATCH_PGDATA!;
    const marker = process.env.P009C_SCRATCH_PG_MARKER!;
    const port = process.env.P009C_SCRATCH_PG_PORT!;
    const bin = process.env.P009C_SCRATCH_PG_BIN!;
    const databaseUrl = new URL(process.env.DATABASE_URL!);
    const resolvedData = path.resolve(data);
    const scratchRoot = path.resolve(tmpdir(), path.basename(path.dirname(resolvedData)));
    if (!path.basename(scratchRoot).startsWith("notio-p009c-pg-") || resolvedData !== path.join(scratchRoot, "data") ||
      !marker || readFileSync(path.join(data, "notio-p009c-scratch-marker"), "utf8") !== marker ||
      databaseUrl.hostname !== "127.0.0.1" || databaseUrl.port !== port || !/^\d+$/.test(port)) {
      throw new Error("Refusing PostgreSQL restart outside the marked isolated scratch cluster.");
    }
    const postmaster = readFileSync(path.join(data, "postmaster.pid"), "utf8").split(/\r?\n/);
    if (path.resolve(postmaster[1]) !== resolvedData || postmaster[3] !== port) throw new Error("Scratch PostgreSQL identity mismatch.");
    const pgCtl = path.join(bin, `pg_ctl${process.platform === "win32" ? ".exe" : ""}`);
    const pageId = randomUUID();
    await prisma.page.create({ data: { id: pageId, workspaceId, title: "PostgreSQL recovery", content: [{ id: "pg-restart-block", type: "paragraph", content: "Database original" }] } });
    const ownerSession = await prisma.session.findFirstOrThrow({ where: { userId: userIds.owner, expiresAt: { gt: new Date() } }, select: { id: true } });
    const identity: CollaborationIdentity = { workspaceId, pageId, userId: userIds.owner, sessionId: ownerSession.id, generation: 0 };
    const client = connect(cookies.owner, workspaceId, pageId);
    let recovered: ReturnType<typeof connect> | undefined;
    let databaseStopped = false;
    try {
      expect(await waitForPromise(client.authentication, "postgres owner authentication")).toBe("read-write");
      await waitForPromise(client.synced, "postgres initial sync");
      const initial = (await listPageVersions(identity)).versions.find(({ kind }) => kind === "INITIAL");
      expect(initial).toBeDefined();
      const text = findXmlText(client.document.getXmlFragment("prosemirror"));
      expect(text).not.toBeNull();
      text!.insert(text!.length, " durable before database restart");
      await waitFor(async () => {
        if (client.provider.hasUnsyncedChanges) return false;
        const persisted = await loadCollaborationDocument(identity);
        try { return JSON.stringify(readYDocAsBlocks(persisted)).includes("durable before database restart"); } finally { persisted.destroy(); }
      }, "durable update before PostgreSQL stop");
      const checkpoint = await createManualPageVersion(identity);
      expect(checkpoint.kind).toBe("created");
      execFileSync(pgCtl, ["-D", data, "-m", "immediate", "-w", "stop"], { stdio: "pipe" });
      databaseStopped = true;
      text!.insert(text!.length, " unconfirmed during database outage");
      await waitForPromise(client.closed, "client closed after database failure", 15000);
      expect(client.provider.hasUnsyncedChanges).toBe(true);
      expect(getCollaborationSaveState({ authenticated: true, synced: true, connected: false, connecting: false, everConnected: true, hasUnsyncedChanges: true, readOnly: false, accessDenied: false, persistenceFailed: false })).not.toBe("saved");
      client.provider.destroy();
      client.websocketProvider.destroy();
      execFileSync(pgCtl, ["-D", data, "-l", path.join(path.dirname(data), "postgres.log"), "-o", `-h 127.0.0.1 -p ${port}`, "-w", "start"], { stdio: "ignore" });
      databaseStopped = false;
      recovered = connect(cookies.owner, workspaceId, pageId);
      expect(await waitForPromise(recovered.authentication, "postgres recovery authentication", 15000)).toBe("read-write");
      await waitForPromise(recovered.synced, "postgres recovery sync", 15000);
      const recoveredBlocks = JSON.stringify(readYDocAsBlocks(recovered.document));
      expect(recoveredBlocks).toContain("Database original durable before database restart");
      expect(recoveredBlocks).not.toContain("unconfirmed during database outage");
      if (checkpoint.kind !== "created") throw new Error("Manual checkpoint missing.");
      expect((await getPageVersion(identity, checkpoint.version.id))?.blocks).toEqual(readYDocAsBlocks(recovered.document));
      expect(await restorePageVersion(identity, initial!.id, 0)).toMatchObject({ kind: "restored", generation: 1 });
      const restored = await loadCollaborationDocument({ ...identity, generation: 1 });
      try {
        expect(JSON.stringify(readYDocAsBlocks(restored))).toContain("Database original");
        expect(JSON.stringify(readYDocAsBlocks(restored))).not.toContain("durable before database restart");
      } finally { restored.destroy(); }
      expect((await listPageVersions({ ...identity, generation: 1 })).versions.some(({ kind }) => kind === "PRE_RESTORE")).toBe(true);
    } finally {
      client.provider.destroy();
      client.websocketProvider.destroy();
      client.document.destroy();
      recovered?.provider.destroy();
      recovered?.document.destroy();
      if (databaseStopped) execFileSync(pgCtl, ["-D", data, "-l", path.join(path.dirname(data), "postgres.log"), "-o", `-h 127.0.0.1 -p ${port}`, "-w", "start"], { stdio: "ignore" });
    }
  }, 60000);

  it("recovers a confirmed update after an immediate collaboration process restart", async () => {
    cookies.owner = await signInCookie(userEmails.owner);
    const client = connect(cookies.owner, workspaceId, viewerReadPageId);
    let recovered: ReturnType<typeof connect> | undefined;
    const updateKey = `confirmed-${randomUUID()}`;
    const updateValue = `value-${randomUUID()}`;
    try {
      expect(await waitForPromise(client.authentication, "crash-window owner authentication")).toBe("read-write");
      await waitForPromise(client.synced, "crash-window initial sync");
      client.document.getMap("crash-window").set(updateKey, updateValue);
      await waitFor(async () => {
        if (client.provider.hasUnsyncedChanges) return false;
        const persisted = await loadCollaborationDocument({ workspaceId, pageId: viewerReadPageId });
        try { return persisted.getMap("crash-window").get(updateKey) === updateValue; } finally { persisted.destroy(); }
      }, "confirmed update before simulated process crash");

      await server.destroy();
      await startServer();
      recovered = connect(cookies.owner, workspaceId, viewerReadPageId, new Y.Doc());
      expect(await waitForPromise(recovered.authentication, "post-crash owner authentication")).toBe("read-write");
      await waitForPromise(recovered.synced, "post-crash owner sync");
      expect(recovered.document.getMap("crash-window").get(updateKey)).toBe(updateValue);
    } finally {
      client.provider.destroy();
      client.document.destroy();
      recovered?.provider.destroy();
      recovered?.document.destroy();
    }
  }, 30000);

  it("reconnects an interrupted client and persists its buffered update", async () => {
    const initial = connect(cookies.editor, workspaceId, sharedPageId);
    expect(await waitForPromise(initial.authentication, "editor authentication")).toBe("read-write");
    await waitForPromise(initial.synced, "initial editor sync");
    initial.document.getMap("reconnect").set("buffered", true);
    await waitFor(async () => {
      const persisted = await loadCollaborationDocument({ workspaceId, pageId: sharedPageId });
      try { return persisted.getMap("reconnect").get("buffered") === true; } finally { persisted.destroy(); }
    }, "durable update before disconnect");
    initial.provider.destroy();
    initial.websocketProvider.destroy();

    const reconnected = connect(cookies.editor, workspaceId, sharedPageId, initial.document);
    try {
      expect(await waitForPromise(reconnected.authentication, "reconnected editor authentication")).toBe("read-write");
      await waitForPromise(reconnected.synced, "reconnected sync");
      await waitFor(() => countCollaborationUpdates({ workspaceId, pageId: sharedPageId }).then((count) => count > 0), "reconnected durable update");
      const persisted = await loadCollaborationDocument({ workspaceId, pageId: sharedPageId });
      expect(persisted.getMap("reconnect").get("buffered")).toBe(true);
      persisted.destroy();
    } finally {
      reconnected.provider.destroy();
      reconnected.document.destroy();
    }
  }, 20000);
});
