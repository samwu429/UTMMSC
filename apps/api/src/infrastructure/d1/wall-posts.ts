import { WALL_DAILY_POSTS, WALL_DETAIL_COMMENTS, WALL_PAGE_SIZE, WALL_PIN_MAX, type WallHoldReason, type WallPostStatus, type WallReviewMode } from '@utmmsc/shared';
import { randomId } from '../../domain/crypto/encoding';
import type { WallCursor } from '../../domain/wall/cursor';
import type { CreateWallPostInput } from '../../domain/wall/input';
import type { WallMuteRow } from '../../domain/wall/moderation';
import type { WallCommentRecord, WallPostRecord } from '../../domain/wall/shape';
import {
  toWallCommentRecord,
  toWallPostRecord,
  WALL_COMMENT_COLUMNS,
  WALL_COMMENT_JOINS,
  WALL_COMMENT_SHOWN,
  WALL_POST_COLUMNS,
  wallMutedSql,
  wallPostVisibleSql,
  WallSqlParams,
  type WallCommentRow,
  type WallPostRow,
} from './wall-sql';

/**
 * Posts of 表白墙: the two feeds, 我的表白, one post with its comments, publishing and the author's delete. Feed order,
 * visibility and counts never depend on who wrote a post; author_id is only compared with the reader.
 * 表白墙的帖子：两种信息流、我的表白、单条帖子及其评论、发布和作者删除。信息流的顺序、可见性和计数从不取决于帖子是谁写的；
 * author_id 只与读者比较。
 */

/** What the viewer state is built from: their active mutes, the review switch and their posts in the last day. */
/** 查看者状态的依据：其有效的禁言、发布前审核开关，以及过去一天内写的帖子数。 */
export interface WallViewerFacts {
  mutes: WallMuteRow[];
  reviewMode: WallReviewMode;
  writtenLastDay: number;
}

/** One batch: the member's active mutes, 发布前审核, and their posts since `since` (deleted ones count). */
/** 一个批次：成员有效的禁言、发布前审核，以及自 `since` 以来写的帖子数（包括已删除的）。 */
export async function loadWallViewerFacts(db: D1Database, memberId: string, now: string, since: string): Promise<WallViewerFacts> {
  const [mutes, setting, written] = await db.batch([
    db
      .prepare('SELECT until, reason, created_at FROM wall_mutes WHERE member_id = ?1 AND lifted_at IS NULL AND (until IS NULL OR until > ?2)')
      .bind(memberId, now),
    db.prepare("SELECT value FROM wall_settings WHERE key = 'review_mode'"),
    db.prepare('SELECT COUNT(*) AS n FROM wall_posts WHERE author_id = ?1 AND created_at > ?2').bind(memberId, since),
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
 * 最新: published posts not pinned, newest first after `cursor`, walking wall_posts_feed; on the first page also the
 * pinned posts (at most WALL_PIN_MAX), newest pin first.
 * 最新：未置顶的已上墙帖子，从 `cursor` 之后按从新到旧排列，按 wall_posts_feed 索引遍历；第一页还包含置顶帖子（最多 WALL_PIN_MAX 条），
 * 最近置顶的在前。
 */
export async function listWallLatest(
  db: D1Database,
  readerId: string,
  cursor: WallCursor | null,
  limit: number = WALL_PAGE_SIZE,
): Promise<WallPostPage & { pinned: WallPostRecord[] }> {
  const params = new WallSqlParams(readerId);
  const after = cursor ? `AND (p.published_at < ${params.add(cursor.at)} OR (p.published_at = ${params.add(cursor.at)} AND p.id < ${params.add(cursor.id)}))` : '';
  const page = db
    .prepare(
      `SELECT ${WALL_POST_COLUMNS} FROM wall_posts p
       WHERE p.status = 'published' AND p.deleted_at IS NULL AND p.pinned_at IS NULL ${after}
       ORDER BY p.published_at DESC, p.id DESC LIMIT ${params.add(limit + 1)}`,
    )
    .bind(...params.values);
  const statements = [page];
  if (!cursor) {
    statements.push(
      db
        .prepare(
          `SELECT ${WALL_POST_COLUMNS} FROM wall_posts p
           WHERE p.status = 'published' AND p.deleted_at IS NULL AND p.pinned_at IS NOT NULL
           ORDER BY p.pinned_at DESC, p.id DESC LIMIT ?2`,
        )
        .bind(readerId, WALL_PIN_MAX),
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
    nextCursor: more && last?.publishedAt ? { at: last.publishedAt, id: last.id } : null,
  };
}

/**
 * 热门: posts published since `since`, by (likes + 2 x comments + 1) / (hours since published + 2), page `page` of
 * WALL_PAGE_SIZE. The comments are the live count the card shows, so a disabled signer's comments do not raise the
 * score. `now` is bound, so one request scores every row at the same instant. more says whether a further page has
 * rows; the route stops after WALL_HOT_PAGES pages.
 * 热门：自 `since` 以来上墙的帖子，按 (心动数 + 2 × 评论数 + 1) / (上墙后的小时数 + 2) 排序，取第 `page` 页（每页 WALL_PAGE_SIZE 条）。
 * 评论数就是卡片上显示的实时数量，因此已停用署名者的评论不会提高分数。`now` 作为参数绑定，因此同一请求中每一行都按同一时刻计分。
 * more 表示后面是否还有内容；接口在 WALL_HOT_PAGES 页之后停止。
 */
export async function listWallHot(
  db: D1Database,
  readerId: string,
  page: number,
  now: string,
  since: string,
  limit: number = WALL_PAGE_SIZE,
): Promise<{ posts: WallPostRecord[]; more: boolean }> {
  const result = await db
    .prepare(
      `SELECT * FROM (
         SELECT ${WALL_POST_COLUMNS} FROM wall_posts p
         WHERE p.status = 'published' AND p.deleted_at IS NULL AND p.published_at > ?2
       ) h
       ORDER BY (h.like_count + 2 * h.comment_count + 1) / ((julianday(?3) - julianday(h.published_at)) * 24 + 2) DESC,
         h.published_at DESC, h.id DESC
       LIMIT ?4 OFFSET ?5`,
    )
    .bind(readerId, since, now, limit + 1, page * limit)
    .all<WallPostRow>();
  const posts = result.results.map(toWallPostRecord);
  return { posts: posts.slice(0, limit), more: posts.length > limit };
}

/** 我的表白: the reader's posts that are not deleted, in every status, newest first after `cursor`. */
/** 我的表白：读者未删除的帖子，包括所有状态，从 `cursor` 之后按从新到旧排列。 */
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

export interface NewWallPost {
  input: CreateWallPostInput;
  status: WallPostStatus;
  holdReason: WallHoldReason | null;
  now: string;
  /** The start of the 24 hours the daily cap counts. */
  /** 每日上限统计的 24 小时的起点。 */
  since: string;
}

/**
 * created: stored now. existing: this clientId already stored a post (a retry). refused: the member became muted or
 * reached the daily cap between the route's check and the insert, which repeats both checks in its WHERE.
 * created：本次保存。existing：这个 clientId 已经保存过帖子（重试）。refused：在接口检查与写入之间成员被禁言或达到每日上限；
 * 写入语句在 WHERE 中重复了这两项检查。
 */
export type InsertWallPostResult = { status: 'created' | 'existing'; post: WallPostRecord } | { status: 'refused' };

/**
 * Stores a confession and its author's alias 0 (楼主) in one batch. The insert is guarded by the mute and the daily
 * cap, and ON CONFLICT on (author_id, client_id) turns a retry into a read of the first post.
 * 在一个批次中保存表白及其作者的称呼 0（楼主）。写入受禁言和每日上限保护；(author_id, client_id) 上的 ON CONFLICT 让重试变为读取第一次的帖子。
 */
export async function insertWallPost(db: D1Database, readerId: string, post: NewWallPost): Promise<InsertWallPostResult> {
  const id = randomId('wps');
  const { input } = post;
  const [, , read] = await db.batch([
    db
      .prepare(
        `INSERT INTO wall_posts (id, author_id, client_id, body, to_line, theme, status, hold_reason, created_at, published_at)
         SELECT ?2, ?1, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10
         WHERE NOT ${wallMutedSql('?1', '?9')}
           AND (SELECT COUNT(*) FROM wall_posts WHERE author_id = ?1 AND created_at > ?11) < ?12
         ON CONFLICT (author_id, client_id) DO NOTHING`,
      )
      .bind(
        readerId,
        id,
        input.clientId,
        input.body,
        input.to,
        input.theme,
        post.status,
        post.holdReason,
        post.now,
        post.status === 'published' ? post.now : null,
        post.since,
        WALL_DAILY_POSTS,
      ),
    db.prepare('INSERT OR IGNORE INTO wall_aliases (post_id, member_id, alias) SELECT ?1, ?2, 0 WHERE EXISTS (SELECT 1 FROM wall_posts WHERE id = ?1)').bind(id, readerId),
    db.prepare(`SELECT ${WALL_POST_COLUMNS} FROM wall_posts p WHERE p.author_id = ?1 AND p.client_id = ?2`).bind(readerId, input.clientId),
  ]);
  const row = (read?.results[0] ?? null) as WallPostRow | null;
  if (!row) return { status: 'refused' };
  return { status: row.id === id ? 'created' : 'existing', post: toWallPostRecord(row) };
}

/**
 * The author's delete: soft, so reports keep their snapshot and the log its excerpt. It also unpins the post. Its
 * notices, mute notices excepted, stop showing and counting as unread (wall-notices.ts reads deleted_at).
 * Returns false when the post is not the reader's or is already deleted.
 * 作者删除：软删除，投诉保留其快照，操作记录保留其摘要。同时取消置顶。除禁言消息外，与它有关的消息不再显示，也不再计入未读
 * （wall-notices.ts 读取 deleted_at）。帖子不是读者的或已删除时返回 false。
 */
export async function deleteWallPost(db: D1Database, readerId: string, postId: string, now: string): Promise<boolean> {
  const result = await db
    .prepare('UPDATE wall_posts SET deleted_at = ?3, pinned_at = NULL, pinned_by = NULL WHERE id = ?2 AND author_id = ?1 AND deleted_at IS NULL')
    .bind(readerId, postId, now)
    .run();
  return Number(result.meta.changes ?? 0) > 0;
}
