export type ShortcutPlatform = "mac" | "windows" | "linux" | "ios" | "android" | "unknown";

export type ShortcutNavigator = {
  platform?: string;
  userAgent?: string;
  maxTouchPoints?: number;
  userAgentData?: { platform?: string };
};

export function detectShortcutPlatform(source?: ShortcutNavigator): ShortcutPlatform {
  if (!source) return "unknown";

  const platform = `${source.userAgentData?.platform ?? ""} ${source.platform ?? ""}`.toLowerCase();
  const userAgent = (source.userAgent ?? "").toLowerCase();
  const signals = `${platform} ${userAgent}`;

  if (signals.includes("android")) return "android";
  if (/(iphone|ipad|ipod)/.test(signals) || (/(macintosh|macintel)/.test(signals) && (source.maxTouchPoints ?? 0) > 1)) {
    return "ios";
  }
  if (/(mac|darwin)/.test(platform)) return "mac";
  if (/(win|windows)/.test(platform)) return "windows";
  if (/(linux|x11|freebsd)/.test(platform)) return "linux";
  return "unknown";
}

export function getSearchShortcutLabel(platform: ShortcutPlatform): string | null {
  if (platform === "mac") return "⌘ K";
  if (platform === "windows" || platform === "linux") return "Ctrl K";
  if (platform === "ios" || platform === "android") return null;
  return "Ctrl / ⌘ K";
}

export function matchesSearchShortcut(
  event: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">,
  platform: ShortcutPlatform,
) {
  if (event.key.toLowerCase() !== "k" || event.altKey || event.shiftKey) return false;

  switch (platform) {
    case "mac":
      return event.metaKey && !event.ctrlKey;
    case "windows":
    case "linux":
    case "android":
      return event.ctrlKey && !event.metaKey;
    case "ios":
    case "unknown":
      return event.ctrlKey || event.metaKey;
  }
}