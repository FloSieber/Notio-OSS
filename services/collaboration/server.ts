import { createHash } from "node:crypto";
import { IncomingMessage, MessageType, Server, type Connection } from "@hocuspocus/server";
import { messageYjsSyncStep2, messageYjsUpdate } from "y-protocols/sync";
import { auth } from "@/server/auth";
import { createLegacyYjsSnapshot } from "./legacy-converter";
import {
  appendCollaborationUpdate,
  authorizeCollaboration,
  compactCollaborationDocument,
  loadCollaborationDocument,
  parseCollaborationDocumentName,
  type CollaborationIdentity,
} from "./collaboration-service";

const loopbackHosts = new Set(["127.0.0.1", "::1", "localhost"]);
const cursorColors = ["#B4233C", "#086F83", "#795400", "#5C4B9A", "#23764D", "#A34B12", "#246FA5"];
const maxClientUpdateBytes = 1024 * 1024;
type CollaborationContext = CollaborationIdentity & { displayName: string };

function positiveInteger(value: string | undefined, fallback: number, maximum: number) {
  if (value === undefined || value === "") return fallback;
  if (!/^\d+$/.test(value)) throw new Error("Collaboration service configuration is invalid.");
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > maximum) {
    throw new Error("Collaboration service configuration is invalid.");
  }
  return parsed;
}

function identityFromDocumentName(documentName: string, userId: string, sessionId: string): CollaborationIdentity {
  const document = parseCollaborationDocumentName(documentName);
  if (!document) throw new Error("Collaboration access denied.");
  return { ...document, userId, sessionId };
}

async function getActiveSession(headers: Headers) {
  const configuredOrigin = process.env.BETTER_AUTH_URL;
  if (!configuredOrigin || headers.get("origin") !== new URL(configuredOrigin).origin) {
    throw new Error("Collaboration access denied.");
  }
  const result = await auth.api.getSession({ headers, query: { disableCookieCache: true } });
  if (!result) throw new Error("Collaboration access denied.");
  return result;
}

async function reauthorize(headers: Headers, identity: CollaborationIdentity) {
  const session = await getActiveSession(headers);
  if (session.session.id !== identity.sessionId || session.user.id !== identity.userId) {
    throw new Error("Collaboration access denied.");
  }
  return authorizeCollaboration(identity);
}

function extractDocumentUpdate(rawMessage: Uint8Array, expectedDocumentName: string): Uint8Array | null {
  const message = new IncomingMessage(rawMessage);
  const messageDocumentName = message.readVarString();
  if (messageDocumentName !== expectedDocumentName) throw new Error("Collaboration access denied.");
  const messageType = message.readVarUint();
  if (messageType !== MessageType.Sync) return null;
  const syncType = message.readVarUint();
  if (syncType !== messageYjsSyncStep2 && syncType !== messageYjsUpdate) return null;
  const update = message.readVarUint8Array();
  if (update.byteLength === 0 || update.byteLength > maxClientUpdateBytes) throw new Error("Invalid collaboration update.");
  return update;
}

function closeRevokedConnection(connection: Connection, error: unknown) {
  if (error instanceof Error && error.message === "Collaboration document epoch changed.") {
    connection.sendStateless("notio:document-restored");
    connection.close({ code: 4409, reason: "Document restored" });
    connection.webSocket.close(4409, "Document restored");
    return;
  }
  if (error instanceof Error && error.message === "Collaboration access denied.") {
    connection.sendStateless("notio:access-revoked");
    connection.close({ code: 4403, reason: "Access revoked" });
    return;
  }
  connection.close({ code: 1011, reason: "Authorization check failed" });
}

function colorForSession(sessionId: string) {
  const firstHashByte = Number.parseInt(createHash("sha256").update(sessionId).digest("hex").slice(0, 2), 16);
  return cursorColors[firstHashByte % cursorColors.length];
}

export function createCollaborationServer(options: { address?: string; port?: number; revalidateMs?: number } = {}) {
  const address = options.address ?? process.env.COLLABORATION_HOST ?? "127.0.0.1";
  if (!loopbackHosts.has(address)) throw new Error("Collaboration service must bind to loopback during this foundation phase.");
  const port = options.port ?? positiveInteger(process.env.COLLABORATION_PORT, 3139, 65535);
  const revalidateMs = options.revalidateMs ?? positiveInteger(process.env.COLLABORATION_REVALIDATE_MS, 2000, 60_000);
  const awarenessClients = new WeakMap<Connection<CollaborationContext>, number>();

  const server = new Server<CollaborationContext>({
    address,
    port,
    quiet: true,
    debounce: 1000,
    maxDebounce: 5000,
    unloadImmediately: false,
    websocketOptions: { maxPayload: maxClientUpdateBytes + 64 * 1024 },
    async onAuthenticate({ documentName, requestHeaders, connectionConfig }) {
      try {
        const session = await getActiveSession(requestHeaders);
        const identity = identityFromDocumentName(documentName, session.user.id, session.session.id);
        const access = await authorizeCollaboration(identity, true, createLegacyYjsSnapshot);
        connectionConfig.readOnly = !access.canWrite;
        return { ...identity, displayName: session.user.name };
      } catch {
        throw new Error("Collaboration access denied.");
      }
    },
    async onTokenSync({ context, requestHeaders, connection }) {
      try {
        const access = await reauthorize(requestHeaders, context);
        connection.readOnly = !access.canWrite;
      } catch (error) {
        closeRevokedConnection(connection, error);
      }
    },
    async beforeHandleMessage({ context, requestHeaders, connection, documentName, update }) {
      let access;
      try {
        access = await reauthorize(requestHeaders, context);
      } catch (error) {
        if (error instanceof Error && error.message === "Collaboration document epoch changed.") {
          closeRevokedConnection(connection, error);
          throw error;
        }
        access = null;
      }
      if (!access) {
        connection.sendStateless("notio:access-revoked");
        connection.close({ code: 4403, reason: "Access revoked" });
        throw new Error("Collaboration access denied.");
      }
      connection.readOnly = !access.canWrite;
      const clientUpdate = extractDocumentUpdate(update, documentName);
      if (!clientUpdate) return;
      let stored;
      try {
        stored = await appendCollaborationUpdate(context, clientUpdate);
      } catch (error) {
        if (error instanceof Error && error.message === "Collaboration document epoch changed.") {
          closeRevokedConnection(connection, error);
          throw error;
        }
        connection.sendStateless("notio:persistence-error");
        connection.close({ code: 4500, reason: "Persistence failed" });
        throw new Error("Collaboration persistence unavailable.", { cause: error });
      }
      if (stored.kind === "read-only") connection.readOnly = true;
    },
    async beforeHandleAwareness({ context, connection, document, states, removedClients }) {
      if (!context || !connection) {
        states.clear();
        removedClients.clear();
        return;
      }

      const clientsOwnedElsewhere = new Set(
        [...document.connections.entries()]
          .filter(([otherConnection]) => otherConnection !== connection)
          .flatMap(([, state]) => [...state.clients]),
      );
      let ownedClientId = awarenessClients.get(connection);
      for (const [clientId, state] of states) {
        if (clientsOwnedElsewhere.has(clientId) || ownedClientId !== undefined && clientId !== ownedClientId) {
          states.delete(clientId);
          continue;
        }
        if (ownedClientId === undefined) {
          ownedClientId = clientId;
          awarenessClients.set(connection, clientId);
        }
        state.user = {
          name: context.displayName,
          color: colorForSession(context.sessionId),
          userId: context.userId,
        };
      }

      for (const clientId of removedClients) {
        if (clientId !== ownedClientId) removedClients.delete(clientId);
        else awarenessClients.delete(connection);
      }
    },
    async onLoadDocument({ documentName }) {
      const document = parseCollaborationDocumentName(documentName);
      if (!document) throw new Error("Collaboration access denied.");
      return loadCollaborationDocument(document);
    },
    async onStoreDocument({ documentName }) {
      const document = parseCollaborationDocumentName(documentName);
      if (!document) return;
      await compactCollaborationDocument(document);
    },
  });

  let revalidationInProgress = false;
  const revalidationTimer = setInterval(async () => {
    if (revalidationInProgress) return;
    revalidationInProgress = true;
    try {
      for (const document of server.hocuspocus.documents.values()) {
        for (const connection of document.getConnections()) {
          try {
            const access = await reauthorize(connection.request.headers, connection.context);
            connection.readOnly = !access.canWrite;
          } catch (error) {
            closeRevokedConnection(connection, error);
          }
        }
      }
    } finally {
      revalidationInProgress = false;
    }
  }, revalidateMs);
  revalidationTimer.unref();

  return {
    address,
    port,
    server,
    async listen() {
      await server.listen(port);
      return server.address;
    },
    async destroy() {
      clearInterval(revalidationTimer);
      await server.destroy();
    },
  };
}
