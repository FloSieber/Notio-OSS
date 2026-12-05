import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { open, readFile, realpath } from "node:fs/promises";
import path from "node:path";

const format = "notio-access-audit-aes256gcm-v1";

export function parseReportKey(value: string | undefined) {
  if (!value || !/^[0-9a-f]{64}$/i.test(value)) throw new Error("P0120_REPORT_KEY muss ein zufälliger 32-Byte-Hexschlüssel sein.");
  return Buffer.from(value, "hex");
}

export function encryptReport(report: unknown, key: Buffer) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(format));
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(report), "utf8"), cipher.final()]);
  return JSON.stringify({ format, iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64"), ciphertext: ciphertext.toString("base64") });
}

export function decryptReport(input: string, key: Buffer): unknown {
  const value: unknown = JSON.parse(input);
  if (!value || typeof value !== "object" || !("format" in value) || value.format !== format ||
      !("iv" in value) || typeof value.iv !== "string" || !("tag" in value) || typeof value.tag !== "string" ||
      !("ciphertext" in value) || typeof value.ciphertext !== "string") throw new Error("Ungültiges Berichtsformat.");
  const iv = Buffer.from(value.iv, "base64");
  const tag = Buffer.from(value.tag, "base64");
  if (iv.length !== 12 || tag.length !== 16) throw new Error("Ungültiges Berichtsformat.");
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAAD(Buffer.from(format));
  decipher.setAuthTag(tag);
  return JSON.parse(Buffer.concat([decipher.update(Buffer.from(value.ciphertext, "base64")), decipher.final()]).toString("utf8")) as unknown;
}

async function externalPath(filename: string, repository: string) {
  if (!path.isAbsolute(filename)) throw new Error("Der Berichtspfad muss absolut sein.");
  const directory = await realpath(path.dirname(filename));
  const root = await realpath(repository);
  const relative = path.relative(root, directory);
  if (!relative || relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)) {
    throw new Error("Berichte dürfen nicht im Repository gespeichert werden.");
  }
  return path.join(directory, path.basename(filename));
}

export async function writeEncryptedReport(filename: string, repository: string, report: unknown, key: Buffer) {
  const target = await externalPath(filename, repository);
  const file = await open(target, "wx", 0o600);
  try {
    await file.writeFile(encryptReport(report, key), "utf8");
  } finally {
    await file.close();
  }
}

export async function readEncryptedReport(filename: string, repository: string, key: Buffer) {
  const target = await externalPath(filename, repository);
  return decryptReport(await readFile(target, "utf8"), key);
}
