import { Hono, type Context } from 'hono';
import {
  canManageWall,
  canModerateWall,
  canReadWallLog,
  canRevealWall,
  WALL_QUEUE_TABS,
  wallExcerpt,
  wallMuteUntil,
  type Role,
  type WallActionsResponse,
  type WallMutesResponse,
  type WallQueueItem,
  type WallQueueResponse,
  type WallQueueTab,
  type WallRevealResponse,
  type WallSettings,
  type WallTargetType,
} from '@utmmsc/shared';
import { readWallModeration, readWallMute, readWallReveal, readWallSettings, readWallTarget } from '../../../domain/wall/input';
import { summarizeWallReports, toWallAction, toWallComment, toWallMute, toWallPerson, toWallPost, type WallReader } from '../../../domain/wall/shape';
import { viewedRole } from '../../../infrastructure/d1/members';
import {
  approveWallPost,
  dismissWallReports,
  findWallMute,
  findWallReviewMode,
  findWallTarget,
  hideWallComment,
  hideWallPost,
  liftWallMute,
  listActiveWallMutes,
  listWallActions,
  listWallQueue,
  pinWallPost,
  placeWallMute,
  rejectWallPost,
  restoreWallComment,
  restoreWallPost,
  revealWallAuthor,
  setWallReviewMode,
  unpinWallPost,
  type WallChange,
  type WallChangeInput,
  type WallTargetFacts,
} from '../../../infrastructure/d1/wall-moderation';
import type { AppEnv } from '../../context';
import { memberRateLimit } from '../../middleware/rate-limit';
import { readJson } from '../../validation';
import {
  MINUTE,
  cursorOut,
  dayAgo,
  loadWallSession,
  readCursor,
  readInput,
  readOptionalBody,
  requireWallModeration,
  sendWallPush,
  wallAlreadyHandled,
  wallCommentNotFound,
  wallForbidden,
  wallInvalidQuery,
  wallModerationOwn,
  wallMuteNotFound,
  wallNotPublished,
  wallPinLimit,
  wallPostNotFound,
  wallRevealLimit,
  wallRevealSigned,
} from './common';

/**
 * Moderation of 表白墙 for its officers, each route checking its own permission on the viewed role: the queue,
 * decisions on posts and comments, dismissing reports, mutes, the reveal, 操作记录 and 发布前审核. No response names the
 * author of anonymous content except the logged reveal.
 * 表白墙管理人员的管理接口，每个接口按当前查看身份检查各自的权限：审核队列、对帖子和评论的处理、驳回投诉、禁言、查看作者、操作记录和发布前审核。
 * 除了留有记录的查看作者之外，任何响应都不会显示匿名内容的作者。
 */
export const moderationRoutes = new Hono<AppEnv>();

function roleOf(c: Context<AppEnv>): Role {
  return viewedRole(c.get('member'));
}

// Members who hold none of the wall's officer permissions get the same 403 on every moderation path.
// 不持有任何表白墙管理权限的成员，在所有管理路径上都得到同样的 403。
moderationRoutes.use('/moderation/*', async (c, next) => {
  const role = roleOf(c);
  if (!canModerateWall(role) && !canReadWallLog(role) && !canManageWall(role) && !canRevealWall(role)) throw wallForbidden();
  await next();
});

function requireModerator(c: Context<AppEnv>): Role {
  const role = roleOf(c);
  if (!canModerateWall(role)) throw wallForbidden();
  return role;
}

function readTab(raw: string | undefined): WallQueueTab {
  if (raw === undefined || raw === '') return 'pending';
  if (!(WALL_QUEUE_TABS as readonly string[]).includes(raw)) throw wallInvalidQuery();
  return raw as WallQueueTab;
}

/**
 * One page of a queue tab. It holds only items the moderator can act on: their own items, and signed comments whose
 * signer the tier rule puts out of their reach, are left out, by the same WHERE as the admin summary's counts.
 * 审核队列某个标签的一页。其中只有管理员能处理的内容：自己的内容，以及按档位规则无权处理其署名者的实名评论，都按与管理概览计数相同的 WHERE 排除。
 */
moderationRoutes.get('/moderation/queue', memberRateLimit('wall:moderation-queue', 120, MINUTE), async (c) => {
  const role = requireModerator(c);
  const tab = readTab(c.req.query('tab'));
  const cursor = readCursor(c.req.query('cursor'));
  const db = c.env.DB;
  const member = c.get('member');
  const [session, page] = await Promise.all([loadWallSession(db, member), listWallQueue(db, { id: member.id, role }, tab, cursor, new Date().toISOString())]);
  const reader: WallReader = session.reader;
  const items: WallQueueItem[] = page.items.map((item) => {
    const comment = item.comment;
    const postItem = item.targetType === 'post';
    const commentHidden = comment !== null && comment.hiddenAt !== null;
    const autoHidden = postItem ? item.post.status === 'hidden' && item.post.autoHidden : commentHidden && (comment?.autoHidden ?? false);
    // An automatic hide has no reason: autoHidden (and comment.hidden.auto) says what happened instead.
    // 自动隐藏没有理由：改由 autoHidden（以及 comment.hidden.auto）说明发生了什么。
    const hiddenReason = autoHidden ? null : postItem ? (item.post.status === 'hidden' ? item.post.moderationReason : null) : commentHidden ? (comment?.hiddenReason ?? null) : null;
    return {
      targetType: item.targetType,
      post: toWallPost(item.post, reader),
      comment: comment ? toWallComment(comment, reader) : null,
      status: postItem ? item.post.status : commentHidden ? 'hidden' : 'visible',
      holdReason: postItem && item.post.status === 'pending' ? item.post.holdReason : null,
      autoHidden,
      hiddenReason,
      reports: summarizeWallReports(item.reports),
      muted: item.muted,
    };
  });
  const response: WallQueueResponse = { items, nextCursor: cursorOut(page.nextCursor) };
  return c.json(response);
});

/**
 * Loads an item for a moderation decision and applies decideWallModeration: 404 when it does not exist or its author
 * deleted it, 403 for the moderator's own item, and for a signed comment the tier rule.
 * 载入要处理的内容并应用 decideWallModeration：不存在或已被作者删除时返回 404；管理员自己的内容返回 403；实名评论还适用档位规则。
 */
async function loadModerated(c: Context<AppEnv>, targetType: WallTargetType, targetId: string): Promise<WallTargetFacts> {
  const role = requireModerator(c);
  const target = await findWallTarget(c.env.DB, targetType, targetId);
  if (!target || target.deleted) throw targetType === 'post' ? wallPostNotFound() : wallCommentNotFound();
  requireWallModeration(role, { own: target.authorId === c.get('member').id, signedAuthorRole: target.signedAuthorRole });
  return target;
}

function changeInput(c: Context<AppEnv>, target: WallTargetFacts, reason: string | null): WallChangeInput {
  return { actorId: c.get('member').id, target, excerpt: wallExcerpt(target.body), reason, now: new Date().toISOString() };
}

type ChangeRunner = (db: D1Database, input: WallChangeInput) => Promise<WallChange>;

/** Runs one decision on a post with the optional reason of the body, after loadModerated. */
/** 在 loadModerated 之后，以请求体中的可选理由执行对帖子的一项处理。 */
async function changePost(c: Context<AppEnv>, run: ChangeRunner, withReason: boolean): Promise<{ target: WallTargetFacts; change: WallChange; reason: string | null }> {
  const target = await loadModerated(c, 'post', c.req.param('id') ?? '');
  const body = withReason ? await readOptionalBody(c) : {};
  const reason = withReason ? readInput(() => readWallModeration(body)) : null;
  const change = await run(c.env.DB, changeInput(c, target, reason));
  return { target, change, reason };
}

moderationRoutes.post('/moderation/posts/:id/approve', memberRateLimit('wall:moderation-post', 60, MINUTE), async (c) => {
  const { target, change } = await changePost(c, approveWallPost, false);
  if (change.done) sendWallPush(c, { type: 'decision', postId: target.postId, memberId: target.authorId, decision: 'approved', reason: null });
  else if (change.postStatus !== 'published') throw wallAlreadyHandled();
  return c.json({ ok: true });
});

moderationRoutes.post('/moderation/posts/:id/reject', memberRateLimit('wall:moderation-post', 60, MINUTE), async (c) => {
  const { target, change, reason } = await changePost(c, rejectWallPost, true);
  if (change.done) sendWallPush(c, { type: 'decision', postId: target.postId, memberId: target.authorId, decision: 'rejected', reason });
  else if (change.postStatus !== 'rejected') throw wallAlreadyHandled();
  return c.json({ ok: true });
});

moderationRoutes.post('/moderation/posts/:id/hide', memberRateLimit('wall:moderation-post', 60, MINUTE), async (c) => {
  const { change } = await changePost(c, hideWallPost, true);
  if (!change.done && change.postStatus !== 'hidden') throw wallNotPublished();
  return c.json({ ok: true });
});

moderationRoutes.post('/moderation/posts/:id/restore', memberRateLimit('wall:moderation-post', 60, MINUTE), async (c) => {
  const { change } = await changePost(c, restoreWallPost, false);
  if (!change.done && change.postStatus !== 'published') throw wallNotPublished();
  return c.json({ ok: true });
});

moderationRoutes.post('/moderation/posts/:id/pin', memberRateLimit('wall:moderation-post', 60, MINUTE), async (c) => {
  const { change } = await changePost(c, pinWallPost, false);
  if (!change.done && !change.pinned) throw change.postStatus === 'published' ? wallPinLimit() : wallNotPublished();
  return c.json({ ok: true });
});

moderationRoutes.post('/moderation/posts/:id/unpin', memberRateLimit('wall:moderation-post', 60, MINUTE), async (c) => {
  await changePost(c, unpinWallPost, false);
  return c.json({ ok: true });
});

moderationRoutes.post('/moderation/comments/:id/hide', memberRateLimit('wall:moderation-comment', 60, MINUTE), async (c) => {
  const target = await loadModerated(c, 'comment', c.req.param('id'));
  const body = await readOptionalBody(c);
  await hideWallComment(c.env.DB, changeInput(c, target, readInput(() => readWallModeration(body))));
  return c.json({ ok: true });
});

moderationRoutes.post('/moderation/comments/:id/restore', memberRateLimit('wall:moderation-comment', 60, MINUTE), async (c) => {
  const target = await loadModerated(c, 'comment', c.req.param('id'));
  await restoreWallComment(c.env.DB, changeInput(c, target, null));
  return c.json({ ok: true });
});

/** Dismisses every open report on an item, restoring it when the reports hid it. */
/** 驳回一条内容的所有未处理投诉；内容因投诉被自动隐藏时将其恢复。 */
moderationRoutes.post('/moderation/reports/dismiss', memberRateLimit('wall:moderation-dismiss', 60, MINUTE), async (c) => {
  requireModerator(c);
  const body = await readJson<Record<string, unknown>>(c);
  const input = readInput(() => readWallTarget(body));
  const target = await loadModerated(c, input.targetType, input.targetId);
  await dismissWallReports(c.env.DB, changeInput(c, target, null));
  return c.json({ ok: true });
});

/**
 * Active mutes, each with canLift decided on the same facts and by the same function as POST /mutes/:id/lift.
 * 有效的禁言，每条的 canLift 都基于与 POST /mutes/:id/lift 相同的信息、用相同的函数判断。
 */
moderationRoutes.get('/moderation/mutes', memberRateLimit('wall:moderation-mutes', 60, MINUTE), async (c) => {
  const role = requireModerator(c);
  const mutes = await listActiveWallMutes(c.env.DB, c.get('member').id, new Date().toISOString());
  const response: WallMutesResponse = { mutes: mutes.map((mute) => toWallMute(mute, role)) };
  return c.json(response);
});

/**
 * Mutes the author of an item without naming them. It always succeeds for an item the moderator may act on, whether
 * or not the author is muted already, and tells the author with a muted notice.
 * 禁言内容的作者，但不显示是谁。只要管理员可以处理这条内容就总会成功，无论作者是否已被禁言，并以 muted 消息告知作者。
 */
moderationRoutes.post('/moderation/mutes', memberRateLimit('wall:moderation-mute', 30, MINUTE), async (c) => {
  requireModerator(c);
  const body = await readJson<Record<string, unknown>>(c);
  const input = readInput(() => readWallMute(body));
  const target = await loadModerated(c, input.targetType, input.targetId);
  const now = new Date();
  const until = wallMuteUntil(input.days, now);
  await placeWallMute(c.env.DB, { ...changeInput(c, target, input.reason), reason: input.reason, until: until === 'forever' ? null : until });
  return c.json({ ok: true });
});

moderationRoutes.post('/moderation/mutes/:id/lift', memberRateLimit('wall:moderation-mute', 30, MINUTE), async (c) => {
  const role = requireModerator(c);
  const mute = await findWallMute(c.env.DB, c.get('member').id, c.req.param('id'));
  if (!mute) throw wallMuteNotFound();
  requireWallModeration(role, mute);
  if (!mute.lifted) await liftWallMute(c.env.DB, c.get('member').id, mute, new Date().toISOString());
  return c.json({ ok: true });
});

/**
 * Shows who wrote one item, to holders of wall.reveal only, with a written reason, at most WALL_DAILY_REVEALS a day.
 * The reveal_author log row is written in the same batch before the member is read, so no reveal goes unrecorded.
 * Works on hidden, pending and deleted items too; never on the officer's own. A signed comment already shows its
 * author, so it is refused with 400 wall_reveal_signed before anything is written: no log row, no use of the cap.
 * 向持有 wall.reveal 的成员显示某条内容的作者；必须写明理由，每天最多 WALL_DAILY_REVEALS 次。reveal_author 记录在同一批次中先于读取成员写入，
 * 因此每一次查看都有记录。对已隐藏、待审核和已删除的内容同样有效；但不能用于自己的内容。实名评论本就显示作者，
 * 因此在写入任何内容之前就以 400 wall_reveal_signed 拒绝：不留记录，也不占用每日次数。
 */
moderationRoutes.post('/moderation/reveal', memberRateLimit('wall:moderation-reveal', 10, MINUTE), async (c) => {
  if (!canRevealWall(roleOf(c))) throw wallForbidden();
  const body = await readJson<Record<string, unknown>>(c);
  const input = readInput(() => readWallReveal(body));
  const target = await findWallTarget(c.env.DB, input.targetType, input.targetId);
  if (!target) throw input.targetType === 'post' ? wallPostNotFound() : wallCommentNotFound();
  if (target.signed) throw wallRevealSigned();
  if (target.authorId === c.get('member').id) throw wallModerationOwn();
  const now = Date.now();
  const person = await revealWallAuthor(c.env.DB, {
    ...changeInput(c, target, input.reason),
    reason: input.reason,
    since: dayAgo(now),
  });
  if (!person) throw wallRevealLimit();
  const response: WallRevealResponse = { member: toWallPerson(person) };
  return c.json(response);
});

moderationRoutes.get('/moderation/actions', memberRateLimit('wall:moderation-actions', 60, MINUTE), async (c) => {
  if (!canReadWallLog(roleOf(c))) throw wallForbidden();
  const page = await listWallActions(c.env.DB, readCursor(c.req.query('cursor')));
  const response: WallActionsResponse = { actions: page.actions.map(toWallAction), nextCursor: cursorOut(page.nextCursor) };
  return c.json(response);
});

moderationRoutes.get('/moderation/settings', memberRateLimit('wall:moderation-settings', 60, MINUTE), async (c) => {
  const role = roleOf(c);
  if (!canModerateWall(role) && !canManageWall(role)) throw wallForbidden();
  const response: WallSettings = { reviewMode: await findWallReviewMode(c.env.DB) };
  return c.json(response);
});

moderationRoutes.post('/moderation/settings', memberRateLimit('wall:moderation-settings', 60, MINUTE), async (c) => {
  if (!canManageWall(roleOf(c))) throw wallForbidden();
  const body = await readJson<Record<string, unknown>>(c);
  const mode = readInput(() => readWallSettings(body));
  const response: WallSettings = { reviewMode: await setWallReviewMode(c.env.DB, c.get('member').id, mode, new Date().toISOString()) };
  return c.json(response);
});
