import { describe, expect, it } from "vitest";
import path from "node:path";
import { decryptReport, encryptReport, parseReportKey, writeEncryptedReport } from "./report";

describe("protected audit report", () => {
  it("encrypts and authenticates a report with a random nonce", () => {
    const key = Buffer.alloc(32, 1);
    const report = { permissions: [{ user: "pseudonym", permission: "READ" }] };
    const encrypted = encryptReport(report, key);
    expect(encrypted).not.toContain("pseudonym");
    expect(encryptReport(report, key)).not.toBe(encrypted);
    expect(decryptReport(encrypted, key)).toEqual(report);
    expect(() => decryptReport(encrypted, Buffer.alloc(32, 2))).toThrow();
  });

  it("rejects weakly formatted keys and repository output paths", async () => {
    expect(() => parseReportKey("short")).toThrow();
    await expect(writeEncryptedReport(path.join(process.cwd(), "audit-output.json"), process.cwd(), {}, Buffer.alloc(32))).rejects.toThrow("Repository");
  });
});
