import { prisma } from "@/server/database";

async function main(): Promise<void> {
  try {
    await prisma.$queryRaw`SELECT 1`;
    console.info("Database connection verified.");
  } finally {
    await prisma.$disconnect();
  }
}

main().catch(() => {
  console.error("Database connection verification failed. Check the local PostgreSQL service and DATABASE_URL.");
  process.exitCode = 1;
});