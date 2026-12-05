import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import type { CommentMention } from "@/features/comments/mention-validation";
import { lockCommentPagePermission } from "@/server/comment-page-access";
import { getWorkspaceContext } from "@/server/workspace-context";

export async function prepareCommentEvents(
  transaction: Prisma.TransactionClient,
  pageId: string,
  content: string,
  mentions: CommentMention[],
  previousMentions: readonly { userId: string; text: string }[],
  replyUserId: string | null,
) {
  const { workspaceId, userId } = getWorkspaceContext();
  const previous = new Set(previousMentions.map((mention) => mention.userId));
  const newMentions = new Set(mentions.map((mention) => mention.userId).filter((id) => !previous.has(id)));
  const changedMentions = mentions.filter((mention) =>
    !previousMentions.some((old) => old.userId === mention.userId && old.text === content.slice(mention.start, mention.end)));
  const targetIds = new Set(changedMentions.map((mention) => mention.userId));
  if (replyUserId) targetIds.add(replyUserId);
  const memberships = await transaction.workspaceMembership.findMany({
    where: { workspaceId, userId: { in: [...targetIds] }, user: { accountStatus: "ACTIVE" } },
    select: { userId: true, role: true, user: { select: { name: true } } },
  });
  const readable = new Set<string>();
  for (const membership of memberships) {
    const permission = await lockCommentPagePermission(transaction, pageId, membership.userId);
    if (permission) readable.add(membership.userId);
  }
  for (const mention of changedMentions) {
    const membership = memberships.find((member) => member.userId === mention.userId);
    if (!readable.has(mention.userId) || !membership || content.slice(mention.start, mention.end) !== `@${membership.user.name}`) {
      return { kind: "invalid-mention" } as const;
    }
  }

  const recipients = [];
  const eventTargets = new Set(newMentions);
  if (replyUserId) eventTargets.add(replyUserId);
  for (const recipientUserId of eventTargets) {
    if (recipientUserId === userId || !readable.has(recipientUserId)) continue;
    const isMention = newMentions.has(recipientUserId);
    const isReply = recipientUserId === replyUserId;
    recipients.push({
      recipientUserId,
      kind: isMention && isReply ? "MENTION_AND_REPLY" as const : isMention ? "MENTION" as const : "REPLY" as const,
    });
  }
  return { kind: "ok", recipients } as const;
}

export async function saveCommentEvents(
  transaction: Prisma.TransactionClient,
  comment: { id: string; workspaceId: string; pageId: string; threadId: string; revision: number },
  mentions: CommentMention[],
  recipients: { recipientUserId: string; kind: "MENTION" | "REPLY" | "MENTION_AND_REPLY" }[],
) {
  const { userId } = getWorkspaceContext();
  await transaction.commentMention.deleteMany({ where: { commentId: comment.id } });
  if (mentions.length) {
    await transaction.commentMention.createMany({
      data: mentions.map((mention) => ({
        commentId: comment.id,
        workspaceId: comment.workspaceId,
        pageId: comment.pageId,
        threadId: comment.threadId,
        ...mention,
      })),
    });
  }
  if (recipients.length) {
    await transaction.commentNotification.createMany({
      data: recipients.map((recipient) => ({
        ...recipient,
        workspaceId: comment.workspaceId,
        pageId: comment.pageId,
        threadId: comment.threadId,
        commentId: comment.id,
        commentRevision: comment.revision,
        actorUserId: userId,
      })),
    });
  }
}
