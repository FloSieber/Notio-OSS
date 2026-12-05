export type CollaborationPresence = {
  clientId: number;
  userId: string;
  name: string;
  color: string;
};

export function visibleCollaborators(states: Map<number, unknown>, ownUserId: string): CollaborationPresence[] {
  const users = new Map<string, CollaborationPresence>();
  for (const [clientId, value] of states) {
    if (typeof value !== "object" || value === null || Array.isArray(value)) continue;
    const user = (value as Record<string, unknown>).user;
    if (typeof user !== "object" || user === null || Array.isArray(user)) continue;
    const identity = user as Record<string, unknown>;
    if (typeof identity.userId !== "string" || identity.userId === ownUserId ||
      typeof identity.name !== "string" || !identity.name ||
      typeof identity.color !== "string" || !/^#[0-9a-f]{6}$/i.test(identity.color)) continue;
    if (!users.has(identity.userId)) {
      users.set(identity.userId, { clientId, userId: identity.userId, name: identity.name, color: identity.color });
    }
  }
  return [...users.values()];
}