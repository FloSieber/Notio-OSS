import { describe, expect, it } from "vitest";
import {
  detectShortcutPlatform,
  getSearchShortcutLabel,
  matchesSearchShortcut,
} from "./keyboard-shortcuts";

describe("keyboard shortcut platform", () => {
  it("detects Windows, macOS and Linux platform strings", () => {
    expect(detectShortcutPlatform({ platform: "Win32" })).toBe("windows");
    expect(detectShortcutPlatform({ platform: "MacIntel" })).toBe("mac");
    expect(detectShortcutPlatform({ platform: "Linux x86_64" })).toBe("linux");
  });

  it("detects Android and iOS without classifying touch iPads as macOS", () => {
    expect(detectShortcutPlatform({ platform: "Linux armv8l", userAgent: "Android 16" })).toBe("android");
    expect(detectShortcutPlatform({ platform: "iPhone", userAgent: "iPhone OS" })).toBe("ios");
    expect(detectShortcutPlatform({ platform: "MacIntel", userAgent: "Macintosh", maxTouchPoints: 5 })).toBe("ios");
  });

  it("uses User-Agent Client Hints when available and remains neutral when unknown", () => {
    expect(detectShortcutPlatform({ platform: "", userAgentData: { platform: "Windows" } })).toBe("windows");
    expect(detectShortcutPlatform(undefined)).toBe("unknown");
    expect(getSearchShortcutLabel("unknown")).toBe("Ctrl / ⌘ K");
  });

  it("shows only relevant desktop labels and omits touch-device labels", () => {
    expect(getSearchShortcutLabel("windows")).toBe("Ctrl K");
    expect(getSearchShortcutLabel("linux")).toBe("Ctrl K");
    expect(getSearchShortcutLabel("mac")).toBe("⌘ K");
    expect(getSearchShortcutLabel("ios")).toBeNull();
    expect(getSearchShortcutLabel("android")).toBeNull();
  });

  it("matches the platform modifier and accepts either modifier when unknown", () => {
    const key = { key: "k", ctrlKey: true, metaKey: false, altKey: false, shiftKey: false };
    expect(matchesSearchShortcut(key, "windows")).toBe(true);
    expect(matchesSearchShortcut(key, "linux")).toBe(true);
    expect(matchesSearchShortcut(key, "mac")).toBe(false);
    expect(matchesSearchShortcut({ ...key, ctrlKey: false, metaKey: true }, "mac")).toBe(true);
    expect(matchesSearchShortcut({ ...key, ctrlKey: false, metaKey: true }, "windows")).toBe(false);
    expect(matchesSearchShortcut({ ...key, ctrlKey: false, metaKey: true }, "unknown")).toBe(true);
    expect(matchesSearchShortcut({ ...key, altKey: true }, "windows")).toBe(false);
  });
});