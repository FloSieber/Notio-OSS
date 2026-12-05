export type CollaborationSaveState =
  | "connecting"
  | "reconnecting"
  | "saved"
  | "saving"
  | "unsaved"
  | "disconnected"
  | "readonly"
  | "error";

export type CollaborationStatusInput = {
  authenticated: boolean;
  synced: boolean;
  connected: boolean;
  connecting: boolean;
  everConnected: boolean;
  hasUnsyncedChanges: boolean;
  readOnly: boolean;
  accessDenied: boolean;
  persistenceFailed: boolean;
};

export function getCollaborationSaveState(input: CollaborationStatusInput): CollaborationSaveState {
  if (input.accessDenied || input.persistenceFailed) return "error";
  if (!input.authenticated || !input.synced) return input.everConnected ? "reconnecting" : "connecting";
  if (input.hasUnsyncedChanges && !input.connected) return "unsaved";
  if (input.everConnected && input.connecting) return "reconnecting";
  if (!input.connected) return "disconnected";
  if (input.hasUnsyncedChanges) return "saving";
  if (input.readOnly) return "readonly";
  return "saved";
}