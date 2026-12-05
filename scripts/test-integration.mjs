import { randomBytes, randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "pg";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// Deliberately never read DATABASE_URL or .env: tests may only use an explicitly
// designated disposable cluster. No existing database is cloned or dumped.
if (process.env.NOTIO_TEST_DISPOSABLE_CLUSTER !== "1" || !process.env.NOTIO_TEST_ADMIN_URL) {
  throw new Error("Integration tests require an explicitly confirmed disposable cluster.");
}
let adminUrl;
try { adminUrl = new URL(process.env.NOTIO_TEST_ADMIN_URL); }
catch { throw new Error("Invalid disposable cluster URL."); }
if (!["postgres:", "postgresql:"].includes(adminUrl.protocol) ||
    !["localhost", "127.0.0.1", "::1", "[::1]"].includes(adminUrl.hostname) ||
    adminUrl.pathname !== "/postgres" || !adminUrl.username || adminUrl.search || adminUrl.hash) {
  throw new Error("Integration tests require a local disposable cluster control URL without options.");
}
const database = `notio_oss_test_${randomUUID().replaceAll("-", "")}`;
const target = new URL(adminUrl);
target.pathname = `/${database}`;
const env = { ...process.env, DATABASE_URL: target.toString(), NODE_ENV: "test",
  BETTER_AUTH_URL: "http://127.0.0.1:3000", BETTER_AUTH_SECRET: randomBytes(32).toString("base64"),
  NEXT_TELEMETRY_DISABLED: "1" };
function run(args) {
  const result = spawnSync(process.execPath, args, { cwd: root, env, stdio: "inherit", timeout: 600_000 });
  if (result.error || result.status !== 0) throw new Error("An isolated integration check failed.");
}
const client = new Client({connectionString: adminUrl.toString()});
let created = false;
try {
  await client.connect();
  await client.query(`CREATE DATABASE "${database}" TEMPLATE template0`);
  created = true;
  // Repeat migration deployment to verify idempotence on a fresh database.
  for (let count = 0; count < 2; count++) run(["node_modules/prisma/build/index.js", "migrate", "deploy"]);
  run(["node_modules/vitest/vitest.mjs", "run", "--config", "vitest.integration.config.mts"]);
} catch {
  console.error("Disposable integration checks failed; connection details were suppressed.");
  process.exitCode = 1;
} finally {
  if (created) await client.query(`DROP DATABASE "${database}" WITH (FORCE)`);
  await client.end();
}
