import { spawnSync } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";

const script = path.join(process.cwd(), "scripts", "qa-0120-postgres-e2e.mjs");

function run(adminUrl: string, confirmation: string) {
  return spawnSync(process.execPath, [script], {
    env: { ...process.env, P0120_TEST_ADMIN_URL: adminUrl, P0120_TEST_DISPOSABLE_CLUSTER: confirmation },
    encoding: "utf8",
    timeout: 10_000,
  });
}

describe("isolated PostgreSQL audit runner safeguards", () => {
  it("refuses an unconfirmed cluster without disclosing its URL", () => {
    const secret = "synthetic-password-never-log";
    const result = run(`postgresql://test:${secret}@127.0.0.1:5432/postgres`, "");
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("explicitly confirmed disposable");
    expect(result.stderr).not.toContain(secret);
  });

  it("rejects nonlocal servers, non-control databases and connection options before connecting", () => {
    for (const url of [
      "postgresql://test@remote.example.invalid/postgres",
      "postgresql://test@127.0.0.1/notion_clone_dev",
      "postgresql://test@127.0.0.1/postgres?options=-c",
    ]) {
      const result = run(url, "1");
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain("requires a local disposable cluster control URL");
    }
  });
});

describe("independent integration runner safeguards", () => {
  function runIntegration(adminUrl: string, confirmation: string) {
    return spawnSync(process.execPath, [path.join(process.cwd(), "scripts", "test-integration.mjs")], {
      env: { ...process.env, NOTIO_TEST_ADMIN_URL: adminUrl, NOTIO_TEST_DISPOSABLE_CLUSTER: confirmation },
      encoding: "utf8",
      timeout: 10_000,
    });
  }

  it("refuses an unconfirmed database without exposing credentials", () => {
    const secret = "synthetic-password-never-log";
    const result = runIntegration(`postgresql://test:${secret}@127.0.0.1/postgres`, "");
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("explicitly confirmed disposable");
    expect(result.stderr).not.toContain(secret);
  });

  it("rejects remote hosts, existing target databases and URL options before connecting", () => {
    for (const url of [
      "postgresql://test@remote.example.invalid/postgres",
      "postgresql://test@127.0.0.1/existing_data",
      "postgresql://test@127.0.0.1/postgres?options=-c",
    ]) {
      const result = runIntegration(url, "1");
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain("local disposable cluster control URL");
    }
  });
});
