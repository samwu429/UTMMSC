import { Hono } from 'hono';
import {
  canModerateWall,
  WALL_DAILY_POSTS,
  WALL_HOT_DAYS,
  WALL_HOT_PAGES,
  type CreateWallPostResponse,
  type WallFeedResponse,
  type WallMineResponse,
  type WallPostResponse,
} from '@utmmsc/shared';
import { decodeWallHotCursor, encodeWallHotCursor } from '../../../domain/wall/cursor';
import { readCreateWallPost } from '../../../domain/wall/input';
import { wallPostPlacement } from '../../../domain/wall/moderation';
import { toWallComment, toWallPost } from '../../../domain/wall/shape';
import { viewedRole } from '../../../infrastructure/d1/members';
import {
  deleteWallPost,
  findVisibleWallPost,
  findWallPostByClientId,
  insertWallPost,
  listMyWallPosts,
  listWallHot,
  listWallLatest,
  listWallPostComments,
} from '../../../infrastructure/d1/wall-posts';
import type { AppEnv } from '../../context';
import { memberRateLimit } from '../../middleware/rate-limit';
import { readJson } from '../../validation';
import {
  DAY_MS,
  MINUTE,
  cursorOut,
  dayAgo,
  loadWallSession,
  readCursor,
  readInput,
  wallDailyLimit,
  wallForbidden,
  wallInvalidCursor,
  wallInvalidQuery,
  wallMuted,
  wallPostNotFound,
} from './common';

/** The two feeds, 我的表白, one confession with its comments, publishing and the author's delete. */
/** 两种信息流、我的表白、单条表白及其评论、发布和作者删除。 */
export const postRoutes = new Hono<AppEnv>();

postRoutes.get('/posts', memberRateLimit('wall:feed', 120, MINUTE), async (c) => {
  const sort = c.req.query('sort') ?? 'latest';
  if (sort !== 'latest' && sort !== 'hot') throw wallInvalidQuery();
  const db = c.env.DB;
  const member = c.get('member');
  if (sort === 'latest') {
    const cursor = readCursor(c.req.query('cursor'));
    const [session, page] = await Promise.all([loadWallSession(db, member), listWallLatest(db, member.id, cursor)]);
    const response: WallFeedResponse = {
      pinned: page.pinned.map((post) => toWallPost(post, session.reader)),
      posts: page.posts.map((post) => toWallPost(post, session.reader)),
      nextCursor: cursorOut(page.nextCursor),
      viewer: session.viewer,
    };
    return c.json(response);
  }
  const raw = c.req.query('cursor');
  const page = raw === undefined || raw === '' ? 0 : decodeWallHotCursor(raw);
  if (page === null || page >= WALL_HOT_PAGES) throw wallInvalidCursor();
  const now = Date.now();
  const [session, hot] = await Promise.all([
    loadWallSession(db, member),
    listWallHot(db, member.id, page, new Date(now).toISOString(), new Date(now - WALL_HOT_DAYS * DAY_MS).toISOString()),
  ]);
  const response: WallFeedResponse = {
    pinned: [],
    posts: hot.posts.map((post) => toWallPost(post, session.reader)),
    nextCursor: hot.more && page + 1 < WALL_HOT_PAGES ? encodeWallHotCursor(page + 1) : null,
    viewer: session.viewer,
  };
  return c.json(response);
});

/**
 * Publishes a confession. A retry with the same clientId returns the first post (200) before any other check, so a
 * lost response never turns into a refusal. A muted member gets 403, the daily cap (deleted posts count) 429; contact
 * details or 发布前审核 hold the post for a moderator.
 * 发布一条表白。相同 clientId 的重试在任何其他检查之前返回第一次的帖子（200），因此丢失的响应不会变成拒绝。被禁言的成员得到 403，
 * 每日上限（已删除的帖子也计入）得到 429；含有联系方式或开启发布前审核时帖子等待管理员审核。
 */
postRoutes.post('/posts', memberRateLimit('wall:create', 8, MINUTE), async (c) => {
  const body = await readJson<Record<string, unknown>>(c);
  const input = readInput(() => readCreateWallPost(body));
  const db = c.env.DB;
  const member = c.get('member');
  const [session, existing] = await Promise.all([loadWallSession(db, member), findWallPostByClientId(db, member.id, input.clientId)]);
  if (existing) {
    const replay: CreateWallPostResponse = { post: toWallPost(existing, session.reader) };
    return c.json(replay, 200);
  }
  if (session.reader.muted) throw wallMuted();
  if (session.writtenLastDay >= WALL_DAILY_POSTS) throw wallDailyLimit();
  const placement = wallPostPlacement({ hasContact: input.hasContact, reviewMode: session.viewer.reviewMode });
  const now = Date.now();
  const result = await insertWallPost(db, member.id, {
    input,
    status: placement.status,
    holdReason: placement.holdReason,
    now: new Date(now).toISOString(),
    since: dayAgo(now),
  });
  if (result.status === 'refused') {
    const again = await loadWallSession(db, member);
    throw again.reader.muted ? wallMuted() : wallDailyLimit();
  }
  const response: CreateWallPostResponse = { post: toWallPost(result.post, session.reader) };
  return c.json(response, result.status === 'created' ? 201 : 200);
});

postRoutes.get('/posts/mine', memberRateLimit('wall:mine', 60, MINUTE), async (c) => {
  const cursor = readCursor(c.req.query('cursor'));
  const db = c.env.DB;
  const member = c.get('member');
  const [session, page] = await Promise.all([loadWallSession(db, member), listMyWallPosts(db, member.id, cursor)]);
  const response: WallMineResponse = { posts: page.posts.map((post) => toWallPost(post, session.reader)), nextCursor: cursorOut(page.nextCursor) };
  return c.json(response);
});

/**
 * One confession with its comments. Pending, hidden, rejected, deleted and missing posts all answer the same 404
 * unless the reader wrote the post or moderates the wall.
 * 单条表白及其评论。待审核、已隐藏、未通过、已删除和不存在的帖子都返回同样的 404，除非读者是作者或表白墙管理员。
 */
postRoutes.get('/posts/:id', memberRateLimit('wall:post', 120, MINUTE), async (c) => {
  const db = c.env.DB;
  const member = c.get('member');
  const moderator = canModerateWall(viewedRole(member));
  const postId = c.req.param('id');
  const [session, post] = await Promise.all([loadWallSession(db, member), findVisibleWallPost(db, member.id, postId, moderator)]);
  if (!post) throw wallPostNotFound();
  const comments = await listWallPostComments(db, member.id, post.id, moderator);
  const response: WallPostResponse = {
    post: toWallPost(post, session.reader),
    comments: comments.map((comment) => toWallComment(comment, session.reader)),
    viewer: session.viewer,
  };
  return c.json(response);
});

/** The author's delete. Anyone else gets 403, or the same 404 when they may not open the post at all. */
/** 作者删除。其他人得到 403；无权打开该帖子时得到同样的 404。 */
postRoutes.delete('/posts/:id', memberRateLimit('wall:delete', 30, MINUTE), async (c) => {
  const db = c.env.DB;
  const member = c.get('member');
  const post = await findVisibleWallPost(db, member.id, c.req.param('id'), canModerateWall(viewedRole(member)));
  if (!post) throw wallPostNotFound();
  if (post.authorId !== member.id) throw wallForbidden();
  await deleteWallPost(db, member.id, post.id, new Date().toISOString());
  return c.json({ ok: true });
});
