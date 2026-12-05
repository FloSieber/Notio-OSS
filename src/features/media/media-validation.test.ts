// @vitest-environment node
import { Buffer } from "node:buffer";
import { describe, expect, it } from "vitest";
import { inspectMediaUpload, MediaValidationError, sanitizeOriginalFilename } from "./media-validation";

describe("media upload validation", () => {
  it("accepts supported magic signatures and UTF-8 text", async () => {
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/VuoAAAAASUVORK5CYII=", "base64");
    await expect(inspectMediaUpload("photo.png", "image/png", png))
      .resolves.toMatchObject({ extension: "png", mimeType: "image/png", category: "image" });
    await expect(inspectMediaUpload("notes.txt", "text/plain", Buffer.from("Notiz\n")))
      .resolves.toMatchObject({ extension: "txt", category: "attachment" });
  });

  it("rejects extension/signature mismatches and active web formats", async () => {
    await expect(inspectMediaUpload("fake.png", "image/png", Buffer.from("<svg onload=alert(1)>")))
      .rejects.toBeInstanceOf(MediaValidationError);
    await expect(inspectMediaUpload("page.svg", "image/svg+xml", Buffer.from("<svg/>")))
      .rejects.toThrow("nicht zulässig");
    await expect(inspectMediaUpload("notes.txt", "text/plain", Buffer.from([0, 255])))
      .rejects.toThrow("Binärdaten");
  });

  it("sanitizes path components and rejects oversized upload buffers", async () => {
    expect(sanitizeOriginalFilename("..\\folder\\report.pdf")).toBe("report.pdf");
    const oversized = new Uint8Array(25 * 1024 * 1024 + 1);
    await expect(inspectMediaUpload("large.txt", "text/plain", oversized))
      .rejects.toThrow("25 MB");
  });
});