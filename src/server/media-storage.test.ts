import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { homedir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createLocalMediaStorage, getMediaStoragePath } from "./media-storage";

let temporaryDirectory: string | undefined;

afterEach(async () => {
  vi.unstubAllEnvs();
  if (temporaryDirectory) await rm(temporaryDirectory, { recursive: true, force: true });
  temporaryDirectory = undefined;
});

describe("local media storage", () => {
  it("defaults to the independent OSS storage namespace", () => {
    vi.stubEnv("MEDIA_STORAGE_PATH", "");
    expect(getMediaStoragePath()).toBe(path.join(homedir(), ".notio-oss", "media"));
  });
  it("writes, reads and removes a UUID-keyed file", async () => {
    temporaryDirectory = await mkdtemp(path.join(tmpdir(), "notion-media-"));
    const storage = createLocalMediaStorage(temporaryDirectory);
    const content = new Uint8Array([137, 80, 78, 71]);
    const key = "10000000-0000-4000-8000-000000000001.png";

    await storage.write(key, content);
    expect([...await storage.read(key)]).toEqual([...content]);
    await storage.remove(key);
    await expect(storage.read(key)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("rejects traversal and refuses to overwrite an existing media object", async () => {
    temporaryDirectory = await mkdtemp(path.join(tmpdir(), "notion-media-"));
    const storage = createLocalMediaStorage(temporaryDirectory);
    const key = "10000000-0000-4000-8000-000000000001.png";

    await expect(storage.write("../escape.png", new Uint8Array([1]))).rejects.toThrow("Invalid media storage key");
    await storage.write(key, new Uint8Array([1]));
    await expect(storage.write(key, new Uint8Array([2]))).rejects.toMatchObject({ code: "EEXIST" });
  });
});
