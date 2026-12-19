import { Hono } from 'hono';
import {
  canModerateWall,
  isWallCategory,
  WALL_CATEGORY_SPECS,
  WALL_DAILY_POSTS,
  WALL_HOT_DAYS,
  WALL_HOT_PAGES,
  wallExpiresAt,
  wallPostHolds,
  wallPostText,
  wallResolvedLabel,
  wallStateOf,
  type CreateWallPostResponse,
  type WallCategory,
  type WallFeedResponse,
  type WallMineResponse,
  type WallPostResponse,
  type WallPostUpdatedResponse,
  type WallSearchResponse,
} from '@utmmsc/shared';
import { decodeWallHotCursor, encodeWallHotCursor } from '../../../domain/wall/cursor';
import { readCreateWallPost, readWallClientId, readWallResolve, readWallSearchQuery } from '../../../domain/wall/input';
import {
  wallBumpAvailableAt,
  wallBumpDue,
  wallBumpDueBy,
  wallBumpExpiresAt,
  wallDuplicateKey,
  wallDuplicateSince,
  wallListingCap,
  wallPostPlacement,
} from '../../../domain/wall/lifecycle';
import { toWallComment, type WallPostRecord } from '../../../domain/wall/shape';
import { viewedRole } from '../../../infrastructure/d1/members';
import { ownsUnusedWallUploads } from '../../../infrastructure/d1/wall-media';
import {
  bumpWallPost,
  countOpenWallListings,
  deleteWallPost,
  findVisibleWallPost,
  findWallPostByClientId,
  insertWallPost,
  listMyWallPosts,
  listRecentWallPostTexts,
  listWallHot,
  listWallLatest,
  listWallPostComments,
  searchWallPosts,
  setWallPostResolved,
} from '../../../infrastructure/d1/wall-posts';
import type { AppEnv } from '../../context';
import { memberRateLimit } from '../../middleware/rate-limit';
import { readJson } from '../../validation';
import {
  DAY_MS,
  MINUTE,
  cursorOut,
  dayAgo,
  deleteWallObjectsLater,
  loadWallSession,
  readCursor,
  readInput,
  wallBumpEarly,
  wallDailyLimit,
  wallDuplicate,
  wallForbidden,
  wallInvalidCursor,
  wallInvalidQuery,
  wallListingLimit,
  wallMediaInvalid,
  wallMuted,
  wallNotBumpable,
  wallNotResolvable,
  wallPostNotFound,
  wallPostOut,
  wallPostsOut,
} from './common';

/** The two feeds, search, 我的帖子, one post with its comments, publishing, and the author's resolve, 擦亮 and delete. */
/** 两种信息流、搜索、我的帖子、单条帖子及其评论、发布，以及作者的标记解决、擦亮和删除。 */
export const postRoutes = new Hono<AppEnv>();

/**
 * Whether making `post` open again (a reopen, or a 擦亮 of an expired post) would pass its category's listing cap:
 * the member already has the cap's number of other open posts there. A post that would not be open afterwards, or a
 * category without a cap, never does.
 * 让 `post` 重新进行中（重新开放，或擦亮已过期的帖子）是否会越过其分类的上限：成员在该分类中已有达到上限数量的其他进行中帖子。
 * 之后不会进行中的帖子，或没有上限的分类，永远不会越过。
 */
async function reopenPassesCap(db: D1Database, memberId: string, post: WallPostRecord, expiresAt: string | null, now: Date): Promise<boolean> {
  const cap = wallListingCap(post.category);
  if (cap === null || wallStateOf({ resolvedAt: null, expiresAt }, now) !== 'open') return false;
  return (await countOpenWallListings(db, memberId, post.category, now.toISOString(), post.id)) >= cap;
}

/** ?category: absent or empty is every category; anything else must be a category. */
/** ?category：缺失或为空表示全部分类；否则必须是一个分类。 */
function readCategoryQuery(raw: string | undefined): WallCategory | null {
  if (raw === undefined || raw === '') return null;
  if (!isWallCategory(raw)) throw wallInvalidQuery();
  return raw;
}

/**
 * GET /wall/posts?sort=latest|hot&category=&open=1&cursor=. 最新 walks the feed time (a 擦亮 moves a post up), with the
 * pinned posts of the same filter on its first page; open=1 leaves out resolved and expired posts. 热门 covers open
 * posts outside the listing categories and refuses a listing category.
 * GET /wall/posts?sort=latest|hot&category=&open=1&cursor=。「最新」按排序时间遍历（擦亮会让帖子上移），第一页附带同一过滤范围内的置顶帖子；
 * open=1 不包括已解决和已过期的帖子。「热门」只覆盖信息类以外分类中进行中的帖子，请求信息类分类会被拒绝。
 */
postRoutes.get('/posts', memberRateLimit('wall:feed', 120, MINUTE), async (c) => {
  const sort = c.req.query('sort') ?? 'latest';
  if (sort !== 'latest' && sort !== 'hot') throw wallInvalidQuery();
  const category = readCategoryQuery(c.req.query('category'));
  const openRaw = c.req.query('open');
  if (openRaw !== undefined && openRaw !== '' && openRaw !== '0' && openRaw !== '1') throw wallInvalidQuery();
  const open = openRaw === '1';
  const db = c.env.DB;
  const member = c.get('member');
  const now = new Date();
  if (sort === 'latest') {
    const cursor = readCursor(c.req.query('cursor'));
    const [session, page] = await Promise.all([
      loadWallSession(db, member, c.env.SESSION_SECRET),
      listWallLatest(db, member.id, { category, open, now: now.toISOString() }, cursor),
    ]);
    const [pinned, posts] = await Promise.all([
      wallPostsOut(page.pinned, session.reader, c.env.SESSION_SECRET, now),
      wallPostsOut(page.posts, session.reader, c.env.SESSION_SECRET, now),
    ]);
    const response: WallFeedResponse = { pinned, posts, nextCursor: cursorOut(page.nextCursor), viewer: session.viewer };
    return c.json(response);
  }
  if (category && WALL_CATEGORY_SPECS[category].listing) throw wallInvalidQuery();
  const raw = c.req.query('cursor');
  const page = raw === undefined || raw === '' ? 0 : decodeWallHotCursor(raw);
  if (page === null || page >= WALL_HOT_PAGES) throw wallInvalidCursor();
  const [session, hot] = await Promise.all([
    loadWallSession(db, member, c.env.SESSION_SECRET),
    listWallHot(db, member.id, category, page, now.toISOString(), new Date(now.getTime() - WALL_HOT_DAYS * DAY_MS).toISOString()),
  ]);
  const response: WallFeedResponse = {
    pinned: [],
    posts: await wallPostsOut(hot.posts, session.reader, c.env.SESSION_SECRET, now),
    nextCursor: hot.more && page + 1 < WALL_HOT_PAGES ? encodeWallHotCursor(page + 1) : null,
    viewer: session.viewer,
  };
  return c.json(response);
});

/**
 * GET /wall/search?q=&category=&cursor=: published posts every member may see whose text contains q, newest feed time
 * first, resolved and expired ones included. q is one line of WALL_SEARCH_MIN..WALL_SEARCH_MAX code points.
 * GET /wall/search?q=&category=&cursor=：文字中包含 q、所有成员都能看到的已发布帖子，按排序时间从新到旧，包括已解决和已过期的。
 * q 为单行，WALL_SEARCH_MIN..WALL_SEARCH_MAX 个码点。
 */
postRoutes.get('/search', memberRateLimit('wall:search', 30, MINUTE), async (c) => {
  const q = readInput(() => readWallSearchQuery(c.req.query('q')));
  const category = readCategoryQuery(c.req.query('category'));
  const cursor = readCursor(c.req.query('cursor'));
  const db = c.env.DB;
  const member = c.get('member');
  const now = new Date();
  const [session, page] = await Promise.all([loadWallSession(db, member, c.env.SESSION_SECRET), searchWallPosts(db, member.id, { q, category }, cursor)]);
  const response: WallSearchResponse = {
    posts: await wallPostsOut(page.posts, session.reader, c.env.SESSION_SECRET, now),
    nextCursor: cursorOut(page.nextCursor),
    viewer: session.viewer,
  };
  return c.json(response);
});

/**
 * Publishes a post. In this order: a retry with the same clientId returns the first post (200) before any other
 * check, the rest of the body included, so a lost response never turns into a refusal (not even after midnight, when
 * the date checks move on); then the body is read; a muted member gets 403; the daily cap (deleted posts count) 429;
 * too many open posts in a listing category 429 wall_listing_limit; the same text and fields as one of the member's
 * own open posts from the last WALL_DUPLICATE_DAYS days (rejected ones left out) 409 wall_duplicate; an image that is
 * not the member's unused upload 400 wall_media_invalid. Then wallPostHolds decides whether the post waits for a
 * moderator; a post that publishes at once starts its expiry now. The insert checks the mute, the daily cap and the
 * listing cap again, so two posts sent at once cannot both pass them.
 * 发布一条帖子。按以下顺序：相同 clientId 的重试在任何其他检查（包括读取请求体其余部分）之前返回第一次的帖子（200），因此丢失的响应
 * 不会变成拒绝（过了午夜、日期检查随之改变后也不会）；然后读取请求体；被禁言的成员得到 403；每日上限（已删除的帖子也计入）得到 429；
 * 信息类分类中进行中的帖子太多得到 429 wall_listing_limit；与成员自己最近 WALL_DUPLICATE_DAYS 天内某条仍在进行的帖子（不含被拒绝的）
 * 文字和字段都相同得到 409 wall_duplicate；图片不是成员尚未使用的上传得到 400 wall_media_invalid。然后由 wallPostHolds 决定帖子是否
 * 等待管理员审核；立即发布的帖子从现在开始计算过期。写入时会再次核对禁言、每日上限和进行中帖子上限，因此同时发出的两条帖子无法一起越过。
 */
postRoutes.post('/posts', memberRateLimit('wall:create', 8, MINUTE), async (c) => {
  const body = await readJson<Record<string, unknown>>(c);
  const nowDate = new Date();
  const clientId = readInput(() => readWallClientId(body));
  const db = c.env.DB;
  const member = c.get('member');
  const secret = c.env.SESSION_SECRET;
  const [session, existing] = await Promise.all([loadWallSession(db, member, secret), findWallPostByClientId(db, member.id, clientId)]);
  if (existing) {
    const replay: CreateWallPostResponse = { post: await wallPostOut(existing, session.reader, secret, nowDate) };
    return c.json(replay, 200);
  }
  const input = readInput(() => readCreateWallPost(body, nowDate));
  if (session.reader.muted) throw wallMuted();
  if (session.writtenLastDay >= WALL_DAILY_POSTS) throw wallDailyLimit();
  const now = nowDate.toISOString();
  const cap = wallListingCap(input.category);
  if (cap !== null && (await countOpenWallListings(db, member.id, input.category, now)) >= cap) throw wallListingLimit(input.category, cap);
  const key = wallDuplicateKey(input);
  const recent = await listRecentWallPostTexts(db, member.id, wallDuplicateSince(nowDate), now);
  if (recent.some((post) => wallDuplicateKey(post) === key)) throw wallDuplicate();
  if (input.media.length > 0 && !(await ownsUnusedWallUploads(db, member.id, input.media.flatMap((item) => [item.key, item.previewKey])))) throw wallMediaInvalid();
  const holds = wallPostHolds({
    category: input.category,
    kind: input.kind,
    anonymous: input.anonymous,
    text: wallPostText(input),
    imageCount: input.media.length,
    imagesReviewed: session.viewer.imagesReviewed,
    reviewMode: session.viewer.reviewMode,
    canModerate: session.viewer.canModerate,
  });
  const placement = wallPostPlacement(holds);
  const result = await insertWallPost(db, member.id, {
    input,
    status: placement.status,
    holds,
    holdReason: placement.holdReason,
    expiresAt: placement.status === 'published' ? wallExpiresAt(input.category, input.details, nowDate) : null,
    now,
    since: dayAgo(nowDate.getTime()),
    listingCap: cap,
  });
  if (result.status === 'media') throw wallMediaInvalid();
  if (result.status === 'refused') {
    // The insert repeats three checks; find which one another request passed meanwhile.
    // 写入语句重复了三项检查；找出是哪一项在此期间被另一个请求越过了。
    const again = await loadWallSession(db, member, secret);
    if (again.reader.muted) throw wallMuted();
    if (again.writtenLastDay >= WALL_DAILY_POSTS || cap === null) throw wallDailyLimit();
    throw wallListingLimit(input.category, cap);
  }
  const response: CreateWallPostResponse = { post: await wallPostOut(result.post, session.reader, secret, nowDate) };
  return c.json(response, result.status === 'created' ? 201 : 200);
});

postRoutes.get('/posts/mine', memberRateLimit('wall:mine', 60, MINUTE), async (c) => {
  const cursor = readCursor(c.req.query('cursor'));
  const db = c.env.DB;
  const member = c.get('member');
  const now = new Date();
  const [session, page] = await Promise.all([loadWallSession(db, member, c.env.SESSION_SECRET), listMyWallPosts(db, member.id, cursor)]);
  const response: WallMineResponse = {
    posts: await wallPostsOut(page.posts, session.reader, c.env.SESSION_SECRET, now),
    nextCursor: cursorOut(page.nextCursor),
    mediaToken: session.viewer.mediaToken,
  };
  return c.json(response);
});

/**
 * One post with its comments. Pending, hidden, rejected, deleted and missing posts all answer the same 404 unless the
 * reader wrote the post or moderates the wall; a signed post whose author is no longer active answers it for everyone.
 * 单条帖子及其评论。待审核、已隐藏、未通过、已删除和不存在的帖子都返回同样的 404，除非读者是作者或表白墙管理员；
 * 作者账号已停用的实名帖对所有人都返回 404。
 */
postRoutes.get('/posts/:id', memberRateLimit('wall:post', 120, MINUTE), async (c) => {
  const db = c.env.DB;
  const member = c.get('member');
  const moderator = canModerateWall(viewedRole(member));
  const postId = c.req.param('id');
  const [session, post] = await Promise.all([loadWallSession(db, member, c.env.SESSION_SECRET), findVisibleWallPost(db, member.id, postId, moderator)]);
  if (!post) throw wallPostNotFound();
  const comments = await listWallPostComments(db, member.id, post.id, moderator);
  const response: WallPostResponse = {
    post: await wallPostOut(post, session.reader, c.env.SESSION_SECRET),
    comments: comments.map((comment) => toWallComment(comment, session.reader)),
    viewer: session.viewer,
  };
  return c.json(response);
});

/**
 * The author's delete. Anyone else gets 403, or the same 404 when they may not open the post at all. The post's
 * images are deleted from R2 after the response, whatever its status (deleteWallPost returns the keys).
 * 作者删除。其他人得到 403；无权打开该帖子时得到同样的 404。无论帖子处于什么状态，其图片都会在响应之后从 R2 中删除（由 deleteWallPost 返回这些键）。
 */
postRoutes.delete('/posts/:id', memberRateLimit('wall:delete', 30, MINUTE), async (c) => {
  const db = c.env.DB;
  const member = c.get('member');
  const post = await findVisibleWallPost(db, member.id, c.req.param('id'), canModerateWall(viewedRole(member)));
  if (!post) throw wallPostNotFound();
  if (post.authorId !== member.id) throw wallForbidden();
  const deletion = await deleteWallPost(db, member.id, post.id, new Date().toISOString());
  deleteWallObjectsLater(c, deletion.objectKeys);
  return c.json({ ok: true });
});

/**
 * The author marks the post 已出 / 已找到 / … (resolved true) or reopens it (false); repeating either changes nothing.
 * Someone who may not open the post gets the same 404, anyone else but the author 403, a post that is not published
 * or whose kind has no resolved wording 400 wall_not_resolvable, and a reopen that would pass the category's listing
 * cap 429 wall_listing_limit (checked again by the update itself).
 * 作者把帖子标记为「已出 / 已找到 / …」（resolved 为 true）或重新开放（false）；重复操作不会改变任何东西。无权打开帖子的人得到同样的 404，
 * 作者以外的其他人得到 403；帖子未发布或其小类没有「已解决」说法时得到 400 wall_not_resolvable；重新开放会越过该分类上限时得到
 * 429 wall_listing_limit（更新语句本身也会再次核对）。
 */
postRoutes.post('/posts/:id/resolve', memberRateLimit('wall:resolve', 30, MINUTE), async (c) => {
  const body = await readJson<Record<string, unknown>>(c);
  const resolved = readInput(() => readWallResolve(body));
  const db = c.env.DB;
  const member = c.get('member');
  const moderator = canModerateWall(viewedRole(member));
  const post = await findVisibleWallPost(db, member.id, c.req.param('id'), moderator);
  if (!post) throw wallPostNotFound();
  if (post.authorId !== member.id) throw wallForbidden();
  if (post.status !== 'published' || !wallResolvedLabel(post.category, post.kind)) throw wallNotResolvable();
  const now = new Date();
  const cap = wallListingCap(post.category);
  // Reopening a resolved post makes it open again unless it has expired; an open one changes nothing.
  // 重新开放已解决的帖子会让它重新进行中（除非已过期）；本来就在进行中的帖子不会有任何变化。
  const reopenRefused = async () =>
    !resolved && cap !== null && post.resolvedAt !== null && (await reopenPassesCap(db, member.id, post, post.expiresAt, now));
  if (await reopenRefused()) throw wallListingLimit(post.category, cap as number);
  if (!(await setWallPostResolved(db, member.id, post.id, resolved, now.toISOString(), cap))) {
    if (await reopenRefused()) throw wallListingLimit(post.category, cap as number);
    throw wallNotResolvable();
  }
  const [session, updated] = await Promise.all([loadWallSession(db, member, c.env.SESSION_SECRET), findVisibleWallPost(db, member.id, post.id, moderator)]);
  if (!updated) throw wallPostNotFound();
  const response: WallPostUpdatedResponse = { post: await wallPostOut(updated, session.reader, c.env.SESSION_SECRET, now) };
  return c.json(response);
});

/**
 * 擦亮: the author moves a published, unresolved post in a bumpable category to the top of 最新 and starts its expiry
 * again, once every WALL_BUMP_DAYS. Someone who may not open the post gets the same 404, anyone else but the author
 * 403, a post that cannot be bumped 400 wall_not_bumpable, a bump too soon 429 wall_bump_early naming when it can be
 * bumped, and a bump that would bring an expired post back over the category's listing cap 429 wall_listing_limit
 * (checked again by the update itself).
 * 擦亮：作者把可擦亮分类中已发布且未标记解决的帖子移到「最新」顶部，并重新开始计算过期，每 WALL_BUMP_DAYS 天一次。无权打开帖子的人得到
 * 同样的 404，作者以外的其他人得到 403；不能擦亮的帖子得到 400 wall_not_bumpable；擦亮得太早得到 429 wall_bump_early，并说明何时可以擦亮；
 * 会让已过期的帖子重新进行中并越过该分类上限的擦亮得到 429 wall_listing_limit（更新语句本身也会再次核对）。
 */
postRoutes.post('/posts/:id/bump', memberRateLimit('wall:bump', 30, MINUTE), async (c) => {
  const db = c.env.DB;
  const member = c.get('member');
  const moderator = canModerateWall(viewedRole(member));
  const post = await findVisibleWallPost(db, member.id, c.req.param('id'), moderator);
  if (!post) throw wallPostNotFound();
  if (post.authorId !== member.id) throw wallForbidden();
  if (!WALL_CATEGORY_SPECS[post.category].bumpable || post.status !== 'published' || post.resolvedAt !== null || post.feedAt === null) throw wallNotBumpable();
  const now = new Date();
  if (!wallBumpDue(post.feedAt, now)) throw wallBumpEarly(wallBumpAvailableAt(post.feedAt));
  const cap = wallListingCap(post.category);
  // Only an expired post comes back open; an open one keeps its place in the count.
  // 只有已过期的帖子会重新进行中；进行中的帖子在计数中的位置不变。
  const capRefused = async (current: WallPostRecord) =>
    cap !== null && wallStateOf({ resolvedAt: null, expiresAt: current.expiresAt }, now) === 'expired' && (await reopenPassesCap(db, member.id, current, null, now));
  if (await capRefused(post)) throw wallListingLimit(post.category, cap as number);
  if (!(await bumpWallPost(db, member.id, post.id, now.toISOString(), wallBumpExpiresAt(post.category, now), wallBumpDueBy(now), cap))) {
    // Another tap bumped it first (the post's feed time is now too recent), or another post took the last slot.
    // 另一次点击已经先擦亮了（帖子的排序时间现在太近了），或另一条帖子占用了最后一个名额。
    const again = await findVisibleWallPost(db, member.id, post.id, moderator);
    if (again?.feedAt && !wallBumpDue(again.feedAt, now)) throw wallBumpEarly(wallBumpAvailableAt(again.feedAt));
    if (again && (await capRefused(again))) throw wallListingLimit(post.category, cap as number);
    throw wallNotBumpable();
  }
  const [session, updated] = await Promise.all([loadWallSession(db, member, c.env.SESSION_SECRET), findVisibleWallPost(db, member.id, post.id, moderator)]);
  if (!updated) throw wallPostNotFound();
  const response: WallPostUpdatedResponse = { post: await wallPostOut(updated, session.reader, c.env.SESSION_SECRET, now) };
  return c.json(response);
});
