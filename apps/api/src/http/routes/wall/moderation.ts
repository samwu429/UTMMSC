import { Hono, type Context } from 'hono';
import {
  canManageWall,
  canModerateWall,
  canReadWallLog,
  canRevealWall,
  WALL_QUEUE_TABS,
  wallExcerpt,
  wallMuteUntil,
  wallPostText,
  type Role,
  type WallActionKind,
  type WallActionsResponse,
  type WallHoldReason,
  type WallMutesResponse,
  type WallQueueItem,
  type WallQueueResponse,
  type WallQueueTab,
  type WallRevealResponse,
  type WallSettings,
  type WallTargetType,
} from '@utmmsc/shared';
import { decodeWallReportsCursor, encodeWallReportsCursor } from '../../../domain/wall/cursor';
import { readWallModeration, readWallMove, readWallMute, readWallReveal, readWallSettings, readWallTarget } from '../../../domain/wall/input';
import { wallImagesReviewed } from '../../../domain/wall/lifecycle';
import { planWallMove, wallMovedHolds } from '../../../domain/wall/moderation';
import { toWallAction, toWallMute, toWallPerson, toWallQueueItem, wallActionDecision, type WallReader } from '../../../domain/wall/shape';
import { viewedRole } from '../../../infrastructure/d1/members';
import {
  approveWallPost,
  dismissWallReports,
  findWallMoveAuthorFacts,
  findWallMute,
  findWallReviewMode,
  findWallTarget,
  hideWallComment,
  hideWallPost,
  liftWallMute,
  listActiveWallMutes,
  listWallActions,
  listWallQueue,
  moveWallPost,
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
  type WallQueueCursor,
  type WallTargetFacts,
} from '../../../infrastructure/d1/wall-moderation';
import { findVisibleWallPost } from '../../../infrastructure/d1/wall-posts';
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
  wallInvalidCursor,
  wallInvalidQuery,
  wallModerationOutranked,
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
 * decisions on posts and comments, moving a post to another category, dismissing reports, mutes, the reveal, 操作记录
 * and 发布前审核. No response names the author of anonymous content except the logged reveal.
 * 表白墙管理人员的管理接口，每个接口按当前查看身份检查各自的权限：审核队列、对帖子和评论的处理、把帖子移到其他分类、驳回投诉、禁言、查看作者、
 * 操作记录和发布前审核。除了留有记录的查看作者之外，任何响应都不会显示匿名内容的作者。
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
 * ?cursor of a queue tab: the reports tab, which lists urgent items first, has its own cursor; the others are plain
 * wall cursors. Missing means page 1, and a value that is present but unreadable is a 400.
 * 队列标签的 ?cursor：「投诉」标签先列出紧急内容，有自己的游标；其他标签使用普通的表白墙游标。缺失表示第一页；有值却无法读取时返回 400。
 */
function readQueueCursor(tab: WallQueueTab, raw: string | undefined): WallQueueCursor | null {
  if (tab !== 'reports') return readCursor(raw);
  if (raw === undefined || raw === '') return null;
  const cursor = decodeWallReportsCursor(raw);
  if (!cursor) throw wallInvalidCursor();
  return cursor;
}

function queueCursorOut(tab: WallQueueTab, cursor: WallQueueCursor | null): string | null {
  if (!cursor) return null;
  return tab === 'reports' ? encodeWallReportsCursor({ at: cursor.at, id: cursor.id, urgent: cursor.urgent ?? false }) : cursorOut(cursor);
}

/**
 * One page of a queue tab. Every moderator gets the same items in the same order, by the same WHERE as the admin
 * summary's counts: their own items and signed items whose author outranks them included, so comparing two
 * moderators' screens never shows who wrote an anonymous item. Each item says in `access` what this moderator may do
 * with it (none on their own, clearing where the tier rule stands in the way, else all), and the routes refuse the
 * rest. Only signed posts whose author is no longer active are left out. The reports tab lists items with an urgent
 * report first. The response carries the moderator's wall media token for the posts' images, and the images of the
 * moderator's own posts that are not published also carry WallMedia.token, as every route that answers with posts does.
 * 审核队列某个标签的一页。每位管理员按与管理概览计数相同的 WHERE 得到相同的内容和顺序：包括自己的内容和作者职位不低于自己的实名内容，
 * 因此比较两位管理员的屏幕永远看不出匿名内容是谁写的。每一项都用 `access` 说明这位管理员可以做什么（自己的内容为 none，受档位规则限制时为
 * clearing，其余为 all），其他操作由接口拒绝。只有作者账号已停用的实名帖被排除。「投诉」标签先列出有紧急投诉的内容。响应附带管理员的表白墙
 * 媒体令牌，用于显示帖子的图片；与所有返回帖子的接口一样，管理员自己尚未发布的帖子的图片还带有 WallMedia.token。
 */
moderationRoutes.get('/moderation/queue', memberRateLimit('wall:moderation-queue', 120, MINUTE), async (c) => {
  requireModerator(c);
  const tab = readTab(c.req.query('tab'));
  const cursor = readQueueCursor(tab, c.req.query('cursor'));
  const db = c.env.DB;
  const member = c.get('member');
  const now = new Date();
  const [session, page] = await Promise.all([loadWallSession(db, member, c.env.SESSION_SECRET), listWallQueue(db, member.id, tab, cursor, now.toISOString())]);
  const reader: WallReader = session.reader;
  const shaped = page.items.map((item) => toWallQueueItem(item, reader, now));
  // The queue's mediaToken is the moderator kind, which opens every post that is not deleted, so no post here gets an
  // own token: an own token on a moderator's own item would tell anyone who sees its link that they wrote it.
  // 队列的 mediaToken 是管理员令牌，可以打开所有未删除帖子的图片，因此这里的帖子都不带本人令牌：管理员自己内容上的本人令牌会让看到链接的人知道是他写的。
  const items: WallQueueItem[] = shaped;
  const response: WallQueueResponse = { items, nextCursor: queueCursorOut(tab, page.nextCursor), mediaToken: session.viewer.mediaToken };
  return c.json(response);
});

/**
 * Loads an item for moderation action `action` and applies wallActionDecision: 404 when it does not exist, its author
 * deleted it, or it is on a signed post whose author is no longer active (shown nowhere); 403 wall_forbidden without
 * wall.moderate; 403 wall_moderation_own for the moderator's own item, whatever the action; 403
 * wall_moderation_outranked for a signed post or comment whose author is not in a lower tier, except for the clearing
 * actions (approve_post, restore_post, restore_comment, dismiss_reports), which any other moderator may take.
 * 载入要执行操作 `action` 的内容并应用 wallActionDecision：不存在、已被作者删除，或位于作者账号已停用的实名帖上（在任何地方都不显示）时返回 404；
 * 没有 wall.moderate 时返回 403 wall_forbidden；无论什么操作，管理员自己的内容都返回 403 wall_moderation_own；实名帖子或实名评论的作者档位
 * 不低于操作者时返回 403 wall_moderation_outranked，但放行或恢复类操作（approve_post、restore_post、restore_comment、dismiss_reports）除外，
 * 其他任何管理员都可以执行。
 */
async function loadModerated(c: Context<AppEnv>, targetType: WallTargetType, targetId: string, action: WallActionKind): Promise<WallTargetFacts> {
  const role = requireModerator(c);
  const target = await findWallTarget(c.env.DB, targetType, targetId);
  if (!target || target.deleted || !target.postShown) throw targetType === 'post' ? wallPostNotFound() : wallCommentNotFound();
  const decision = wallActionDecision(role, { own: target.authorId === c.get('member').id, signedAuthorRole: target.signedAuthorRole }, action, target.autoHidden);
  if (decision === 'no_permission') throw wallForbidden();
  if (decision === 'own') throw wallModerationOwn();
  if (decision === 'outranked') throw wallModerationOutranked();
  return target;
}

function changeInput(c: Context<AppEnv>, target: WallTargetFacts, reason: string | null): WallChangeInput {
  return { actorId: c.get('member').id, target, excerpt: wallExcerpt(target.body), reason, now: new Date().toISOString() };
}

type ChangeRunner = (db: D1Database, input: WallChangeInput) => Promise<WallChange>;

/** Runs decision `action` on a post with the optional reason of the body, after loadModerated. */
/** 在 loadModerated 之后，以请求体中的可选理由对帖子执行处理 `action`。 */
async function changePost(
  c: Context<AppEnv>,
  action: WallActionKind,
  run: ChangeRunner,
  withReason: boolean,
): Promise<{ target: WallTargetFacts; change: WallChange; reason: string | null }> {
  const target = await loadModerated(c, 'post', c.req.param('id') ?? '', action);
  const body = withReason ? await readOptionalBody(c) : {};
  const reason = withReason ? readInput(() => readWallModeration(body)) : null;
  const change = await run(c.env.DB, changeInput(c, target, reason));
  return { target, change, reason };
}

moderationRoutes.post('/moderation/posts/:id/approve', memberRateLimit('wall:moderation-post', 60, MINUTE), async (c) => {
  const { target, change } = await changePost(c, 'approve_post', approveWallPost, false);
  if (change.done) sendWallPush(c, { type: 'decision', postId: target.postId, memberId: target.authorId, decision: 'approved', reason: null });
  else if (change.postStatus !== 'published') throw wallAlreadyHandled();
  return c.json({ ok: true });
});

moderationRoutes.post('/moderation/posts/:id/reject', memberRateLimit('wall:moderation-post', 60, MINUTE), async (c) => {
  const { target, change, reason } = await changePost(c, 'reject_post', rejectWallPost, true);
  if (change.done) sendWallPush(c, { type: 'decision', postId: target.postId, memberId: target.authorId, decision: 'rejected', reason });
  else if (change.postStatus !== 'rejected') throw wallAlreadyHandled();
  return c.json({ ok: true });
});

moderationRoutes.post('/moderation/posts/:id/hide', memberRateLimit('wall:moderation-post', 60, MINUTE), async (c) => {
  const { change } = await changePost(c, 'hide_post', hideWallPost, true);
  if (!change.done && change.postStatus !== 'hidden') throw wallNotPublished();
  return c.json({ ok: true });
});

moderationRoutes.post('/moderation/posts/:id/restore', memberRateLimit('wall:moderation-post', 60, MINUTE), async (c) => {
  const { change } = await changePost(c, 'restore_post', restoreWallPost, false);
  if (!change.done && change.postStatus !== 'published') throw wallNotPublished();
  return c.json({ ok: true });
});

moderationRoutes.post('/moderation/posts/:id/pin', memberRateLimit('wall:moderation-post', 60, MINUTE), async (c) => {
  const { change } = await changePost(c, 'pin_post', pinWallPost, false);
  if (!change.done && !change.pinned) throw change.postStatus === 'published' ? wallPinLimit() : wallNotPublished();
  return c.json({ ok: true });
});

moderationRoutes.post('/moderation/posts/:id/unpin', memberRateLimit('wall:moderation-post', 60, MINUTE), async (c) => {
  await changePost(c, 'unpin_post', unpinWallPost, false);
  return c.json({ ok: true });
});

/**
 * Files a post under another category and kind (WallMoveBody), logged as move_post with the optional reason and where
 * it moved from and to. Checked in this order: the moderation decision (the tier rule for a signed post), the category
 * and kind, then planWallMove (an anonymous post cannot go to a signed_only category: 400 wall_move_identity; more
 * images than the category takes: 400 wall_move_media). A pending post gets its holds recounted for the new place
 * (wallMovedHolds), with the facts of a signed post's author as at the post's creation. Moving to where the post
 * already is changes nothing. A move that lost a race with another change of the post answers 409 wall_already_handled.
 * 把帖子移到另一个分类和小类（WallMoveBody），并连同可选的理由以及从哪里移到哪里记录为 move_post。按以下顺序检查：处理权限（实名帖适用档位规则）、
 * 分类和小类，然后是 planWallMove（匿名帖不能移到只能实名的分类：400 wall_move_identity；图片数超过新分类的上限：400 wall_move_media）。
 * 待审核帖子按新位置重新计算审核原因（wallMovedHolds），实名帖的作者情况以发帖时为准。移到帖子当前所在的位置不做任何修改。
 * 与帖子的其他修改同时发生而落后的移动返回 409 wall_already_handled。
 */
moderationRoutes.post('/moderation/posts/:id/move', memberRateLimit('wall:moderation-post', 60, MINUTE), async (c) => {
  requireModerator(c);
  const body = await readJson<Record<string, unknown>>(c);
  const target = await loadModerated(c, 'post', c.req.param('id'), 'move_post');
  const input = readInput(() => readWallMove(body));
  const db = c.env.DB;
  const member = c.get('member');
  const post = await findVisibleWallPost(db, member.id, target.targetId, true);
  if (!post) throw wallPostNotFound();
  if (post.category === input.category && post.kind === input.kind) return c.json({ ok: true });
  const plan = readInput(() =>
    planWallMove({ anonymous: post.anonymous, mediaCount: target.mediaCount, details: post.details, feedAt: post.feedAt, expiresAt: post.expiresAt }, input),
  );
  let holds: WallHoldReason[] | null = null;
  if (post.status === 'pending') {
    // Only a signed post reads its author: an anonymous post's holds never depend on who wrote it.
    // 只有实名帖才读取作者：匿名帖的审核原因从不取决于作者是谁。
    const facts = post.anonymous ? null : await findWallMoveAuthorFacts(db, post.id);
    holds = wallMovedHolds({
      from: { category: post.category, kind: post.kind },
      to: { category: input.category, kind: input.kind },
      anonymous: post.anonymous,
      text: wallPostText({ to: post.to, title: post.title, body: post.body, details: plan.details }),
      imageCount: target.mediaCount,
      holds: post.holds,
      author: facts && {
        imagesReviewed: wallImagesReviewed({ hasPublishedImagePost: facts.hadPublishedImagePost, memberCreatedAt: facts.memberCreatedAt, now: new Date(facts.postCreatedAt) }),
        canModerate: canModerateWall(viewedRole({ role: facts.role, acting_role: facts.actingRole })),
      },
    });
  }
  const change = await moveWallPost(db, {
    ...changeInput(c, target, input.reason),
    from: { category: post.category, kind: post.kind, feedAt: post.feedAt },
    to: { category: input.category, kind: input.kind },
    plan,
    holds,
  });
  if (!change.done) throw wallAlreadyHandled();
  return c.json({ ok: true });
});

moderationRoutes.post('/moderation/comments/:id/hide', memberRateLimit('wall:moderation-comment', 60, MINUTE), async (c) => {
  const target = await loadModerated(c, 'comment', c.req.param('id'), 'hide_comment');
  const body = await readOptionalBody(c);
  await hideWallComment(c.env.DB, changeInput(c, target, readInput(() => readWallModeration(body))));
  return c.json({ ok: true });
});

moderationRoutes.post('/moderation/comments/:id/restore', memberRateLimit('wall:moderation-comment', 60, MINUTE), async (c) => {
  const target = await loadModerated(c, 'comment', c.req.param('id'), 'restore_comment');
  await restoreWallComment(c.env.DB, changeInput(c, target, null));
  return c.json({ ok: true });
});

/**
 * Dismisses every open report on an item, restoring it when the reports hid it. A clearing action, so a moderator the
 * author outranks may take it too.
 * 驳回一条内容的所有未处理投诉；内容因投诉被自动隐藏时将其恢复。这是放行或恢复类操作，因此职位不高于作者的管理员也可以执行。
 */
moderationRoutes.post('/moderation/reports/dismiss', memberRateLimit('wall:moderation-dismiss', 60, MINUTE), async (c) => {
  requireModerator(c);
  const body = await readJson<Record<string, unknown>>(c);
  const input = readInput(() => readWallTarget(body));
  const target = await loadModerated(c, input.targetType, input.targetId, 'dismiss_reports');
  await dismissWallReports(c.env.DB, changeInput(c, target, null));
  return c.json({ ok: true });
});

/**
 * Active mutes, the same list for every moderator (mutes on the viewer included), each with canLift decided on the
 * same facts and by the same function as POST /mutes/:id/lift: false on a mute placed on the viewer.
 * 有效的禁言，每位管理员得到的列表都相同（包括施加在查看者身上的禁言），每条的 canLift 都基于与 POST /mutes/:id/lift 相同的信息、
 * 用相同的函数判断：施加在查看者身上的禁言为 false。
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
  const target = await loadModerated(c, input.targetType, input.targetId, 'mute');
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
 * Works on hidden, pending and deleted items too; never on the officer's own. A signed post or comment already shows
 * its author, so it is refused with 400 wall_reveal_signed before anything is written: no log row, no use of the cap.
 * 向持有 wall.reveal 的成员显示某条内容的作者；必须写明理由，每天最多 WALL_DAILY_REVEALS 次。reveal_author 记录在同一批次中先于读取成员写入，
 * 因此每一次查看都有记录。对已隐藏、待审核和已删除的内容同样有效；但不能用于自己的内容。实名帖子和实名评论本就显示作者，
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
