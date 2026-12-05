import { createCollaborationServer } from "./server";

async function main() {
  const collaborationServer = createCollaborationServer();
  const address = await collaborationServer.listen();
  process.stdout.write(`Notio collaboration listening on ${address.address}:${address.port}\n`);
  const shutdown = () => { void collaborationServer.destroy().then(() => process.exit(0)); };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}

void main().catch(() => {
  process.stderr.write("Notio collaboration failed to start.\n");
  process.exitCode = 1;
});
