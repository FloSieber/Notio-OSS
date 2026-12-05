import { Buffer } from "node:buffer";
import path from "node:path";
import { fileTypeFromBuffer } from "file-type";

export const maximumMediaUploadBytes = 25 * 1024 * 1024;

const supportedTypes = {
  png: { mimeType: "image/png", category: "image" },
  jpg: { mimeType: "image/jpeg", category: "image" },
  gif: { mimeType: "image/gif", category: "image" },
  webp: { mimeType: "image/webp", category: "image" },
  pdf: { mimeType: "application/pdf", category: "attachment" },
  docx: { mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", category: "attachment" },
  xlsx: { mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", category: "attachment" },
  txt: { mimeType: "text/plain", category: "attachment" },
} as const;

export type MediaCategory = (typeof supportedTypes)[keyof typeof supportedTypes]["category"];

export class MediaValidationError extends Error {
  constructor(readonly code: "invalid" | "too-large", message: string) {
    super(message);
    this.name = "MediaValidationError";
  }
}

export function getMaximumMediaUploadBytes() {
  const configuredLimit = Number.parseInt(process.env.MEDIA_MAX_UPLOAD_BYTES ?? "", 10);
  if (!Number.isSafeInteger(configuredLimit) || configuredLimit < 1) return maximumMediaUploadBytes;
  return Math.min(configuredLimit, maximumMediaUploadBytes);
}

export function sanitizeOriginalFilename(value: string) {
  const basename = path.posix.basename(value.replaceAll("\\", "/"));
  const sanitized = Array.from(basename)
    .filter((character) => {
      const codePoint = character.codePointAt(0) ?? 0;
      return codePoint > 31 && codePoint !== 127;
    })
    .join("")
    .trim();
  if (!sanitized || sanitized === "." || sanitized === ".." || Buffer.byteLength(sanitized, "utf8") > 255) {
    throw new MediaValidationError("invalid", "Der Dateiname ist ungültig.");
  }
  return sanitized;
}

function normalizedExtension(filename: string) {
  const extension = path.posix.extname(filename).slice(1).toLowerCase();
  return extension === "jpeg" ? "jpg" : extension;
}

export async function inspectMediaUpload(
  filename: string,
  clientMimeType: string,
  contents: Uint8Array,
): Promise<{ originalFilename: string; extension: keyof typeof supportedTypes; mimeType: string; category: MediaCategory }> {
  if (contents.byteLength > getMaximumMediaUploadBytes()) {
    throw new MediaValidationError("too-large", "Die Datei überschreitet das Upload-Limit von 25 MB.");
  }
  if (contents.byteLength === 0) throw new MediaValidationError("invalid", "Leere Dateien können nicht hochgeladen werden.");

  const originalFilename = sanitizeOriginalFilename(filename);
  const extension = normalizedExtension(originalFilename) as keyof typeof supportedTypes;
  const definition = supportedTypes[extension];
  if (!definition) throw new MediaValidationError("invalid", "Dieser Dateityp ist nicht zulässig.");

  if (extension === "txt") {
    if (contents.includes(0)) throw new MediaValidationError("invalid", "Die TXT-Datei enthält ungültige Binärdaten.");
    try {
      new TextDecoder("utf-8", { fatal: true }).decode(contents);
    } catch {
      throw new MediaValidationError("invalid", "TXT-Dateien müssen gültiges UTF-8 enthalten.");
    }
    try {
      const detectedBinaryType = await fileTypeFromBuffer(Buffer.from(contents));
      if (detectedBinaryType) throw new MediaValidationError("invalid", "Der Dateiinhalt ist kein zulässiger Text.");
    } catch (error) {
      if (error instanceof MediaValidationError) throw error;
      throw new MediaValidationError("invalid", "Der Dateiinhalt konnte nicht sicher geprüft werden.");
    }
  } else {
    let detected: Awaited<ReturnType<typeof fileTypeFromBuffer>>;
    try {
      detected = await fileTypeFromBuffer(Buffer.from(contents));
    } catch {
      throw new MediaValidationError("invalid", "Der Dateiinhalt konnte nicht sicher geprüft werden.");
    }
    const expectedExtension = extension === "jpg" ? "jpg" : extension;
    if (!detected || detected.ext !== expectedExtension || detected.mime !== definition.mimeType) {
      throw new MediaValidationError("invalid", "Der Dateiinhalt stimmt nicht mit einem zulässigen Dateityp überein.");
    }
  }

  if (clientMimeType && clientMimeType !== "application/octet-stream" && clientMimeType !== definition.mimeType) {
    throw new MediaValidationError("invalid", "Der angegebene MIME-Type stimmt nicht mit dem Dateityp überein.");
  }

  return { originalFilename, extension, mimeType: definition.mimeType, category: definition.category };
}