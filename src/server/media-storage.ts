import { mkdir, open, lstat, readFile, unlink } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";

const storageKeyPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(png|jpg|gif|webp|pdf|docx|xlsx|txt)$/i;

export interface MediaStorage {
  write(storageKey: string, data: Uint8Array): Promise<void>;
  read(storageKey: string): Promise<Uint8Array>;
  remove(storageKey: string): Promise<void>;
}

export function getMediaStoragePath() {
  const configuredPath = process.env.MEDIA_STORAGE_PATH;
  const storagePath = path.resolve(/*turbopackIgnore: true*/ configuredPath || path.join(homedir(), ".notio-oss", "media"));
  const projectPath = path.resolve(/*turbopackIgnore: true*/ process.cwd());
  const relativePath = path.relative(projectPath, storagePath);
  if (relativePath === "" || (!relativePath.startsWith("..") && !path.isAbsolute(relativePath))) {
    throw new Error("MEDIA_STORAGE_PATH must be outside the repository.");
  }
  return storagePath;
}

function resolveStorageKey(root: string, storageKey: string) {
  if (!storageKeyPattern.test(storageKey)) throw new Error("Invalid media storage key.");
  const resolvedPath = path.resolve(root, storageKey);
  if (path.dirname(resolvedPath) !== root) throw new Error("Invalid media storage key.");
  return resolvedPath;
}

export function createLocalMediaStorage(storageDirectory: string): MediaStorage {
  const root = path.resolve(storageDirectory);

  return {
    async write(storageKey, data) {
      const target = resolveStorageKey(root, storageKey);
      await mkdir(root, { recursive: true, mode: 0o700 });
      const file = await open(target, "wx", 0o600);
      try {
        await file.writeFile(data);
      } finally {
        await file.close();
      }
    },
    async read(storageKey) {
      const target = resolveStorageKey(root, storageKey);
      const metadata = await lstat(target);
      if (!metadata.isFile() || metadata.isSymbolicLink()) throw new Error("Media object is not a regular file.");
      return readFile(target);
    },
    async remove(storageKey) {
      const target = resolveStorageKey(root, storageKey);
      try {
        const metadata = await lstat(target);
        if (metadata.isSymbolicLink()) throw new Error("Media object is not a regular file.");
        await unlink(target);
      } catch (error) {
        if (isNodeError(error) && error.code === "ENOENT") return;
        throw error;
      }
    },
  };
}

function isNodeError(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && "code" in error;
}

export const mediaStorage = createLocalMediaStorage(getMediaStoragePath());
