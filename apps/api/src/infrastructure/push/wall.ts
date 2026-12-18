import type { PlannedWallNotice } from '../../domain/wall/notices';
import { wallCommentPushPayload, wallDecisionPushPayload } from '../../domain/notifications/wall-payloads';
import type { Env } from '../../env';
import { listWallOptOut } from '../d1/notification-prefs';
import { sendToMembers, type DeliverySummary } from './send';

/**
 * What happened on 表白墙, as the routes report it after the write has committed. comment: a new comment, pushing its
 * comment and reply notices; signedName is set only for a signed comment, so an anonymous one is always 有人.
 * decision: a moderator approved or rejected the member's pending confession. Likes, hides, restores and mutes stay
 * in the app. Member ids here are recipients only, never sent to anyone.
 * 写入提交之后由接口报告的表白墙事件。comment：一条新评论，推送其评论和回复消息；只有实名评论才带 signedName，因此匿名评论一律是「有人」。
 * decision：管理员通过或拒绝了成员待审核的表白。心动、隐藏、恢复和禁言只留在应用内。这里的成员 id 只是收件人，从不发给任何人。
 */
export type WallPushEvent =
  | { type: 'comment'; postId: string; commentId: string; signedName: string | null; text: string; notices: readonly PlannedWallNotice[] }
  | { type: 'decision'; postId: string; memberId: string; decision: 'approved' | 'rejected'; reason: string | null };

const NOTHING_SENT: DeliverySummary = { devices: 0, sent: 0, failed: 0, recipients: 0 };

/**
 * The members still to be pushed once those who turned 表白墙 off are left out. The switch is read on its own, apart
 * from the device join, so a database without migration 0020 reads as everyone on.
 * 去掉关闭了「表白墙」通知的成员之后仍要推送的人。这个开关单独读取，不在设备联表查询中，因此缺少迁移 0020 的数据库按全部开启处理。
 */
async function withoutOptOut(env: Env, memberIds: readonly string[]): Promise<string[]> {
  const unique = [...new Set(memberIds)];
  if (unique.length === 0) return [];
  const off = await listWallOptOut(env.DB, unique);
  return unique.filter((memberId) => !off.has(memberId));
}

async function sendWallEvent(env: Env, event: WallPushEvent): Promise<DeliverySummary> {
  const baseUrl = env.APP_BASE_URL;
  if (event.type === 'comment') {
    const kinds = new Map(event.notices.map((notice) => [notice.recipientId, notice.kind]));
    const recipients = await withoutOptOut(env, [...kinds.keys()]);
    if (recipients.length === 0) return NOTHING_SENT;
    return sendToMembers(env, recipients, (memberId, prefs) => {
      const kind = kinds.get(memberId);
      if (!kind) return null;
      return wallCommentPushPayload({
        postId: event.postId,
        commentId: event.commentId,
        kind,
        signedName: event.signedName,
        text: event.text,
        preview: prefs.preview,
        baseUrl,
      });
    });
  }
  const recipients = await withoutOptOut(env, [event.memberId]);
  if (recipients.length === 0) return NOTHING_SENT;
  return sendToMembers(env, recipients, (_memberId, prefs) =>
    wallDecisionPushPayload({ postId: event.postId, decision: event.decision, reason: event.reason, preview: prefs.preview, baseUrl }),
  );
}

/**
 * Sends the pushes for one event. It never throws: the notices are already stored, so a push failure is logged
 * without the member ids and the result counts nothing sent.
 * 发送一个事件的推送。从不抛出异常：消息已经保存，推送失败只记录日志（不含成员 id），结果计为未发送。
 */
export async function notifyWallEvent(env: Env, event: WallPushEvent): Promise<DeliverySummary> {
  try {
    return await sendWallEvent(env, event);
  } catch (err) {
    console.error(`push: wall ${event.type} for ${event.postId} failed`, err instanceof Error ? err.message : String(err));
    return NOTHING_SENT;
  }
}
