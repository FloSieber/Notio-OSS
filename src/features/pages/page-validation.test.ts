import { afterEach, describe, expect, it, vi } from "vitest";
import { isEditorDocument } from "./editor-schema";
import {
  isSameOriginRequest,
  isUuid,
  normalizePageTitle,
  validateEditorContent,
} from "./page-validation";

const textBlock = {
  type: "paragraph",
  content: [{ type: "text", text: "Notiz", styles: {} }],
};

afterEach(() => vi.unstubAllEnvs());

describe("page input validation", () => {
  it("uses the configured origin even when forwarded headers are forged", () => {
    vi.stubEnv("BETTER_AUTH_URL", "https://workspace.example.test");
    expect(isSameOriginRequest(new Request("http://127.0.0.1:3000/api/pages", {
      method: "POST",
      headers: { origin: "https://attacker.example", "x-forwarded-host": "attacker.example", "x-forwarded-proto": "https" },
    }))).toBe(false);
    expect(isSameOriginRequest(new Request("http://127.0.0.1:3000/api/pages", {
      method: "POST", headers: { origin: "https://workspace.example.test" },
    }))).toBe(true);
  });

  it("rejects a browser cross-site request even without an Origin header", () => {
    expect(isSameOriginRequest(new Request("http://127.0.0.1:3000/api/pages", {
      method: "POST", headers: { "sec-fetch-site": "cross-site" },
    }))).toBe(false);
  });
  it("accepts UUIDs and rejects route strings", () => {
    expect(isUuid("10000000-0000-4000-8000-000000000001")).toBe(true);
    expect(isUuid("welcome")).toBe(false);
  });

  it("trims titles and enforces the persisted length limit", () => {
    expect(normalizePageTitle("  Projektnotiz  ")).toBe("Projektnotiz");
    expect(normalizePageTitle("  ")).toBeNull();
    expect(normalizePageTitle("x".repeat(161))).toBeNull();
  });

  it("accepts valid and empty BlockNote documents", () => {
    expect(isEditorDocument([textBlock])).toBe(true);
    expect(validateEditorContent([])).toEqual([]);
  });

  it("rejects unsupported media and unsafe links", () => {
    expect(isEditorDocument([{ type: "image", props: { url: "https://example.test/image.png" } }])).toBe(false);
    expect(isEditorDocument([{ type: "image", props: { url: "/api/media/10000000-0000-4000-8000-000000000001" } }])).toBe(true);
    expect(validateEditorContent([{
      type: "paragraph",
      content: [{
        type: "link",
        href: "javascript:alert(1)",
        content: [{ type: "text", text: "unsafe", styles: {} }],
      }],
    }])).toBeNull();
  });

  it("accepts stable database embed references and rejects malformed IDs", () => {
    expect(validateEditorContent([{
      type: "databaseEmbed",
      props: { databaseId: "10000000-0000-4000-8000-000000000010" },
    }])).not.toBeNull();
    expect(validateEditorContent([{
      type: "databaseEmbed",
      props: { databaseId: "10000000-0000-4000-8000-000000000010", viewId: "" },
    }])).not.toBeNull();
    expect(validateEditorContent([{
      type: "databaseEmbed",
      props: { databaseId: "not-a-database-id" },
    }])).toBeNull();
    expect(validateEditorContent([{
      type: "databaseEmbed",
      props: { databaseId: "10000000-0000-4000-8000-000000000010", viewId: "invalid-view" },
    }])).toBeNull();
  });

  it("rejects oversized editor payloads", () => {
    expect(validateEditorContent([{ type: "paragraph", content: [{ type: "text", text: "x".repeat(1_000_001), styles: {} }] }]))
      .toBeNull();
  });

  it("rejects cross-origin writes but permits same-origin and non-browser requests", () => {
    expect(isSameOriginRequest(new Request("http://127.0.0.1:3000/api/pages", {
      method: "POST",
      headers: { origin: "https://attacker.example" },
    }))).toBe(false);
    expect(isSameOriginRequest(new Request("http://127.0.0.1:3000/api/pages", {
      method: "POST",
      headers: { origin: "http://127.0.0.1:3000" },
    }))).toBe(true);
    expect(isSameOriginRequest(new Request("http://127.0.0.1:3000/api/pages", { method: "POST" }))).toBe(true);
  });
});
