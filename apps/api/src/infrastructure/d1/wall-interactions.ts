import { WALL_AUTO_HIDE_REPORTS, WALL_DAILY_REPORTS, wallExcerpt, type WallReportReason, type WallTargetType } from '@utmmsc/shared';
import { randomId } from '../../domain/crypto/encoding';
import type { PlannedWallNotice } from '../../domain/wall/notices';
import type { WallCommentRecord } from '../../domain/wall/shape';
import {
  commentCountOf,
  commentCountStatement,
  toWallCommentRecord,
  WALL_COMMENT_COLUMNS,
  WALL_COMMENT_JOINS,
  WALL_COMMENT_SHOWN,
  wallMutedSql,
  type WallCommentRow,
} from './wall-sql';

/**
 * 心动, comments and reports. Every write is one batch whose statements are guarded by the state they need (the post
 * still published, the comment still shown), so a race leaves nothing half done. Recipients of notices are read
 * from stored rows inside SQL or passed in from the route's plan; none is ever returned to a member.
 * 心动、评论和投诉。每次写入都是一个批次，其中每条语句都受其所需状态的保护（帖子仍已上墙、评论仍在显示），因此竞争不会留下做了一半的结果。
 * 消息的收件人在 SQL 中从已保存的记录读取，或由接口的计划传入；从不返回给任何成员。
 */

const PUBLISHED = (post: string) => `EXISTS (SELECT 1 FROM wall_posts WHERE id = ${post} AND status = 'published' AND deleted_at IS NULL)`;

/**
 * Sets the reader's 心动 to `liked` and recounts like_count in the same batch. Adding one also writes a like notice
 * to the post's author, read from the post inside SQL: never for their own post, and at most once per member and post
 * ever (the partial unique index), so liking again after an unlike does not notify twice.
 * 把读者的心动设为 `liked`，并在同一批次中重新统计 like_count。新增心动时还会给帖子作者写一条心动消息，收件人在 SQL 中从帖子读取：
 * 自己的帖子从不通知；每位成员对每条帖子最多通知一次（部分唯一索引），因此取消后再次心动不会再通知。
 */
export async function setWallLike(db: D1Database, readerId: string, postId: string, liked: boolean, now: string): Promise<{ likedByMe: boolean; likeCount: number }> {
  const writes: D1PreparedStatement[] = liked
    ? [
        db
          .prepare(`INSERT INTO wall_likes (post_id, member_id, created_at) SELECT ?2, ?1, ?3 WHERE ${PUBLISHED('?2')} ON CONFLICT (post_id, member_id) DO NOTHING`)
          .bind(readerId, postId, now),
        db
          .prepare(
            `INSERT INTO wall_notices (id, recipient_id, kind, post_id, actor_id, created_at)
             SELECT ?3, p.author_id, 'like', p.id, ?1, ?4 FROM wall_posts p
             WHERE p.id = ?2 AND p.author_id <> ?1 AND EXISTS (SELECT 1 FROM wall_likes WHERE post_id = ?2 AND member_id = ?1)
             ON CONFLICT DO NOTHING`,
          )
          .bind(readerId, postId, randomId('wnt'), now),
      ]
    : [db.prepare('DELETE FROM wall_likes WHERE post_id = ?2 AND member_id = ?1').bind(readerId, postId)];
  const results = await db.batch([
    ...writes,
    db.prepare('UPDATE wall_posts SET like_count = (SELECT COUNT(*) FROM wall_likes WHERE post_id = ?1) WHERE id = ?1').bind(postId),
    db
      .prepare('SELECT like_count, EXISTS (SELECT 1 FROM wall_likes WHERE post_id = ?2 AND member_id = ?1) AS liked FROM wall_posts WHERE id = ?2')
      .bind(readerId, postId),
  ]);
  const row = results[results.length - 1]?.results[0] as { like_count: number; liked: number } | undefined;
  return { likedByMe: Number(row?.liked ?? 0) === 1, likeCount: Number(row?.like_count ?? 0) };
}

/**
 * A comment the reader may see, on a post they may open (the route checks the post): not deleted, a signed one only
 * while its signer is active, and a hidden one only to its author and to moderators. Null for every other case.
 * 读者能看到的评论（帖子是否可打开由接口检查）：未删除；实名评论只在署名者仍在用时可见；已隐藏的只对其作者和管理员可见。其他情况一律为 null。
 */
export async function findWallComment(db: D1Database, readerId: string, commentId: string, moderator: boolean): Promise<WallCommentRecord | null> {
  const row = await db
    .prepare(
      `SELECT ${WALL_COMMENT_COLUMNS} ${WALL_COMMENT_JOINS}
       WHERE c.id = ?2 AND ${WALL_COMMENT_SHOWN} AND (c.hidden_at IS NULL OR c.author_id = ?1 OR ?3 = 1)`,
    )
    .bind(readerId, commentId, moderator ? 1 : 0)
    .first<WallCommentRow>();
  return row ? toWallCommentRecord(row) : null;
}

/** The reader's own comment stored under this clientId, deleted or not. */
/** 读者以这个 clientId 保存的评论，无论是否已删除。 */
export async function findWallCommentByClientId(db: D1Database, readerId: string, clientId: string): Promise<WallCommentRecord | null> {
  const row = await db
    .prepare(`SELECT ${WALL_COMMENT_COLUMNS} ${WALL_COMMENT_JOINS} WHERE c.author_id = ?1 AND c.client_id = ?2`)
    .bind(readerId, clientId)
    .first<WallCommentRow>();
  return row ? toWallCommentRecord(row) : null;
}

/**
 * The author of a comment that may be answered: on this post, not deleted, not hidden, and a signed one only while
 * its signer is active. Server-only: it decides who gets the reply notice and is never returned.
 * 可以被回复的评论的作者：在这条帖子上、未删除、未隐藏，实名评论还要求署名者仍在用。只在服务端使用：用于决定谁收到回复消息，从不返回。
 */
export async function findReplyTargetAuthor(db: D1Database, postId: string, commentId: string): Promise<string | null> {
  const row = await db
    .prepare(
      `SELECT c.author_id FROM wall_comments c LEFT JOIN members s ON c.anonymous = 0 AND s.id = c.author_id
       WHERE c.id = ?1 AND c.post_id = ?2 AND c.deleted_at IS NULL AND c.hidden_at IS NULL AND (c.anonymous = 1 OR s.status = 'active')`,
    )
    .bind(commentId, postId)
    .first<{ author_id: string }>();
  return row?.author_id ?? null;
}

export interface NewWallComment {
  postId: string;
  clientId: string;
  body: string;
  /** Already forced to true on the reader's own post, where the alias is 0. */
  /** 在读者自己的帖子上已强制为 true，此时称呼为 0。 */
  anonymous: boolean;
  replyToCommentId: string | null;
  notices: readonly PlannedWallNotice[];
  now: string;
}

/**
 * created: stored now. existing: this clientId already stored a comment (on `comment.postId`, which the route
 * compares). refused: the post stopped being published, the reader was muted or the comment answered went away
 * between the route's checks and the insert.
 * created：本次保存。existing：这个 clientId 已经保存过评论（其帖子为 `comment.postId`，由接口比较）。
 * refused：在接口检查与写入之间，帖子不再上墙、读者被禁言或被回复的评论已不存在。
 */
export type InsertWallCommentResult = { status: 'created' | 'existing'; comment: WallCommentRecord; commentCount: number } | { status: 'refused' };

/**
 * Stores a comment in one batch: a new anonymous commenter first gets the next alias of the post (INSERT OR IGNORE
 * keeps an existing one; the post's author is always 0), then the comment takes the reader's alias, and each planned
 * notice is written only if the comment was; the post's comment count is read last. Every statement repeats the guards.
 * 在一个批次中保存评论：新的匿名评论者先得到这条帖子的下一个称呼（INSERT OR IGNORE 保留已有的称呼；帖子作者始终为 0），然后评论使用读者的称呼，
 * 每条计划中的消息只在评论写入后才写入；最后读取帖子的评论数。每条语句都重复了这些检查。
 */
export async function insertWallComment(db: D1Database, readerId: string, comment: NewWallComment): Promise<InsertWallCommentResult> {
  const id = randomId('wcm');
  // Shared by the alias and the comment inserts: ?1 reader, ?2 post, ?4 now, ?5 the comment answered.
  // 称呼和评论两条写入共用：?1 读者，?2 帖子，?4 当前时间，?5 被回复的评论。
  const guard = `${PUBLISHED('?2')} AND NOT ${wallMutedSql('?1', '?4')}
    AND (?5 IS NULL OR EXISTS (SELECT 1 FROM wall_comments WHERE id = ?5 AND post_id = ?2 AND deleted_at IS NULL AND hidden_at IS NULL))`;
  const statements: D1PreparedStatement[] = [];
  if (comment.anonymous) {
    statements.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO wall_aliases (post_id, member_id, alias)
           SELECT ?2, ?1, CASE WHEN EXISTS (SELECT 1 FROM wall_posts WHERE id = ?2 AND author_id = ?1) THEN 0
             ELSE (SELECT COALESCE(MAX(alias), 0) + 1 FROM wall_aliases WHERE post_id = ?2) END
           WHERE ${guard}`,
        )
        .bind(readerId, comment.postId, id, comment.now, comment.replyToCommentId),
    );
  }
  statements.push(
    db
      .prepare(
        `INSERT INTO wall_comments (id, post_id, author_id, client_id, anonymous, alias, reply_to_comment_id, body, created_at)
         SELECT ?3, ?2, ?1, ?6, ?7, CASE WHEN ?7 = 1 THEN (SELECT alias FROM wall_aliases WHERE post_id = ?2 AND member_id = ?1) END, ?5, ?8, ?4
         WHERE ${guard}
         ON CONFLICT (author_id, client_id) DO NOTHING`,
      )
      .bind(readerId, comment.postId, id, comment.now, comment.replyToCommentId, comment.clientId, comment.anonymous ? 1 : 0, comment.body),
  );
  for (const notice of comment.notices) {
    statements.push(
      db
        .prepare(
          `INSERT INTO wall_notices (id, recipient_id, kind, post_id, comment_id, created_at)
           SELECT ?1, ?2, ?3, ?4, ?5, ?6 WHERE EXISTS (SELECT 1 FROM wall_comments WHERE id = ?5)`,
        )
        .bind(randomId('wnt'), notice.recipientId, notice.kind, comment.postId, id, comment.now),
    );
  }
  statements.push(
    db.prepare(`SELECT ${WALL_COMMENT_COLUMNS} ${WALL_COMMENT_JOINS} WHERE c.author_id = ?1 AND c.client_id = ?2`).bind(readerId, comment.clientId),
    commentCountStatement(db, comment.postId),
  );
  const results = await db.batch(statements);
  const row = results[results.length - 2]?.results[0] as WallCommentRow | undefined;
  const record = row ? toWallCommentRecord(row) : null;
  if (!record) return { status: 'refused' };
  return { status: record.id === id ? 'created' : 'existing', comment: record, commentCount: commentCountOf(results[results.length - 1]) };
}

/**
 * Deletes a comment (soft) with its comment and reply notices in one batch, and reads the post's comment count
 * afterwards. Returns that count, or null when it was already deleted.
 * 在一个批次中软删除一条评论及其评论和回复消息，并读取之后帖子的评论数。返回这个数量；已删除时返回 null。
 */
export async function deleteWallComment(db: D1Database, commentId: string, postId: string, now: string): Promise<number | null> {
  const results = await db.batch([
    db.prepare('UPDATE wall_comments SET deleted_at = ?2 WHERE id = ?1 AND deleted_at IS NULL').bind(commentId, now),
    db.prepare("DELETE FROM wall_notices WHERE comment_id = ?1 AND kind IN ('comment', 'reply')").bind(commentId),
    commentCountStatement(db, postId),
  ]);
  if (Number(results[0]?.meta.changes ?? 0) === 0) return null;
  return commentCountOf(results[2]);
}

/** A report target as the report route resolved it. authorId is server-only. */
/** 投诉接口解析出的投诉目标。authorId 只在服务端使用。 */
export interface WallReportTarget {
  targetType: WallTargetType;
  targetId: string;
  postId: string;
  body: string;
}

/** Whether the reader already has an open report on this target. */
/** 读者是否已对这个目标有未处理的投诉。 */
export async function hasOpenWallReport(db: D1Database, readerId: string, targetType: WallTargetType, targetId: string): Promise<boolean> {
  const row = await db
    .prepare("SELECT 1 AS found FROM wall_reports WHERE reporter_id = ?1 AND target_type = ?2 AND target_id = ?3 AND status = 'open'")
    .bind(readerId, targetType, targetId)
    .first<{ found: number }>();
  return Boolean(row);
}

/** Reports the reader filed since `since`, for the daily cap. */
/** 读者自 `since` 以来提交的投诉数，用于每日上限。 */
export async function countWallReportsSince(db: D1Database, readerId: string, since: string): Promise<number> {
  const row = await db.prepare('SELECT COUNT(*) AS n FROM wall_reports WHERE reporter_id = ?1 AND created_at > ?2').bind(readerId, since).first<{ n: number }>();
  return Number(row?.n ?? 0);
}

/**
 * filed: the report is stored (or the reader already had one open). limited: the daily cap was reached in between.
 * refused: the item stopped being reportable in between (deleted, hidden, or its post taken down), so the route
 * answers the same 404 as for an item the reader cannot see. autoHidden: this report hid the item, so the route can
 * tell nobody but the author.
 * filed：投诉已保存（或读者已有一条未处理的投诉）。limited：期间达到了每日上限。refused：期间内容已不可投诉（被删除、被隐藏，
 * 或所在帖子被撤下），接口因此回答与读者看不到的内容相同的 404。autoHidden：这次投诉让内容被自动隐藏，接口因此除作者外不告诉任何人。
 */
export type InsertWallReportResult = { status: 'filed'; autoHidden: boolean } | { status: 'limited' } | { status: 'refused' };

/**
 * Whether item `id` (a SQL placeholder) can still be reported. The route checked it, but the post may be deleted or
 * hidden, or the comment deleted or hidden, before the batch runs. A post must be published and not deleted; a comment
 * must be shown (WALL_COMMENT_SHOWN), not hidden, and on such a post. The report and the automatic hide both repeat
 * it, so nothing is filed or hidden, and nobody is notified, for content no member can see any more.
 * 内容 `id`（SQL 占位符）是否仍可被投诉。接口已经检查过，但在批次执行之前，帖子可能已被删除或隐藏，评论也可能已被删除或隐藏。
 * 帖子必须已上墙且未删除；评论必须仍在显示（WALL_COMMENT_SHOWN）、未隐藏，且所在帖子满足同样的条件。投诉和自动隐藏都重复这一检查，
 * 因此不会为已经没有成员能看到的内容提交投诉、执行隐藏或发出通知。
 */
function reportableSql(targetType: WallTargetType, id: string): string {
  if (targetType === 'post') return PUBLISHED(id);
  return `EXISTS (SELECT 1 FROM wall_comments c LEFT JOIN members s ON c.anonymous = 0 AND s.id = c.author_id
    WHERE c.id = ${id} AND c.hidden_at IS NULL AND ${WALL_COMMENT_SHOWN} AND ${PUBLISHED('c.post_id')})`;
}

/**
 * Files a report and, in the same batch, hides the item automatically once WALL_AUTO_HIDE_REPORTS distinct members
 * have open reports on it. Both are guarded by reportableSql. The auto_hide log row (actor and reason NULL) is the
 * guard of the hide: it is written only while the item is still reportable and the threshold is met, and the hidden
 * notice to the author (read from the item inside SQL) and the hide itself follow only if it was, so it fires once.
 * No person acted, so nothing stores a reason: the item and the notice are marked auto_hidden instead, which the
 * responses send as `auto`. A post hidden this way is also unpinned.
 * 提交投诉，并在同一批次中，当 WALL_AUTO_HIDE_REPORTS 位不同成员对内容有未处理投诉时自动隐藏它。两者都受 reportableSql 保护。
 * auto_hide 记录（actor 和 reason 为 NULL）是隐藏的保护条件：只有内容仍可投诉且达到阈值时才写入；之后给作者的 hidden 消息
 * （收件人在 SQL 中从内容读取）和隐藏本身都只在它写入后执行，因此只触发一次。没有人执行操作，所以不保存理由：内容和消息改为标记
 * auto_hidden，响应中以 `auto` 发出。以这种方式隐藏的帖子也会取消置顶。
 */
export async function insertWallReport(
  db: D1Database,
  readerId: string,
  target: WallReportTarget,
  report: { reason: WallReportReason; note: string | null },
  now: string,
  since: string,
): Promise<InsertWallReportResult> {
  const reportId = randomId('wrp');
  const actionId = randomId('wac');
  const noticeId = randomId('wnt');
  const excerpt = wallExcerpt(target.body);
  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT INTO wall_reports (id, reporter_id, target_type, target_id, post_id, reason, note, snapshot, status, created_at)
         SELECT ?2, ?1, ?3, ?4, ?5, ?6, ?7, ?8, 'open', ?9
         WHERE ${reportableSql(target.targetType, '?4')}
           AND (SELECT COUNT(*) FROM wall_reports WHERE reporter_id = ?1 AND created_at > ?10) < ?11
         ON CONFLICT DO NOTHING`,
      )
      .bind(readerId, reportId, target.targetType, target.targetId, target.postId, report.reason, report.note, target.body, now, since, WALL_DAILY_REPORTS),
  ];
  const openCount = `(SELECT COUNT(*) FROM wall_reports WHERE target_type = ?2 AND target_id = ?3 AND status = 'open') >= ?4`;
  const logged = 'EXISTS (SELECT 1 FROM wall_actions WHERE id = ?1)';
  if (target.targetType === 'post') {
    statements.push(
      db
        .prepare(
          `INSERT INTO wall_actions (id, actor_id, action, target_type, target_id, post_id, excerpt, reason, created_at)
           SELECT ?1, NULL, 'auto_hide', ?2, p.id, p.id, ?5, NULL, ?6 FROM wall_posts p
           WHERE p.id = ?3 AND ${reportableSql('post', '?3')} AND ${openCount}`,
        )
        .bind(actionId, 'post', target.targetId, WALL_AUTO_HIDE_REPORTS, excerpt, now),
      db
        .prepare(
          `INSERT INTO wall_notices (id, recipient_id, kind, post_id, auto_hidden, created_at)
           SELECT ?2, p.author_id, 'hidden', p.id, 1, ?4 FROM wall_posts p WHERE p.id = ?3 AND ${logged}`,
        )
        .bind(actionId, noticeId, target.targetId, now),
      db
        .prepare(
          `UPDATE wall_posts SET status = 'hidden', auto_hidden = 1, moderated_at = ?3, moderated_by = NULL, moderation_reason = NULL,
             pinned_at = NULL, pinned_by = NULL
           WHERE id = ?2 AND ${logged}`,
        )
        .bind(actionId, target.targetId, now),
    );
  } else {
    statements.push(
      db
        .prepare(
          `INSERT INTO wall_actions (id, actor_id, action, target_type, target_id, post_id, excerpt, reason, created_at)
           SELECT ?1, NULL, 'auto_hide', ?2, x.id, x.post_id, ?5, NULL, ?6 FROM wall_comments x
           WHERE x.id = ?3 AND ${reportableSql('comment', '?3')} AND ${openCount}`,
        )
        .bind(actionId, 'comment', target.targetId, WALL_AUTO_HIDE_REPORTS, excerpt, now),
      db
        .prepare(
          `INSERT INTO wall_notices (id, recipient_id, kind, post_id, comment_id, auto_hidden, created_at)
           SELECT ?2, c.author_id, 'hidden', c.post_id, c.id, 1, ?4 FROM wall_comments c WHERE c.id = ?3 AND ${logged}`,
        )
        .bind(actionId, noticeId, target.targetId, now),
      db
        .prepare(`UPDATE wall_comments SET hidden_at = ?3, hidden_by = NULL, hidden_reason = NULL, auto_hidden = 1 WHERE id = ?2 AND ${logged}`)
        .bind(actionId, target.targetId, now),
    );
  }
  statements.push(
    db
      .prepare(
        `SELECT EXISTS (SELECT 1 FROM wall_reports WHERE reporter_id = ?1 AND target_type = ?2 AND target_id = ?3 AND status = 'open') AS filed,
           EXISTS (SELECT 1 FROM wall_actions WHERE id = ?4) AS hidden,
           ${reportableSql(target.targetType, '?3')} AS reportable`,
      )
      .bind(readerId, target.targetType, target.targetId, actionId),
  );
  const results = await db.batch(statements);
  const row = results[results.length - 1]?.results[0] as { filed: number; hidden: number; reportable: number } | undefined;
  if (Number(row?.filed ?? 0) === 1) return { status: 'filed', autoHidden: Number(row?.hidden ?? 0) === 1 };
  return Number(row?.reportable ?? 0) === 1 ? { status: 'limited' } : { status: 'refused' };
}
