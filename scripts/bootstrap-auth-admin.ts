import { emitKeypressEvents } from "node:readline";
import { StringDecoder } from "node:string_decoder";
import process from "node:process";
import { existsSync } from "node:fs";
import { prisma } from "@/server/database";
import { assignWorkspaceOwner } from "@/server/workspace-bootstrap";

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function parseArguments(arguments_: string[]) {
  const parsed = new Map<string, string>();
  for (let index = 0; index < arguments_.length; index += 2) {
    const key = arguments_[index];
    const value = arguments_[index + 1];
    if (!key?.startsWith("--") || !value || value.startsWith("--")) throw new Error("Expected --workspace-id, --email, and --name arguments.");
    parsed.set(key, value);
  }
  const workspaceId = parsed.get("--workspace-id");
  const email = parsed.get("--email")?.trim().toLowerCase();
  const name = parsed.get("--name")?.trim();
  if (!workspaceId || !uuidPattern.test(workspaceId) || !email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
    !name || name.length > 80 || parsed.size !== 3) {
    throw new Error("Provide a valid --workspace-id UUID, --email address, and --name (1-80 characters).");
  }
  return { workspaceId, email, name };
}

function readHidden(prompt: string) {
  const input = process.stdin;
  if (!input.isTTY || typeof input.setRawMode !== "function") {
    throw new Error("Bootstrap requires an interactive terminal so the password can be entered without echo.");
  }
  emitKeypressEvents(input);
  process.stdout.write(prompt);
  input.setRawMode(true);
  input.resume();
  const decoder = new StringDecoder("utf8");

  return new Promise<string>((resolve, reject) => {
    let value = "";
    const onData = (chunk: Buffer) => {
      for (const character of decoder.write(chunk)) {
        if (character === "\u0003") {
          cleanup();
          process.stdout.write("\n");
          reject(new Error("Bootstrap cancelled."));
          return;
        }
        if (character === "\r" || character === "\n") {
          cleanup();
          process.stdout.write("\n");
          resolve(value);
          return;
        }
        if (character === "\b" || character === "\u007f") {
          const characters = Array.from(value);
          if (characters.length) {
            characters.pop();
            value = characters.join("");
            process.stdout.write("\b \b");
          }
          continue;
        }
        if (/\p{Cc}/u.test(character)) continue;
        value += character;
        process.stdout.write("*");
      }
    };
    const cleanup = () => {
      input.off("data", onData);
      input.setRawMode(false);
    };
    input.on("data", onData);
  });
}

async function main() {
  if (existsSync(".env")) process.loadEnvFile();
  const databaseUrl = process.env.DATABASE_URL;
  const databaseHost = databaseUrl ? new URL(databaseUrl).hostname.replace(/^\[|\]$/g, "") : "";
  if (!["localhost", "127.0.0.1", "::1"].includes(databaseHost)) {
    throw new Error("auth:bootstrap is restricted to a local loopback database. Production provisioning is not enabled by this command.");
  }
  const { workspaceId, email, name } = parseArguments(process.argv.slice(2));
  const password = await readHidden("Administrator password (10-128 characters): ");
  const confirmation = await readHidden("Confirm password: ");
  if (password.length < 10 || password.length > 128 || password !== confirmation) {
    throw new Error("Passwords must match and contain between 10 and 128 characters.");
  }

  try {
    const result = await assignWorkspaceOwner({ workspaceId, email, name, password });
    if (result.kind === "already-assigned") {
      console.info(`Workspace ${workspaceId} is already assigned to ${email}; no changes were made.`);
      return;
    }
    console.info(`Initial owner assigned to workspace ${workspaceId} for ${email}.`);
    console.info("Email verification, password reset, and public signup remain unavailable until mail delivery and invitation flows are configured.");
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "Bootstrap failed.";
  console.error(message);
  process.exitCode = 1;
});