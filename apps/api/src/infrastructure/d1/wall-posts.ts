import {
  WALL_CATEGORIES,
  WALL_CATEGORY_SPECS,
  WALL_DAILY_POSTS,
  WALL_DETAIL_COMMENTS,
  WALL_PAGE_SIZE,
  WALL_PIN_MAX,
  type WallCategory,
  type WallHoldReason,
  type WallPostStatus,
  type WallReviewMode,
} from '@utmmsc/shared';
import { randomId } from '../../domain/crypto/encoding';
import type { WallCursor } from '../../domain/wall/cursor';
import type { CreateWallPostInput } from '../../domain/wall/input';
import type { WallMuteRow } from '../../domain/wall/moderation';
import type { WallCommentRecord, WallPostRecord } from '../../domain/wall/shape';
import {
  readStoredWallDetails,
  toWallCommentRecord,
  toWallPostRecord,
  WALL_COMMENT_COLUMNS,
  WALL_COMMENT_JOINS,
  WALL_COMMENT_SHOWN,
  WALL_POST_COLUMNS,
  WALL_POST_PUBLIC,
  wallMutedSql,
  wallPostOpenSql,
  wallPostVisibleSql,
  WallSqlParams,
  type WallCommentRow,
  type WallPostRow,
} from './wall-sql';

/**
 * Posts of 表白墙: the two feeds, search, 我的帖子, one post with its comments, publishing, the author's resolve, 擦亮
 * and delete. Feed order, visibility and counts never depend on who wrote an anonymous post; author_id is only
 * compared with the reader.
 * 表白墙的帖子：两种信息流、搜索、我的帖子、单条帖子及其评论、发布，以及作者的标记解决、擦亮和删除。信息流的顺序、可见性和计数
 * 从不取决于匿名帖是谁写的；author_id 只与读者比较。
 */

/**
 * What the viewer state is built from: their active mutes, the review switch, their posts in the last day, and
 * whether one of their posts with images has ever been published.
 * 查看者状态的依据：其有效的禁言、发布前审核开关、过去一天内写的帖子数，以及其带图片的帖子是否曾经发布过。
 */
export interface WallViewerFacts {
  mutes: WallMuteRow[];
  reviewMode: WallReviewMode;
  writtenLastDay: number;
  hasPublishedImagePost: boolean;
}

/**
 * One batch: the member's active mutes, 发布前审核, their posts since `since` (deleted ones count) and whether a post
 * of theirs with images was published (one they deleted afterwards still counts; a hidden one does not).
 * 一个批次：成员有效的禁言、发布前审核、自 `since` 以来写的帖子数（包括已删除的），以及其带图片的帖子是否发布过
 * （发布后又被本人删除的仍然算；被隐藏的不算）。
 */
export async function loadWallViewerFacts(db: D1Database, memberId: string, now: string, since: string): Promise<WallViewerFacts> {
  const [mutes, setting, written, images] = await db.batch([
    db
      .prepare('SELECT until, reason, created_at FROM wall_mutes WHERE member_id = ?1 AND lifted_at IS NULL AND (until IS NULL OR until > ?2)')
      .bind(memberId, now),
    db.prepare("SELECT value FROM wall_settings WHERE key = 'review_mode'"),
    db.prepare('SELECT COUNT(*) AS n FROM wall_posts WHERE author_id = ?1 AND created_at > ?2').bind(memberId, since),
    db.prepare("SELECT EXISTS (SELECT 1 FROM wall_posts WHERE author_id = ?1 AND status = 'published' AND media_count > 0) AS n").bind(memberId),
  ]);
  const mode = (setting?.results[0] as { value?: string } | undefined)?.value;
  return {
    mutes: ((mutes?.results ?? []) as { until: string | null; reason: string; created_at: string }[]).map((row) => ({
      until: row.until,
      reason: row.reason,
      createdAt: row.created_at,
    })),
    reviewMode: mode === 'all' ? 'all' : 'off',
    writtenLastDay: Number((written?.results[0] as { n?: number } | undefined)?.n ?? 0),
    hasPublishedImagePost: Number((images?.results[0] as { n?: number } | undefined)?.n ?? 0) === 1,
  };
}

export interface WallPostPage {
  posts: WallPostRecord[];
  nextCursor: WallCursor | null;
}

function postRows(result: D1Result | undefined): WallPostRecord[] {
  return ((result?.results ?? []) as WallPostRow[]).map(toWallPostRecord);
}

/**
 * What a feed or a search is narrowed to: one category or all of them, and for open, only posts still open at `now`
 * (not resolved, not expired).
 * 信息流或搜索的范围：某一个分类或全部分类；open 时只包括在 `now` 时仍在进行中的帖子（未标记解决、未过期）。
 */
export interface WallFeedFilter {
  category: WallCategory | null;
  open: boolean;
  now: string;
}

/** The filter as SQL over wall_posts p, binding through `params`; '' when it narrows nothing. */
/** 以 SQL 表示的、基于 wall_posts p 的过滤条件，通过 `params` 绑定参数；不做任何限制时为 ''。 */
function filterSql(params: WallSqlParams, filter: WallFeedFilter): string {
  const parts: string[] = [];
  if (filter.category) parts.push(`p.category = ${params.add(filter.category)}`);
  if (filter.open) parts.push(wallPostOpenSql(params.add(filter.now)));
  return parts.map((part) => `AND ${part}`).join(' ');
}

/**
 * 最新: published posts not pinned, in the filter, newest feed time first after `cursor` (a 擦亮 moves a post up),
 * walking wall_posts_feed or, for one category, wall_posts_category_feed; on the first page also the pinned posts in
 * the same filter (at most WALL_PIN_MAX), newest pin first. A signed post whose author is no longer active is left out.
 * 最新：过滤范围内未置顶的已上墙帖子，从 `cursor` 之后按排序时间从新到旧排列（擦亮会让帖子上移），按 wall_posts_feed 索引遍历，
 * 指定分类时按 wall_posts_category_feed；第一页还包含同一范围内的置顶帖子（最多 WALL_PIN_MAX 条），最近置顶的在前。
 * 作者账号已停用的实名帖不包括在内。
 */
export async function listWallLatest(
  db: D1Database,
  readerId: string,
  filter: WallFeedFilter,
  cursor: WallCursor | null,
  limit: number = WALL_PAGE_SIZE,
): Promise<WallPostPage & { pinned: WallPostRecord[] }> {
  const params = new WallSqlParams(readerId);
  const where = filterSql(params, filter);
  const after = cursor ? `AND (p.feed_at < ${params.add(cursor.at)} OR (p.feed_at = ${params.add(cursor.at)} AND p.id < ${params.add(cursor.id)}))` : '';
  const page = db
    .prepare(
      `SELECT ${WALL_POST_COLUMNS} FROM wall_posts p
       WHERE ${WALL_POST_PUBLIC} AND p.pinned_at IS NULL ${where} ${after}
       ORDER BY p.feed_at DESC, p.id DESC LIMIT ${params.add(limit + 1)}`,
    )
    .bind(...params.values);
  const statements = [page];
  if (!cursor) {
    const pinnedParams = new WallSqlParams(readerId);
    const pinnedWhere = filterSql(pinnedParams, filter);
    statements.push(
      db
        .prepare(
          `SELECT ${WALL_POST_COLUMNS} FROM wall_posts p
           WHERE ${WALL_POST_PUBLIC} AND p.pinned_at IS NOT NULL ${pinnedWhere}
           ORDER BY p.pinned_at DESC, p.id DESC LIMIT ${pinnedParams.add(WALL_PIN_MAX)}`,
        )
        .bind(...pinnedParams.values),
    );
  }
  const [rows, pinned] = await db.batch(statements);
  const posts = postRows(rows);
  const more = posts.length > limit;
  const shown = posts.slice(0, limit);
  const last = shown[shown.length - 1];
  return {
    pinned: postRows(pinned),
    posts: shown,
    nextCursor: more && last?.feedAt ? { at: last.feedAt, id: last.id } : null,
  };
}

/** The categories 热门 covers: every one that is not a listing. */
/** 「热门」覆盖的分类：所有非信息类分类。 */
export const WALL_HOT_CATEGORIES: readonly WallCategory[] = WALL_CATEGORIES.filter((category) => !WALL_CATEGORY_SPECS[category].listing);

/**
 * 热门: open posts in a category that is not a listing (one of them when `category` is set), published since `since`,
 * by (likes + 2 x comments + 1) / (hours since published + 2), page `page` of WALL_PAGE_SIZE. The comments are the
 * live count the card shows, so a disabled signer's comments do not raise the score. `now` is bound, so one request
 * scores every row at the same instant. more says whether a further page has rows; the route stops after
 * WALL_HOT_PAGES pages.
 * 热门：非信息类分类（指定 `category` 时为该分类）中仍在进行、自 `since` 以来上墙的帖子，按 (心动数 + 2 × 评论数 + 1) /
 * (上墙后的小时数 + 2) 排序，取第 `page` 页（每页 WALL_PAGE_SIZE 条）。评论数就是卡片上显示的实时数量，因此已停用署名者的评论不会提高分数。
 * `now` 作为参数绑定，因此同一请求中每一行都按同一时刻计分。more 表示后面是否还有内容；接口在 WALL_HOT_PAGES 页之后停止。
 */
export async function listWallHot(
  db: D1Database,
  readerId: string,
  category: WallCategory | null,
  page: number,
  now: string,
  since: string,
  limit: number = WALL_PAGE_SIZE,
): Promise<{ posts: WallPostRecord[]; more: boolean }> {
  const params = new WallSqlParams(readerId);
  const nowParam = params.add(now);
  const categories = category ? [category] : WALL_HOT_CATEGORIES;
  const result = await db
    .prepare(
      `SELECT * FROM (
         SELECT ${WALL_POST_COLUMNS} FROM wall_posts p
         WHERE ${WALL_POST_PUBLIC} AND p.published_at > ${params.add(since)} AND p.category IN (${params.list(categories)})
           AND ${wallPostOpenSql(nowParam)}
       ) h
       ORDER BY (h.like_count + 2 * h.comment_count + 1) / ((julianday(${nowParam}) - julianday(h.published_at)) * 24 + 2) DESC,
         h.published_at DESC, h.id DESC
       LIMIT ${params.add(limit + 1)} OFFSET ${params.add(page * limit)}`,
    )
    .bind(...params.values)
    .all<WallPostRow>();
  const posts = result.results.map(toWallPostRecord);
  return { posts: posts.slice(0, limit), more: posts.length > limit };
}

/** A LIKE pattern matching `text` anywhere, with \, % and _ escaped for ESCAPE '\'. */
/** 在任意位置匹配 `text` 的 LIKE 模式，其中的 \、% 和 _ 已按 ESCAPE '\' 转义。 */
export function wallLikePattern(text: string): string {
  return `%${text.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
}

/**
 * 搜索: published posts every member may see, in one category or all, whose body, title, 致 line, course, place or
 * handed-in place contains `q` (ASCII case-insensitive, as LIKE is; \, % and _ in q match themselves). Resolved and
 * expired posts are included. Newest feed time first after `cursor`.
 * 搜索：所有成员都能看到的已发布帖子（某一分类或全部分类），其正文、标题、「致」一行、课程、地点或交到哪里包含 `q`
 * （与 LIKE 一样不区分 ASCII 大小写；q 中的 \、% 和 _ 只匹配它们本身）。包括已解决和已过期的帖子。从 `cursor` 之后按排序时间从新到旧排列。
 */
export async function searchWallPosts(
  db: D1Database,
  readerId: string,
  query: { q: string; category: WallCategory | null },
  cursor: WallCursor | null,
  limit: number = WALL_PAGE_SIZE,
): Promise<WallPostPage> {
  const params = new WallSqlParams(readerId);
  const like = params.add(wallLikePattern(query.q));
  const fields = ['p.body', 'p.title', 'p.to_line', "json_extract(p.details, '$.course')", "json_extract(p.details, '$.place')", "json_extract(p.details, '$.handedTo')"];
  const matches = fields.map((field) => `${field} LIKE ${like} ESCAPE '\\'`).join(' OR ');
  const where = query.category ? `AND p.category = ${params.add(query.category)}` : '';
  const after = cursor ? `AND (p.feed_at < ${params.add(cursor.at)} OR (p.feed_at = ${params.add(cursor.at)} AND p.id < ${params.add(cursor.id)}))` : '';
  const result = await db
    .prepare(
      `SELECT ${WALL_POST_COLUMNS} FROM wall_posts p
       WHERE ${WALL_POST_PUBLIC} ${where} AND (${matches}) ${after}
       ORDER BY p.feed_at DESC, p.id DESC LIMIT ${params.add(limit + 1)}`,
    )
    .bind(...params.values)
    .all<WallPostRow>();
  const posts = result.results.map(toWallPostRecord);
  const shown = posts.slice(0, limit);
  const last = shown[shown.length - 1];
  return { posts: shown, nextCursor: posts.length > limit && last?.feedAt ? { at: last.feedAt, id: last.id } : null };
}

/** 我的帖子: the reader's posts that are not deleted, in every status, newest written first after `cursor`. */
/** 我的帖子：读者未删除的帖子，包括所有状态，从 `cursor` 之后按撰写时间从新到旧排列。 */
export async function listMyWallPosts(db: D1Database, readerId: string, cursor: WallCursor | null, limit: number = WALL_PAGE_SIZE): Promise<WallPostPage> {
  const params = new WallSqlParams(readerId);
  const after = cursor ? `AND (p.created_at < ${params.add(cursor.at)} OR (p.created_at = ${params.add(cursor.at)} AND p.id < ${params.add(cursor.id)}))` : '';
  const result = await db
    .prepare(
      `SELECT ${WALL_POST_COLUMNS} FROM wall_posts p
       WHERE p.author_id = ?1 AND p.deleted_at IS NULL ${after}
       ORDER BY p.created_at DESC, p.id DESC LIMIT ${params.add(limit + 1)}`,
    )
    .bind(...params.values)
    .all<WallPostRow>();
  const posts = result.results.map(toWallPostRecord);
  const shown = posts.slice(0, limit);
  const last = shown[shown.length - 1];
  return { posts: shown, nextCursor: posts.length > limit && last ? { at: last.createdAt, id: last.id } : null };
}

/**
 * The post if the reader may open it (published, their own, or any status for a moderator; never deleted), else null:
 * every other case, missing included, gives the same null.
 * 读者可以打开的帖子（已上墙、自己的，或管理员可看任何状态；已删除的一律不行），否则为 null：其他所有情况（包括不存在）都同样返回 null。
 */
export async function findVisibleWallPost(db: D1Database, readerId: string, postId: string, moderator: boolean): Promise<WallPostRecord | null> {
  const row = await db
    .prepare(`SELECT ${WALL_POST_COLUMNS} FROM wall_posts p WHERE p.id = ?2 AND ${wallPostVisibleSql('?3')}`)
    .bind(readerId, postId, moderator ? 1 : 0)
    .first<WallPostRow>();
  return row ? toWallPostRecord(row) : null;
}

/**
 * The comments shown on a post the reader may open, oldest first, at most WALL_DETAIL_COMMENTS: never deleted ones, a
 * signed one only while its signer is active, and a hidden one only to its author and to moderators.
 * 读者可以打开的帖子中显示的评论，从旧到新，最多 WALL_DETAIL_COMMENTS 条：已删除的从不显示；实名评论只在署名者仍在用时显示；
 * 已隐藏的只显示给其作者和管理员。
 */
export async function listWallPostComments(
  db: D1Database,
  readerId: string,
  postId: string,
  moderator: boolean,
  limit: number = WALL_DETAIL_COMMENTS,
): Promise<WallCommentRecord[]> {
  const result = await db
    .prepare(
      `SELECT ${WALL_COMMENT_COLUMNS} ${WALL_COMMENT_JOINS}
       WHERE c.post_id = ?2 AND ${WALL_COMMENT_SHOWN} AND (c.hidden_at IS NULL OR c.author_id = ?1 OR ?3 = 1)
       ORDER BY c.created_at, c.id LIMIT ?4`,
    )
    .bind(readerId, postId, moderator ? 1 : 0, limit)
    .all<WallCommentRow>();
  return result.results.map(toWallCommentRecord).filter((comment): comment is WallCommentRecord => comment !== null);
}

/** The reader's own post stored under this clientId, deleted or not. */
/** 读者以这个 clientId 保存的帖子，无论是否已删除。 */
export async function findWallPostByClientId(db: D1Database, readerId: string, clientId: string): Promise<WallPostRecord | null> {
  const row = await db
    .prepare(`SELECT ${WALL_POST_COLUMNS} FROM wall_posts p WHERE p.author_id = ?1 AND p.client_id = ?2`)
    .bind(readerId, clientId)
    .first<WallPostRow>();
  return row ? toWallPostRecord(row) : null;
}

/**
 * The posts of author ?<author> open in category ?<category> at ?<now>, counted against WALL_ACTIVE_LISTINGS:
 * published or pending, not deleted, not resolved and not expired, leaving out post ?<except> (pass NULL for none).
 * The insert, the reopen and the 擦亮 repeat it in their WHERE, so two requests at once cannot both pass the cap.
 * 作者 ?<author> 在 ?<now> 时于分类 ?<category> 中进行中的帖子数，用于 WALL_ACTIVE_LISTINGS 上限：已发布或待审核、未删除、未标记解决
 * 且未过期，不包括帖子 ?<except>（没有时传 NULL）。写入、重新开放和擦亮都在 WHERE 中重复这项检查，因此同时发出的两个请求无法一起越过上限。
 */
function openListingsSql(author: string, category: string, now: string, except: string): string {
  return `(SELECT COUNT(*) FROM wall_posts p
    WHERE p.author_id = ${author} AND p.category = ${category} AND p.status IN ('published', 'pending') AND p.deleted_at IS NULL
      AND ${wallPostOpenSql(now)} AND (${except} IS NULL OR p.id <> ${except}))`;
}

/**
 * The posts the member has open in the category at `now`, counted against WALL_ACTIVE_LISTINGS (openListingsSql),
 * leaving out `exceptId` when given: the post being reopened or 擦亮.
 * 成员在 `now` 时于该分类中进行中的帖子数，用于 WALL_ACTIVE_LISTINGS 上限（openListingsSql）；给出 `exceptId` 时不包括它，
 * 即正在重新开放或擦亮的那条帖子。
 */
export async function countOpenWallListings(db: D1Database, readerId: string, category: WallCategory, now: string, exceptId: string | null = null): Promise<number> {
  const row = await db
    .prepare(`SELECT ${openListingsSql('?1', '?2', '?3', '?4')} AS n`)
    .bind(readerId, category, now, exceptId)
    .first<{ n: number }>();
  return Number(row?.n ?? 0);
}

/**
 * The text and fields of the member's posts written since `since` that a new post may duplicate: not deleted, not
 * rejected, and still open at `now` (not resolved, not expired), so a fixed resubmission of a rejected post or a new
 * round of a finished one is never refused.
 * 成员自 `since` 以来写的、新帖子可能与之重复的帖子的文字和字段：未删除、未被拒绝，且在 `now` 时仍在进行（未标记解决、未过期），
 * 因此改正后重新提交被拒绝的帖子，或为已结束的帖子再发新的一轮，都不会被拒绝。
 */
export async function listRecentWallPostTexts(
  db: D1Database,
  readerId: string,
  since: string,
  now: string,
): Promise<{ to: string | null; title: string | null; body: string; details: ReturnType<typeof readStoredWallDetails> }[]> {
  const result = await db
    .prepare(
      `SELECT p.to_line, p.title, p.body, p.details FROM wall_posts p
       WHERE p.author_id = ?1 AND p.created_at > ?2 AND p.deleted_at IS NULL AND p.status <> 'rejected' AND ${wallPostOpenSql('?3')}`,
    )
    .bind(readerId, since, now)
    .all<{ to_line: string | null; title: string | null; body: string; details: string | null }>();
  return result.results.map((row) => ({ to: row.to_line, title: row.title, body: row.body, details: readStoredWallDetails(row.details) }));
}

export interface NewWallPost {
  input: CreateWallPostInput;
  status: WallPostStatus;
  holds: readonly WallHoldReason[];
  /** The single reason builds from before v2 read. */
  /** v2 之前的版本读取的单一原因。 */
  holdReason: 'contact' | 'review' | null;
  /** When it ends being open, set only when it publishes at once. */
  /** 何时不再进行中，只在立即发布时设定。 */
  expiresAt: string | null;
  now: string;
  /** The start of the 24 hours the daily cap counts. */
  /** 每日上限统计的 24 小时的起点。 */
  since: string;
  /** wallListingCap of the category, checked again as the row is written; null when the category has none. */
  /** 该分类的 wallListingCap，在写入帖子行时再次核对；分类没有上限时为 null。 */
  listingCap: number | null;
}

/**
 * created: stored now. existing: this clientId already stored a post (a retry). refused: the member became muted,
 * reached the daily cap or reached the category's listing cap between the route's check and the insert, which repeats
 * all three checks in its WHERE. media: an image was no longer the member's unused upload when the batch ran (the
 * sweep claimed it, or another post took it), so nothing was kept.
 * created：本次保存。existing：这个 clientId 已经保存过帖子（重试）。refused：在接口检查与写入之间成员被禁言、达到每日上限或达到该分类
 * 进行中帖子的上限；写入语句在 WHERE 中重复了这三项检查。media：批次执行时某张图片已不再是成员尚未使用的上传（被清理任务认领，
 * 或被另一条帖子使用），因此什么也没有保存。
 */
export type InsertWallPostResult = { status: 'created' | 'existing'; post: WallPostRecord } | { status: 'refused' } | { status: 'media' };

/**
 * Stores a post in one batch: the row (guarded by the mute, the daily cap and the listing cap, and ON CONFLICT on
 * (author_id, client_id) turning a retry into a read of the first post), its hold reasons, its images with the sizes
 * recorded at upload (each only while both its uploads are still the member's rows), then a delete of the post when
 * any image was not stored, so a post never shows fewer images than it was sent with; the author's alias 0 (楼主);
 * and the read.
 * 在一个批次中保存帖子：帖子行（受禁言、每日上限和进行中帖子上限保护；(author_id, client_id) 上的 ON CONFLICT 让重试变为读取第一次的
 * 帖子）、审核原因、图片及其上传时记录的尺寸（每张图片只在其两个上传记录仍属于该成员时写入），然后在有任何图片没有写入时删除这条帖子，
 * 因此帖子显示的图片从不少于发送时的数量；作者的称呼 0（楼主）；最后读取。
 */
export async function insertWallPost(db: D1Database, readerId: string, post: NewWallPost): Promise<InsertWallPostResult> {
  const id = randomId('wps');
  const { input } = post;
  const published = post.status === 'published';
  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT INTO wall_posts (id, author_id, client_id, category, kind, anonymous, title, body, to_line, details, theme, status, hold_reason,
           media_count, created_at, published_at, feed_at, expires_at)
         SELECT ?2, ?1, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?16, ?17
         WHERE NOT ${wallMutedSql('?1', '?15')}
           AND (SELECT COUNT(*) FROM wall_posts WHERE author_id = ?1 AND created_at > ?18) < ?19
           AND (?20 IS NULL OR ${openListingsSql('?1', '?4', '?15', 'NULL')} < ?20)
         ON CONFLICT (author_id, client_id) DO NOTHING`,
      )
      .bind(
        readerId,
        id,
        input.clientId,
        input.category,
        input.kind,
        input.anonymous ? 1 : 0,
        input.title,
        input.body,
        input.to,
        JSON.stringify(input.details),
        input.theme,
        post.status,
        post.holdReason,
        input.media.length,
        post.now,
        published ? post.now : null,
        published ? post.expiresAt : null,
        post.since,
        WALL_DAILY_POSTS,
        post.listingCap,
      ),
  ];
  if (post.holds.length > 0) {
    statements.push(
      db
        .prepare('INSERT INTO wall_post_holds (post_id, reason) SELECT ?1, value FROM json_each(?2) WHERE EXISTS (SELECT 1 FROM wall_posts WHERE id = ?1)')
        .bind(id, JSON.stringify(post.holds)),
    );
  }
  input.media.forEach((item, position) => {
    statements.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO wall_media (post_id, position, object_key, preview_key, width, height)
           SELECT ?1, ?2, u.object_key, ?4, u.width, u.height FROM wall_uploads u
           WHERE u.object_key = ?3 AND u.member_id = ?5
             AND EXISTS (SELECT 1 FROM wall_uploads pu WHERE pu.object_key = ?4 AND pu.member_id = ?5)
             AND EXISTS (SELECT 1 FROM wall_posts WHERE id = ?1)`,
        )
        .bind(id, position, item.key, item.previewKey, readerId),
    );
  });
  let dropped = -1;
  if (input.media.length > 0) {
    dropped = statements.length;
    statements.push(db.prepare('DELETE FROM wall_posts WHERE id = ?1 AND media_count <> (SELECT COUNT(*) FROM wall_media WHERE post_id = ?1)').bind(id));
  }
  statements.push(
    db.prepare('INSERT OR IGNORE INTO wall_aliases (post_id, member_id, alias) SELECT ?1, ?2, 0 WHERE EXISTS (SELECT 1 FROM wall_posts WHERE id = ?1)').bind(id, readerId),
    db.prepare(`SELECT ${WALL_POST_COLUMNS} FROM wall_posts p WHERE p.author_id = ?1 AND p.client_id = ?2`).bind(readerId, input.clientId),
  );
  const results = await db.batch(statements);
  if (dropped >= 0 && Number(results[dropped]?.meta.changes ?? 0) > 0) return { status: 'media' };
  const row = (results[results.length - 1]?.results[0] ?? null) as WallPostRow | null;
  if (!row) return { status: 'refused' };
  return { status: row.id === id ? 'created' : 'existing', post: toWallPostRecord(row) };
}

/**
 * The author marks their published post resolved (keeping the first time on a repeat) or reopens it. A reopen that
 * makes a resolved post open again (it has not expired) is refused while the member already has `listingCap` other
 * open posts in the category, checked in the same statement. Returns false when the post is not the reader's, not
 * published, deleted, or the reopen would pass the cap.
 * 作者把自己已发布的帖子标记为已解决（重复标记时保留第一次的时间）或重新开放。会让帖子重新进行中（尚未过期）的重新开放，在成员该分类中
 * 已有 `listingCap` 条其他进行中帖子时被拒绝，这项检查在同一条语句中完成。帖子不是读者的、未发布、已删除，或重新开放会越过上限时返回 false。
 */
export async function setWallPostResolved(
  db: D1Database,
  readerId: string,
  postId: string,
  resolved: boolean,
  now: string,
  listingCap: number | null = null,
): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE wall_posts SET resolved_at = CASE WHEN ?3 = 1 THEN COALESCE(resolved_at, ?4) ELSE NULL END
       WHERE id = ?2 AND author_id = ?1 AND status = 'published' AND deleted_at IS NULL
         AND (?3 = 1 OR ?5 IS NULL OR resolved_at IS NULL OR (expires_at IS NOT NULL AND expires_at <= ?4)
           OR ${openListingsSql('?1', 'wall_posts.category', '?4', '?2')} < ?5)`,
    )
    .bind(readerId, postId, resolved ? 1 : 0, now, listingCap)
    .run();
  return Number(result.meta.changes ?? 0) > 0;
}

/**
 * 擦亮: moves the author's published, unresolved post to the top of 最新 (feed_at and bumped_at become `now`) and
 * starts its expiry again (`expiresAt`), only when its feed time is at or before `dueBy` (WALL_BUMP_DAYS ago), so two
 * taps never bump twice. An expired post comes back open, so it is bumped only while the member has fewer than
 * `listingCap` other open posts in the category, checked in the same statement. Returns false when nothing changed.
 * 擦亮：把作者已发布、未标记解决的帖子移到「最新」顶部（feed_at 和 bumped_at 设为 `now`），并重新开始计算过期（`expiresAt`）；
 * 只有排序时间不晚于 `dueBy`（WALL_BUMP_DAYS 天前）时才执行，因此连点两次也不会擦亮两次。已过期的帖子擦亮后会重新进行中，因此只有成员
 * 该分类中其他进行中的帖子少于 `listingCap` 条时才擦亮，这项检查在同一条语句中完成。没有任何改变时返回 false。
 */
export async function bumpWallPost(
  db: D1Database,
  readerId: string,
  postId: string,
  now: string,
  expiresAt: string | null,
  dueBy: string,
  listingCap: number | null = null,
): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE wall_posts SET feed_at = ?3, bumped_at = ?3, expires_at = ?4
       WHERE id = ?2 AND author_id = ?1 AND status = 'published' AND deleted_at IS NULL AND resolved_at IS NULL AND feed_at <= ?5
         AND (?6 IS NULL OR expires_at IS NULL OR expires_at > ?3 OR ${openListingsSql('?1', 'wall_posts.category', '?3', '?2')} < ?6)`,
    )
    .bind(readerId, postId, now, expiresAt, dueBy, listingCap)
    .run();
  return Number(result.meta.changes ?? 0) > 0;
}

/**
 * What an author's delete did: whether it deleted the post, and the R2 keys (images and previews) to delete with it.
 * 作者删除的结果：是否删除了帖子，以及要随之删除的 R2 键（图片和预览图）。
 */
export interface WallPostDeletion {
  deleted: boolean;
  objectKeys: string[];
}

/**
 * The author's delete: soft, so reports keep their snapshot and the log its excerpt. It also unpins the post. Its
 * notices, mute notices excepted, stop showing and counting as unread (wall-notices.ts reads deleted_at). The images
 * are returned for the route to delete from R2 whatever the post's status, since the author expects them gone and no
 * route serves an image of a deleted post, moderators included. The wall_media rows stay, as the record that the keys
 * were used: no other post can take them, and the upload sweep keeps treating them as used. `deleted` is false when the post is not the reader's or is already
 * deleted, and then no keys come back.
 * 作者删除：软删除，投诉保留其快照，操作记录保留其摘要。同时取消置顶。除禁言消息外，与它有关的消息不再显示，也不再计入未读
 * （wall-notices.ts 读取 deleted_at）。无论帖子处于什么状态，图片都会返回给接口，由接口从 R2 中删除，因为作者希望它们消失，而且任何接口
 * （包括管理员的）都不提供已删除帖子的图片。wall_media 记录保留，作为这些键已被使用的记录：其他帖子无法占用它们，上传清理也继续把它们当作已使用。帖子不是读者的或已删除时 `deleted` 为 false，此时不返回任何键。
 */
export async function deleteWallPost(db: D1Database, readerId: string, postId: string, now: string): Promise<WallPostDeletion> {
  const [update, media] = await db.batch([
    db.prepare('UPDATE wall_posts SET deleted_at = ?3, pinned_at = NULL, pinned_by = NULL WHERE id = ?2 AND author_id = ?1 AND deleted_at IS NULL').bind(readerId, postId, now),
    db
      .prepare(
        `SELECT m.object_key, m.preview_key FROM wall_media m JOIN wall_posts p ON p.id = m.post_id
         WHERE m.post_id = ?2 AND p.author_id = ?1 AND p.deleted_at = ?3
         ORDER BY m.position`,
      )
      .bind(readerId, postId, now),
  ]);
  const deleted = Number(update?.meta.changes ?? 0) > 0;
  if (!deleted) return { deleted, objectKeys: [] };
  const rows = (media?.results ?? []) as { object_key: string; preview_key: string }[];
  return { deleted, objectKeys: rows.flatMap((row) => [row.object_key, row.preview_key]) };
}
