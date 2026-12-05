const retentionMs = 90 * 24 * 60 * 60 * 1000;

export function notificationRetentionCutoff(now: Date) {
  return new Date(now.getTime() - retentionMs);
}
