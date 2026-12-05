import { Client } from "pg";
import path from "node:path";
import { readAuditSnapshot } from "../src/features/access-audit/database";
import { buildInventory } from "../src/features/access-audit/inventory";
import { parseReportKey, readEncryptedReport, writeEncryptedReport } from "../src/features/access-audit/report";

async function main() {
  const repository = path.resolve(__dirname, "..");
  const key = parseReportKey(process.env.P0120_REPORT_KEY);
  const output = process.env.P0120_REPORT_PATH;
  if (!output) throw new Error("P0120_REPORT_PATH muss einen absoluten Pfad außerhalb des Repositorys enthalten.");
  if (process.argv.length === 3 && process.argv[2] === "--inspect") {
    if (!process.stdout.isTTY) throw new Error("Die entschlüsselte Ausgabe ist nur an einem interaktiven Terminal erlaubt.");
    const report = await readEncryptedReport(output, repository, key);
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    return;
  }
  if (process.argv.length !== 2) throw new Error("Unbekannte Option.");
  const connectionString = process.env.P0120_AUDIT_DATABASE_URL;
  if (!connectionString) throw new Error("P0120_AUDIT_DATABASE_URL für eine dedizierte Read-only-Rolle fehlt.");
  let url: URL;
  try {
    url = new URL(connectionString);
  } catch {
    throw new Error("Die Audit-Datenbankadresse ist ungültig.");
  }
  if (!["postgres:", "postgresql:"].includes(url.protocol) || !url.hostname || !url.username || url.pathname === "/" || url.search || url.hash) {
    throw new Error("Die Audit-Datenbankadresse muss eine explizite PostgreSQL-Verbindung ohne URL-Optionen sein.");
  }
  const client = new Client({ connectionString, application_name: "notio-access-audit", connectionTimeoutMillis: 10000 });
  try {
    await client.connect();
    const snapshot = await readAuditSnapshot({
      query: async (sql) => ({ rows: (await client.query(sql)).rows }),
    });
    await writeEncryptedReport(output, repository, buildInventory(snapshot, key), key);
  } finally {
    await client.end();
  }
  process.stdout.write("Verschlüsseltes Inventar erstellt.\n");
}

main().catch((error: unknown) => {
  // Database and filesystem errors can contain credentials or sensitive paths.
  const known = error instanceof Error && [
    "P0120_REPORT_KEY", "P0120_REPORT_PATH", "P0120_AUDIT_DATABASE_URL",
    "Eine technisch schreibgeschützte", "Audit-Tabellen fehlen", "Das Inventar überschreitet",
    "Die Datenbank lieferte", "Die Audit-Datenbankadresse", "Der Berichtspfad",
    "Berichte dürfen", "Unbekannte Option", "Die entschlüsselte Ausgabe",
  ].some((prefix) => error.message.startsWith(prefix));
  console.error(known ? error.message : "Audit fehlgeschlagen: Datenbank, Berichtsdatei oder Schlüssel prüfen.");
  process.exitCode = 1;
});
