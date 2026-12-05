import { spawnSync } from "node:child_process";
import { createDecipheriv, createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "pg";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const adminUrl = process.env.P0120_TEST_ADMIN_URL;
if (process.env.P0120_TEST_DISPOSABLE_CLUSTER !== "1" || !adminUrl) {
  throw new Error("P012.0 E2E requires an explicitly confirmed disposable PostgreSQL cluster.");
}
let controlUrl;
try {
  controlUrl = new URL(adminUrl);
} catch {
  throw new Error("Invalid P012.0 E2E control URL.");
}
if (!["postgres:", "postgresql:"].includes(controlUrl.protocol) ||
    !["localhost", "127.0.0.1", "::1", "[::1]"].includes(controlUrl.hostname) ||
    controlUrl.pathname !== "/postgres" || !controlUrl.username || controlUrl.search || controlUrl.hash) {
  throw new Error("P012.0 E2E requires a local disposable cluster control URL targeting postgres without URL options.");
}

const suffix = randomBytes(12).toString("hex");
const dbName = `p0120_e2e_${suffix}`;
const auditRole = `p0120_reader_${suffix}`;
const inheritedRole = `p0120_inherited_${suffix}`;
const rolePassword = randomBytes(32).toString("hex");
const reportKey = randomBytes(32);
const marker = `synthetic-private-content-${randomBytes(8).toString("hex")}`;
const testUrl = new URL(controlUrl);
testUrl.pathname = `/${dbName}`;
const readerUrl = new URL(testUrl);
readerUrl.username = auditRole;
readerUrl.password = rolePassword;
const quote = (value) => `"${value.replaceAll('"', '""')}"`;
const privateTestLogging = "SET log_statement = 'none'; SET log_min_duration_statement = -1; SET log_min_error_statement = 'PANIC'; SET log_error_verbosity = 'terse'";
class CheckFailure extends Error {}
function safeReason(error) {
  return error instanceof CheckFailure ? error.message :
    typeof error?.code === "string" && /^[A-Z0-9_]{2,31}$/.test(error.code) ? `system/database error ${error.code}` : "unexpected test or connection error";
}
const requireCheck = (condition, message) => {
  if (!condition) throw new CheckFailure(message);
};
const checkNoLeak = (output) => {
  for (const secret of [rolePassword, reportKey.toString("hex"), marker, decodeURIComponent(controlUrl.password)]) {
    if (secret) requireCheck(!output.includes(secret), "CLI output exposed protected test data.");
  }
};

function runNode(args, env) {
  const result = spawnSync(process.execPath, args, {
    cwd: root,
    env: { ...process.env, ...env },
    encoding: "utf8",
    timeout: 120_000,
    maxBuffer: 4 * 1024 * 1024,
  });
  const output = `${result.stdout || ""}${result.stderr || ""}`;
  checkNoLeak(output);
  if (result.error || result.signal !== null) throw new CheckFailure("A P012.0 E2E child process failed or timed out.");
  return { status: result.status, output };
}

const tsx = path.join(root, "node_modules", "tsx", "dist", "cli.mjs");
function audit(reportPath, options = {}) {
  return runNode([tsx, path.join(root, "scripts", "audit-access.ts")], {
    P0120_AUDIT_DATABASE_URL: readerUrl.toString(),
    P0120_REPORT_KEY: reportKey.toString("hex"),
    P0120_REPORT_PATH: reportPath,
    ...options,
  });
}

function pseudonym(kind, value) {
  const key = createHmac("sha256", reportKey).update("notio-access-audit-pseudonym-v1").digest();
  return createHmac("sha256", key).update(kind).update("\0").update(value).digest("hex");
}

function decrypt(input) {
  const envelope = JSON.parse(input);
  requireCheck(envelope.format === "notio-access-audit-aes256gcm-v1", "Unexpected report format.");
  const decipher = createDecipheriv("aes-256-gcm", reportKey, Buffer.from(envelope.iv, "base64"));
  decipher.setAAD(Buffer.from(envelope.format));
  decipher.setAuthTag(Buffer.from(envelope.tag, "base64"));
  return JSON.parse(Buffer.concat([decipher.update(Buffer.from(envelope.ciphertext, "base64")), decipher.final()]).toString("utf8"));
}

async function denied(client, sql) {
  try {
    await client.query(sql);
  } catch (error) {
    requireCheck(error.code === "42501", "Write/DDL failed for a reason other than insufficient privilege.");
    return;
  }
  throw new CheckFailure("A write or DDL operation unexpectedly succeeded.");
}

async function fixtures(client) {
  const ids = Object.fromEntries([
    "owner", "admin", "editor", "viewer", "disabled", "otherOwner", "w", "other", "root",
    "child", "deleted", "underDeleted", "container", "record", "directRecord", "otherPage", "database",
    "unowned", "unownedPage", "deletedContainer", "deletedRecord", "deletedDirectRecord", "deletedDatabase",
  ].map((name) => [name, randomUUID()]));
  await client.query("BEGIN");
  for (const name of ["owner", "admin", "editor", "viewer", "disabled", "otherOwner"]) {
    await client.query("INSERT INTO auth_users (id, name, email, account_status, updated_at) VALUES ($1, $2, $3, $4, now())",
      [ids[name], marker, `${name}@example.invalid`, name === "disabled" ? "DISABLED" : "ACTIVE"]);
  }
  for (const [workspace, owner] of [["w", "owner"], ["other", "otherOwner"], ["unowned", null]]) {
    await client.query("INSERT INTO workspaces (id, name, owner_user_id, updated_at) VALUES ($1, $2, $3, now())", [ids[workspace], marker, owner ? ids[owner] : null]);
  }
  for (const [workspace, user, role] of [
    ["w", "owner", "OWNER"], ["w", "admin", "ADMIN"], ["w", "editor", "EDITOR"],
    ["w", "viewer", "VIEWER"], ["w", "disabled", "EDITOR"], ["other", "otherOwner", "OWNER"], ["unowned", "editor", "OWNER"],
  ]) {
    await client.query("INSERT INTO workspace_memberships (id, workspace_id, user_id, role, updated_at) VALUES ($1, $2, $3, $4, now())",
      [randomUUID(), ids[workspace], ids[user], role]);
  }
  for (const [page, workspace, parent, deleted] of [
    ["root", "w", null, false], ["child", "w", "root", false], ["deleted", "w", null, true],
    ["underDeleted", "w", "deleted", false], ["container", "w", null, false],
    ["record", "w", null, false], ["directRecord", "w", null, false], ["otherPage", "other", null, false],
    ["deletedContainer", "w", null, false], ["deletedRecord", "w", null, false],
    ["deletedDirectRecord", "w", null, false], ["unownedPage", "unowned", null, false],
  ]) {
    await client.query("INSERT INTO pages (id, workspace_id, parent_id, title, deleted_at, updated_at) VALUES ($1, $2, $3, $4, CASE WHEN $5 THEN now() END, now())",
      [ids[page], ids[workspace], parent ? ids[parent] : null, marker, deleted]);
  }
  await client.query("INSERT INTO databases (id, workspace_id, page_id, title, updated_at) VALUES ($1, $2, $3, $4, now())",
    [ids.database, ids.w, ids.container, marker]);
  await client.query("INSERT INTO databases (id, workspace_id, page_id, title, deleted_at, updated_at) VALUES ($1, $2, $3, $4, now(), now())",
    [ids.deletedDatabase, ids.w, ids.deletedContainer, marker]);
  for (const [page, database] of [["record", "database"], ["directRecord", "database"], ["deletedRecord", "deletedDatabase"], ["deletedDirectRecord", "deletedDatabase"]]) {
    await client.query("INSERT INTO database_records (id, workspace_id, database_id, page_id, updated_at) VALUES ($1, $2, $3, $4, now())",
      [randomUUID(), ids.w, ids[database], ids[page]]);
  }
  for (const [page, user, permission] of [
    ["root", "editor", "READ"], ["container", "editor", "EDIT"], ["container", "viewer", "EDIT"],
    ["directRecord", "editor", "READ"], ["deleted", "editor", "EDIT"], ["deletedContainer", "editor", "EDIT"],
    ["deletedDirectRecord", "editor", "READ"],
  ]) {
    await client.query("INSERT INTO page_grants (id, workspace_id, page_id, user_id, permission, updated_at) VALUES ($1, $2, $3, $4, $5, now())",
      [randomUUID(), ids.w, ids[page], ids[user], permission]);
  }
  await client.query("COMMIT");
  return ids;
}

async function verifyReport(report, ids) {
  requireCheck(report.policy === "current-workspace-page-access" && report.workspaces.length === 3, "Incorrect workspace inventory.");
  const workspace = report.workspaces.find((item) => item.workspace === pseudonym("workspace", ids.w));
  const other = report.workspaces.find((item) => item.workspace === pseudonym("workspace", ids.other));
  const unowned = report.workspaces.find((item) => item.workspace === pseudonym("workspace", ids.unowned));
  requireCheck(workspace && other && unowned, "Missing workspace inventory.");
  requireCheck(workspace.activePages === 9 && workspace.deletedPages === 1 && workspace.databaseRecords === 4 &&
    workspace.pagesWithoutKnownOwner === 10 && workspace.inactiveMembers === 1 && workspace.directGrants === 7,
  "Incorrect inventory counts.");
  requireCheck(workspace.anomalies.some((item) => item.kind === "active-page-under-deleted-parent" &&
    item.page === pseudonym("page", ids.underDeleted)), "Missing hierarchy anomaly.");
  requireCheck(workspace.anomalies.some((item) => item.kind === "active-record-under-deleted-database" &&
    item.page === pseudonym("page", ids.deletedRecord)), "Missing deleted database anomaly.");
  requireCheck(unowned.anomalies.some((item) => item.kind === "invalid-workspace-owner") &&
    unowned.anomalies.some((item) => item.kind === "conflicting-workspace-owner") &&
    unowned.permissions.every((entry) => entry.active === "NONE" && entry.includingDeleted === "NONE"),
  "Missing or inconsistent workspace ownership was not denied.");
  requireCheck(report.workspaces.every((item) => item.pages.every((page) => page.ownership === "UNRESOLVED")),
    "Unresolved page ownership was automatically classified.");
  const permission = (user, page) => workspace.permissions.find((entry) =>
    entry.user === pseudonym("user", ids[user]) && entry.page === pseudonym("page", ids[page]));
  for (const [user, page, active, includingDeleted] of [
    ["owner", "child", "EDIT", "EDIT"], ["admin", "child", "EDIT", "EDIT"],
    ["editor", "root", "READ", "READ"], ["editor", "child", "NONE", "NONE"],
    ["editor", "record", "EDIT", "EDIT"], ["editor", "directRecord", "READ", "READ"],
    ["viewer", "record", "READ", "READ"], ["disabled", "root", "NONE", "NONE"],
    ["editor", "deleted", "NONE", "EDIT"],
    ["editor", "deletedRecord", "NONE", "NONE"], ["editor", "deletedDirectRecord", "READ", "READ"],
  ]) {
    const entry = permission(user, page);
    requireCheck(entry?.active === active && entry.includingDeleted === includingDeleted, "Incorrect effective permission.");
  }
  requireCheck(!other.permissions.some((entry) => entry.user === pseudonym("user", ids.editor)),
    "Cross-workspace membership leaked into the inventory.");
  const { compareHypotheticalAccess, inspectHypotheticalMappings } = await import("../src/features/access-audit/comparison.ts");
  const before = workspace.permissions.map((entry) => ({
    workspace: workspace.workspace, user: entry.user, page: entry.page, permission: entry.active,
  }));
  const target = before.map((entry) => entry.user === pseudonym("user", ids.editor) && entry.page === pseudonym("page", ids.root)
    ? { ...entry, permission: "EDIT" } : entry);
  const comparison = compareHypotheticalAccess(before, target);
  requireCheck(comparison.critical && comparison.blocked && comparison.changes.some((entry) => entry.kind === "EXPANDED"),
    "Hypothetical access expansion did not block the migration.");
  const mapping = inspectHypotheticalMappings([{
    workspace: workspace.workspace, page: pseudonym("page", ids.root), parent: null,
    databasePage: null, scope: "UNRESOLVED", owner: null, teamspace: null,
  }]);
  requireCheck(mapping.blocked && mapping.unresolved.length === 1, "Unresolved hypothetical mapping was accepted.");
}

async function main() {
  const control = new Client({ connectionString: controlUrl.toString(), connectionTimeoutMillis: 10000 });
  let databaseCreated = false;
  let readerCreated = false;
  let inheritedCreated = false;
  let temp;
  let test;
  let reader;
  let connected = false;
  let forbiddenPathWasAbsent = false;
  let testFailed = false;
  let testError;
  const failures = [];
  const forbiddenReport = path.join(root, `p0120-forbidden-${suffix}.enc`);
  try {
    await control.connect();
    connected = true;
    await control.query(privateTestLogging);
    await control.query(`CREATE DATABASE ${quote(dbName)} TEMPLATE template0`);
    databaseCreated = true;
    await control.query(`CREATE ROLE ${quote(auditRole)} LOGIN NOINHERIT PASSWORD '${rolePassword}'`);
    readerCreated = true;
    await control.query(`CREATE ROLE ${quote(inheritedRole)} NOLOGIN`);
    inheritedCreated = true;
    const migration = runNode([path.join(root, "node_modules", "prisma", "build", "index.js"), "migrate", "deploy"], {
      DATABASE_URL: testUrl.toString(),
    });
    requireCheck(migration.status === 0, "Migrating the synthetic test database failed.");
    test = new Client({ connectionString: testUrl.toString() });
    await test.connect();
    await test.query(privateTestLogging);
    const ids = await fixtures(test);
    await test.query("CREATE TABLE public.p0120_catalog_fixture (id integer PRIMARY KEY, payload text)");
    await test.query("CREATE SEQUENCE public.p0120_catalog_sequence");
    await test.query(`REVOKE ALL ON DATABASE ${quote(dbName)} FROM PUBLIC`);
    await test.query(`GRANT CONNECT ON DATABASE ${quote(dbName)} TO ${quote(auditRole)}`);
    await test.query("REVOKE CREATE ON SCHEMA public FROM PUBLIC");
    await test.query(`GRANT USAGE ON SCHEMA public TO ${quote(auditRole)}`);
    const tables = [
      "workspaces", "auth_users", "workspace_memberships", "pages", "page_grants", "databases", "database_records",
      "media_assets", "page_media_references", "page_database_references", "page_comment_threads", "page_comments",
      "comment_mentions", "comment_notifications", "collaboration_documents", "collaboration_updates", "page_versions",
    ];
    await test.query(`GRANT SELECT ON ${tables.map((table) => `public.${quote(table)}`).join(", ")} TO ${quote(auditRole)}`);
    reader = new Client({ connectionString: readerUrl.toString() });
    await reader.connect();
    const catalog = await reader.query(`
      SELECT t.relkind AS toast_kind, i.relkind AS index_kind
      FROM pg_catalog.pg_class c
      JOIN pg_catalog.pg_class t ON t.oid = c.reltoastrelid
      JOIN pg_catalog.pg_index x ON x.indrelid = t.oid
      JOIN pg_catalog.pg_class i ON i.oid = x.indexrelid
      WHERE c.oid = 'public.p0120_catalog_fixture'::regclass`);
    requireCheck(catalog.rows.some((row) => row.toast_kind === "t" && row.index_kind === "i"),
      "The fixture does not contain TOAST and TOAST index catalog objects.");
    await denied(reader, "UPDATE public.pages SET title = title WHERE false");
    await denied(reader, "CREATE TABLE public.p0120_forbidden (id integer)");
    await denied(reader, "CREATE TEMP TABLE p0120_forbidden (id integer)");
    temp = await mkdtemp(path.join(tmpdir(), "notio-p0120-e2e-"));
    const reportPath = path.join(temp, "inventory.enc");
    let result = audit(reportPath);
    requireCheck(result.status === 0 && result.output.includes("Verschlüsseltes Inventar erstellt."), "Audit CLI did not create an inventory.");
    const encrypted = await readFile(reportPath, "utf8");
    checkNoLeak(encrypted);
    requireCheck(!encrypted.includes(ids.w) && !encrypted.includes("permissions"), "Report is not encrypted.");
    const report = decrypt(encrypted);
    checkNoLeak(JSON.stringify(report));
    requireCheck(!JSON.stringify(report).includes(ids.w), "Report contains raw identifiers.");
    await verifyReport(report, ids);
    const hash = createHash("sha256").update(encrypted).digest("hex");
    result = audit(reportPath);
    requireCheck(result.status !== 0 && createHash("sha256").update(await readFile(reportPath)).digest("hex") === hash,
      "Existing report was overwritten or accepted.");
    result = audit(path.join(temp, "invalid.enc"), { P0120_REPORT_KEY: "invalid" });
    requireCheck(result.status !== 0 && result.output.includes("P0120_REPORT_KEY"), "Invalid key was not rejected.");
    result = audit(path.join(temp, "connection.enc"), { P0120_AUDIT_DATABASE_URL: "not-a-postgres-url" });
    requireCheck(result.status !== 0 && result.output.includes("Audit-Datenbankadresse"), "Invalid database URL was not rejected.");
    const nonexistentUrl = new URL(readerUrl);
    nonexistentUrl.pathname = `/p0120_absent_${suffix}`;
    requireCheck(audit(path.join(temp, "absent.enc"), { P0120_AUDIT_DATABASE_URL: nonexistentUrl.toString() }).status !== 0,
      "A nonexistent database was accepted.");
    requireCheck(!existsSync(forbiddenReport), "Generated repository test path already exists.");
    forbiddenPathWasAbsent = true;
    result = audit(forbiddenReport);
    requireCheck(result.status !== 0 && result.output.includes("nicht im Repository") && !existsSync(forbiddenReport),
      "Repository report output was accepted.");

    await test.query(`REVOKE SELECT ON public.pages FROM ${quote(auditRole)}`);
    result = audit(path.join(temp, "missing-select.enc"));
    requireCheck(result.status !== 0 && result.output.includes("Audit-Tabellen fehlen"), "Missing SELECT privilege was accepted.");
    await test.query(`GRANT SELECT ON public.pages TO ${quote(auditRole)}`);

    await test.query("ALTER TABLE public.pages RENAME TO p0120_original_pages");
    await test.query("CREATE INDEX pages ON public.p0120_original_pages (id)");
    result = audit(path.join(temp, "non-table.enc"));
    requireCheck(result.status !== 0 && result.output.includes("Audit-Tabellen fehlen"), "A non-table audit object was not rejected.");
    await test.query("DROP INDEX public.pages");
    await test.query("ALTER TABLE public.p0120_original_pages RENAME TO pages");

    await test.query("GRANT UPDATE ON public.pages TO PUBLIC");
    await reader.query("BEGIN");
    await reader.query("UPDATE public.pages SET title = title WHERE false");
    await reader.query("ROLLBACK");
    result = audit(path.join(temp, "public-write.enc"));
    requireCheck(result.status !== 0 && result.output.includes("technisch schreibgeschützte"), "PUBLIC write privilege was accepted.");
    await test.query("REVOKE UPDATE ON public.pages FROM PUBLIC");

    await test.query("GRANT USAGE ON SEQUENCE public.p0120_catalog_sequence TO PUBLIC");
    const sequencePrivilege = await reader.query("SELECT pg_catalog.has_sequence_privilege(current_user, 'public.p0120_catalog_sequence', 'USAGE') AS granted");
    requireCheck(sequencePrivilege.rows[0]?.granted === true, "PUBLIC sequence privilege was not effective.");
    result = audit(path.join(temp, "public-sequence.enc"));
    requireCheck(result.status !== 0 && result.output.includes("technisch schreibgeschützte"), "PUBLIC sequence privilege was accepted.");
    await test.query("REVOKE USAGE ON SEQUENCE public.p0120_catalog_sequence FROM PUBLIC");

    await test.query(`GRANT INSERT ON public.pages TO ${quote(auditRole)}`);
    const tablePrivilege = await reader.query("SELECT pg_catalog.has_table_privilege(current_user, 'public.pages', 'INSERT') AS granted");
    requireCheck(tablePrivilege.rows[0]?.granted === true, "Direct table write privilege was not effective.");
    result = audit(path.join(temp, "direct-write.enc"));
    requireCheck(result.status !== 0 && result.output.includes("technisch schreibgeschützte"), "Direct table write privilege was accepted.");
    await test.query(`REVOKE INSERT ON public.pages FROM ${quote(auditRole)}`);

    await test.query("GRANT CREATE ON SCHEMA public TO PUBLIC");
    const schemaPrivilege = await reader.query("SELECT pg_catalog.has_schema_privilege(current_user, 'public', 'CREATE') AS granted");
    requireCheck(schemaPrivilege.rows[0]?.granted === true, "PUBLIC schema CREATE privilege was not effective.");
    result = audit(path.join(temp, "public-ddl.enc"));
    requireCheck(result.status !== 0 && result.output.includes("technisch schreibgeschützte"), "PUBLIC schema CREATE privilege was accepted.");
    await test.query("REVOKE CREATE ON SCHEMA public FROM PUBLIC");

    await test.query(`GRANT TEMPORARY ON DATABASE ${quote(dbName)} TO PUBLIC`);
    const databasePrivilege = await reader.query("SELECT pg_catalog.has_database_privilege(current_user, current_database(), 'TEMPORARY') AS granted");
    requireCheck(databasePrivilege.rows[0]?.granted === true, "PUBLIC database TEMP privilege was not effective.");
    result = audit(path.join(temp, "public-temp.enc"));
    requireCheck(result.status !== 0 && result.output.includes("technisch schreibgeschützte"), "PUBLIC database TEMP privilege was accepted.");
    await test.query(`REVOKE TEMPORARY ON DATABASE ${quote(dbName)} FROM PUBLIC`);

    await control.query(`ALTER ROLE ${quote(auditRole)} CREATEDB`);
    const rolePrivilege = await reader.query("SELECT rolcreatedb AS granted FROM pg_catalog.pg_roles WHERE rolname = current_user");
    requireCheck(rolePrivilege.rows[0]?.granted === true, "CREATEDB role privilege was not effective.");
    result = audit(path.join(temp, "createdb-role.enc"));
    requireCheck(result.status !== 0 && result.output.includes("technisch schreibgeschützte"), "CREATEDB role privilege was accepted.");
    await control.query(`ALTER ROLE ${quote(auditRole)} NOCREATEDB`);

    await test.query(`GRANT SELECT, UPDATE ON public.pages TO ${quote(inheritedRole)}`);
    await test.query(`GRANT ${quote(inheritedRole)} TO ${quote(auditRole)}`);
    await reader.query(`SET ROLE ${quote(inheritedRole)}`);
    await reader.query("UPDATE public.pages SET title = title WHERE false");
    await reader.query("RESET ROLE");
    result = audit(path.join(temp, "inherited-write.enc"));
    requireCheck(result.status !== 0 && result.output.includes("technisch schreibgeschützte"), "Reachable role write privilege was accepted.");
    await test.query(`REVOKE ${quote(inheritedRole)} FROM ${quote(auditRole)}`);
    await test.query(`REVOKE SELECT, UPDATE ON public.pages FROM ${quote(inheritedRole)}`);
    requireCheck(audit(path.join(temp, "restored.enc")).status === 0, "Audit failed after removing excess privileges.");
    requireCheck((await readdir(temp)).sort().join(",") === "inventory.enc,restored.enc",
      "Unexpected test report files were created.");
    checkNoLeak(await readFile(path.join(temp, "restored.enc"), "utf8"));
  } catch (error) {
    testFailed = true;
    testError = error;
  } finally {
    async function cleanup(name, action) {
      try {
        await action();
      } catch {
        failures.push(name);
      }
    }
    if (reader) await cleanup("reader connection", () => reader.end());
    if (test) await cleanup("test connection", () => test.end());
    if (connected && databaseCreated) await cleanup("test database", () => control.query(`DROP DATABASE ${quote(dbName)} WITH (FORCE)`));
    if (connected && readerCreated) await cleanup("audit role", () => control.query(`DROP ROLE ${quote(auditRole)}`));
    if (connected && inheritedCreated) await cleanup("inherited role", () => control.query(`DROP ROLE ${quote(inheritedRole)}`));
    if (connected) await cleanup("control connection", () => control.end());
    if (temp) await cleanup("temporary reports", () => rm(temp, { recursive: true, force: true }));
    if (forbiddenPathWasAbsent) await cleanup("repository test output", () => rm(forbiddenReport, { force: true }));
  }
  if (failures.length) throw new CheckFailure(`Cleanup failed for ${failures.join(", ")}${testFailed ? `; test: ${safeReason(testError)}` : ""}`);
  if (testFailed) throw testError;
  console.log("P012.0 PostgreSQL E2E: synthetic inventory and privilege checks passed.");
}

main().catch((error) => {
  console.error(`P012.0 PostgreSQL E2E failed: ${safeReason(error)}.`);
  process.exitCode = 1;
});
