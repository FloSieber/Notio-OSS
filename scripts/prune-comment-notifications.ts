import { notificationRetentionCutoff } from "@/features/comments/notification-retention";
import { prisma } from "@/server/database";

async function main() {
  try {
    const result = await prisma.commentNotification.deleteMany({
      where: { readAt: { lt: notificationRetentionCutoff(new Date()) } },
    });
    console.info(`Removed ${result.count} expired read notifications.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error("Notification retention cleanup failed.", error instanceof Error ? error.name : "UnknownError");
  process.exitCode = 1;
});
