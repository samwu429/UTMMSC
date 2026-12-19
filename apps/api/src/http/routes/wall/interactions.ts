import { Hono } from 'hono';
import {
  canModerateWall,
  WALL_CATEGORY_SPECS,
  WALL_COMMENTS_PER_HOUR,
  WALL_DAILY_REPORTS,
  type CreateWallCommentResponse,
  type WallLikeResponse,
} from '@utmmsc/shared';
import { readCreateWallComment, readWallLike, readWallReport } from '../../../domain/wall/input';
import { planWallCommentNotices } from '../../../domain/wall/notices';
import { toWallComment } from '../../../domain/wall/shape';
import { viewedRole } from '../../../infrastructure/d1/members';
import {
  countWallCommentsSince,
  countWallReportsSince,
  deleteWallComment,
  findReplyTargetAuthor,
  findWallComment,
  findWallCommentByClientId,
  hasOpenWallReport,
  insertWallComment,
  insertWallReport,
  setWallLike,
} from '../../../infrastructure/d1/wall-interactions';
import { findWallTarget } from '../../../infrastructure/d1/wall-moderation';
import { findVisibleWallPost } from '../../../infrastructure/d1/wall-posts';
import type { AppEnv } from '../../context';
import { memberRateLimit } from '../../middleware/rate-limit';
import { readJson } from '../../validation';
import {
  MINUTE,
  dayAgo,
  loadWallSession,
  readInput,
  sendWallPush,
  wallClientIdConflict,
  wallCommentNotFound,
  wallCommentRate,
  wallForbidden,
  wallMuted,
  wallNotLikeable,
  wallNotPublished,
  wallPostNotFound,
  wallReplyInvalid,
  wallReportLimit,
  wallReportOwn,
} from './common';

/** 心动, comments, deleting a comment and reports. */
/** 心动、评论、删除评论和投诉。 */
export const interactionRoutes = new Hono<AppEnv>();

/**
 * Sets the reader's 心动. Only on a published post, and not while muted. A listing has no 心动: adding one is refused
 * with 400 wall_not_likeable (taking one back is allowed, for a post moved there with likes).
 * 设置读者的心动。只能对已上墙的帖子操作，被禁言时不能操作。信息类帖子没有心动：新增心动会以 400 wall_not_likeable 拒绝
 * （取消心动仍然允许，以便处理带着心动被移过去的帖子）。
 */
interactionRoutes.post('/posts/:id/like', memberRateLimit('wall:like', 60, MINUTE), async (c) => {
  const body = await readJson<Record<string, unknown>>(c);
  const liked = readInput(() => readWallLike(body));
  const db = c.env.DB;
  const member = c.get('member');
  const session = await loadWallSession(db, member, c.env.SESSION_SECRET);
  const post = await findVisibleWallPost(db, member.id, c.req.param('id'), session.viewer.canModerate);
  if (!post) throw wallPostNotFound();
  if (liked && WALL_CATEGORY_SPECS[post.category].listing) throw wallNotLikeable();
  if (post.status !== 'published') throw wallNotPublished();
  if (session.reader.muted) throw wallMuted();
  const response: WallLikeResponse = await setWallLike(db, member.id, post.id, liked, new Date().toISOString());
  return c.json(response);
});

/**
 * Comments on a post. A retry with the same clientId returns the stored comment (200). The post's author comments as
 * 楼主 whatever they chose: on an anonymous post anonymously with alias 0, on a signed post signed (the voice then
 * carries `op`). Anyone else picks anonymous or signed. Contact details are refused (400), at most
 * WALL_COMMENTS_PER_HOUR comments in a rolling hour (429 wall_comment_rate), and a reply must answer a comment still
 * shown on the same post.
 * 评论一条帖子。相同 clientId 的重试返回已保存的评论（200）。帖子作者无论选择什么都以楼主身份评论：在匿名帖下匿名、称呼为 0，
 * 在实名帖下实名（此时称呼带有 `op`）。其他人可选匿名或实名。含有联系方式时拒绝（400）；任意一小时内最多 WALL_COMMENTS_PER_HOUR 条评论
 * （429 wall_comment_rate）；回复必须针对同一帖子中仍在显示的评论。
 */
interactionRoutes.post('/posts/:id/comments', memberRateLimit('wall:comment', 20, MINUTE), async (c) => {
  const body = await readJson<Record<string, unknown>>(c);
  const input = readInput(() => readCreateWallComment(body));
  const db = c.env.DB;
  const member = c.get('member');
  const session = await loadWallSession(db, member, c.env.SESSION_SECRET);
  const post = await findVisibleWallPost(db, member.id, c.req.param('id'), session.viewer.canModerate);
  if (!post) throw wallPostNotFound();
  const existing = await findWallCommentByClientId(db, member.id, input.clientId);
  if (existing) {
    if (existing.postId !== post.id) throw wallClientIdConflict();
    const replay: CreateWallCommentResponse = { comment: toWallComment(existing, session.reader), commentCount: post.commentCount };
    return c.json(replay, 200);
  }
  if (post.status !== 'published') throw wallNotPublished();
  if (session.reader.muted) throw wallMuted();
  const nowMs = Date.now();
  const hourAgo = new Date(nowMs - 60 * MINUTE).toISOString();
  if ((await countWallCommentsSince(db, member.id, hourAgo)) >= WALL_COMMENTS_PER_HOUR) throw wallCommentRate();
  let replyToAuthorId: string | null = null;
  if (input.replyToCommentId) {
    replyToAuthorId = await findReplyTargetAuthor(db, post.id, input.replyToCommentId);
    if (!replyToAuthorId) throw wallReplyInvalid();
  }
  const anonymous = post.authorId === member.id ? post.anonymous : input.anonymous;
  const notices = planWallCommentNotices({ actorId: member.id, postAuthorId: post.authorId, replyToAuthorId });
  const result = await insertWallComment(db, member.id, {
    postId: post.id,
    clientId: input.clientId,
    body: input.body,
    anonymous,
    replyToCommentId: input.replyToCommentId,
    notices,
    now: new Date(nowMs).toISOString(),
    hourAgo,
  });
  if (result.status === 'refused') {
    const [again, now] = await Promise.all([loadWallSession(db, member, c.env.SESSION_SECRET), findVisibleWallPost(db, member.id, post.id, session.viewer.canModerate)]);
    if (!now || now.status !== 'published') throw wallNotPublished();
    if (again.reader.muted) throw wallMuted();
    if ((await countWallCommentsSince(db, member.id, hourAgo)) >= WALL_COMMENTS_PER_HOUR) throw wallCommentRate();
    throw wallReplyInvalid();
  }
  if (result.comment.postId !== post.id) throw wallClientIdConflict();
  if (result.status === 'created') {
    sendWallPush(c, {
      type: 'comment',
      postId: post.id,
      commentId: result.comment.id,
      signedName: anonymous ? null : member.display_name,
      text: result.comment.body,
      notices,
    });
  }
  const response: CreateWallCommentResponse = { comment: toWallComment(result.comment, session.reader), commentCount: result.commentCount };
  return c.json(response, result.status === 'created' ? 201 : 200);
});

/** Deletes a comment: its own author or the post's author. Anyone else who can see it gets 403. */
/** 删除评论：评论作者或帖子作者。其他能看到这条评论的人得到 403。 */
interactionRoutes.delete('/comments/:id', memberRateLimit('wall:delete-comment', 30, MINUTE), async (c) => {
  const db = c.env.DB;
  const member = c.get('member');
  const moderator = canModerateWall(viewedRole(member));
  const comment = await findWallComment(db, member.id, c.req.param('id'), moderator);
  if (!comment) throw wallCommentNotFound();
  const post = await findVisibleWallPost(db, member.id, comment.postId, moderator);
  if (!post) throw wallCommentNotFound();
  if (comment.authorId !== member.id && comment.postAuthorId !== member.id) throw wallForbidden();
  const count = await deleteWallComment(db, comment.id, post.id, new Date().toISOString());
  return c.json({ ok: true, commentCount: count ?? post.commentCount });
});

/**
 * Reports a post or comment the reader can see. Not their own (400); a repeat of an open report is accepted again; the
 * daily cap is 429. The report may hide the item until a moderator looks at it (shouldAutoHide: an urgent reason at
 * once, else the third eligible member's report), which the answer never says. An item deleted or taken down between
 * these checks and the write gets the same 404 as one the reader never could see.
 * 投诉读者能看到的帖子或评论。不能投诉自己的内容（400）；重复的未处理投诉照样接受；超过每日上限返回 429。
 * 投诉可能让内容隐藏，直到管理员处理（shouldAutoHide：紧急原因立即隐藏，否则在第三位计入的成员投诉时隐藏），响应中从不说明这一点。
 * 在这些检查与写入之间被删除或撤下的内容，得到与读者从未能看到的内容相同的 404。
 */
interactionRoutes.post('/reports', memberRateLimit('wall:report', 10, MINUTE), async (c) => {
  const body = await readJson<Record<string, unknown>>(c);
  const input = readInput(() => readWallReport(body));
  const db = c.env.DB;
  const member = c.get('member');
  const notFound = input.targetType === 'post' ? wallPostNotFound : wallCommentNotFound;
  const target = await findWallTarget(db, input.targetType, input.targetId);
  if (!target || target.deleted) throw notFound();
  if (target.authorId === member.id) throw wallReportOwn();
  if (target.postStatus !== 'published' || target.hidden || !target.postShown) throw notFound();
  if (input.targetType === 'comment' && !(await findWallComment(db, member.id, target.targetId, false))) throw notFound();
  if (await hasOpenWallReport(db, member.id, target.targetType, target.targetId)) return c.json({ ok: true });
  const now = Date.now();
  const since = dayAgo(now);
  if ((await countWallReportsSince(db, member.id, since)) >= WALL_DAILY_REPORTS) throw wallReportLimit();
  const result = await insertWallReport(db, member.id, target, { reason: input.reason, note: input.note }, new Date(now).toISOString(), since);
  if (result.status === 'refused') throw notFound();
  if (result.status === 'limited') throw wallReportLimit();
  return c.json({ ok: true });
});
