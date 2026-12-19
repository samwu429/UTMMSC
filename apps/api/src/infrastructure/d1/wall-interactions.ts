import {
  isUrgentWallReport,
  WALL_AUTO_HIDE_REPORTS,
  WALL_COMMENTS_PER_HOUR,
  WALL_DAILY_REPORTS,
  WALL_URGENT_HIDES_PER_DAY,
  wallExcerpt,
  type WallReportReason,
  type WallTargetType,
} from '@utmmsc/shared';
import { randomId } from '../../domain/crypto/encoding';
import { WALL_REPORT_CLEARING_ACTIONS, wallReporterJoinedBy } from '../../domain/wall/moderation';
import type { PlannedWallNotice } from '../../domain/wall/notices';
import type { WallCommentRecord } from '../../domain/wall/shape';
import {
  commentCountOf,
  commentCountStatement,
  toWallCommentRecord,
  WALL_COMMENT_COLUMNS,
  WALL_COMMENT_JOINS,
  WALL_COMMENT_SHOWN,
  WALL_POST_PUBLIC,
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

/** Post `post` is on the wall for everyone (WALL_POST_PUBLIC: published, not deleted, a signed one by an active author). */
/** 帖子 `post` 对所有人都在墙上（WALL_POST_PUBLIC：已上墙、未删除，实名帖的作者仍在用）。 */
const PUBLISHED = (post: string) => `EXISTS (SELECT 1 FROM wall_posts p WHERE p.id = ${post} AND ${WALL_POST_PUBLIC})`;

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

/** Comments the member wrote since `since`, deleted ones included, for WALL_COMMENTS_PER_HOUR. */
/** 成员自 `since` 以来写的评论数（包括已删除的），用于 WALL_COMMENTS_PER_HOUR。 */
export async function countWallCommentsSince(db: D1Database, readerId: string, since: string): Promise<number> {
  const row = await db.prepare('SELECT COUNT(*) AS n FROM wall_comments WHERE author_id = ?1 AND created_at > ?2').bind(readerId, since).first<{ n: number }>();
  return Number(row?.n ?? 0);
}

export interface NewWallComment {
  postId: string;
  clientId: string;
  body: string;
  /**
   * Already forced on the reader's own post: true on an anonymous post, where the alias is 0, false on a signed one.
   * 在读者自己的帖子上已强制决定：匿名帖为 true，此时称呼为 0；实名帖为 false。
   */
  anonymous: boolean;
  replyToCommentId: string | null;
  notices: readonly PlannedWallNotice[];
  now: string;
  /** The start of the hour WALL_COMMENTS_PER_HOUR counts. */
  /** WALL_COMMENTS_PER_HOUR 统计的一小时的起点。 */
  hourAgo: string;
}

/**
 * created: stored now. existing: this clientId already stored a comment (on `comment.postId`, which the route
 * compares). refused: the post stopped being published, the reader was muted, reached WALL_COMMENTS_PER_HOUR or the
 * comment answered went away between the route's checks and the insert.
 * created：本次保存。existing：这个 clientId 已经保存过评论（其帖子为 `comment.postId`，由接口比较）。
 * refused：在接口检查与写入之间，帖子不再上墙、读者被禁言、达到 WALL_COMMENTS_PER_HOUR 或被回复的评论已不存在。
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
  // Shared by the alias and the comment inserts: ?1 reader, ?2 post, ?4 now, ?5 the comment answered, ?9 an hour ago,
  // ?10 the hourly cap. Both statements bind all ten.
  // 称呼和评论两条写入共用：?1 读者，?2 帖子，?4 当前时间，?5 被回复的评论，?9 一小时前，?10 每小时上限。两条语句都绑定全部十个参数。
  const guard = `${PUBLISHED('?2')} AND NOT ${wallMutedSql('?1', '?4')}
    AND (?5 IS NULL OR EXISTS (SELECT 1 FROM wall_comments WHERE id = ?5 AND post_id = ?2 AND deleted_at IS NULL AND hidden_at IS NULL))
    AND (SELECT COUNT(*) FROM wall_comments WHERE author_id = ?1 AND created_at > ?9) < ?10`;
  const values = [
    readerId,
    comment.postId,
    id,
    comment.now,
    comment.replyToCommentId,
    comment.clientId,
    comment.anonymous ? 1 : 0,
    comment.body,
    comment.hourAgo,
    WALL_COMMENTS_PER_HOUR,
  ];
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
        .bind(...values),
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
      .bind(...values),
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
 * hidden, or the comment deleted or hidden, before the batch runs. A post must be on the wall for everyone
 * (WALL_POST_PUBLIC); a comment must be shown (WALL_COMMENT_SHOWN), not hidden, and on such a post. The report and the
 * automatic hide both repeat it, so nothing is filed or hidden, and nobody is notified, for content no member can see
 * any more.
 * 内容 `id`（SQL 占位符）是否仍可被投诉。接口已经检查过，但在批次执行之前，帖子可能已被删除或隐藏，评论也可能已被删除或隐藏。
 * 帖子必须对所有人都在墙上（WALL_POST_PUBLIC）；评论必须仍在显示（WALL_COMMENT_SHOWN）、未隐藏，且所在帖子满足同样的条件。投诉和自动隐藏都重复这一检查，
 * 因此不会为已经没有成员能看到的内容提交投诉、执行隐藏或发出通知。
 */
function reportableSql(targetType: WallTargetType, id: string): string {
  if (targetType === 'post') return PUBLISHED(id);
  return `EXISTS (SELECT 1 FROM wall_comments c LEFT JOIN members s ON c.anonymous = 0 AND s.id = c.author_id
    WHERE c.id = ${id} AND c.hidden_at IS NULL AND ${WALL_COMMENT_SHOWN} AND ${PUBLISHED('c.post_id')})`;
}

/**
 * The two ways a report hides its item, as SQL over the parameters of the auto_hide inserts: ?1 the action id, ?2 the
 * target type, ?3 the target id, ?4 the reporter, ?7 the report just filed, ?8 the latest join time that counts
 * (wallReporterJoinedBy), ?9 a day ago, ?10 the cap of the branch. Both need the report to have been filed by this
 * batch. They are shouldAutoHide written in SQL, branch for branch; the SQL tests hold the two together.
 * 投诉隐藏内容的两种方式，以自动隐藏写入语句的参数写成 SQL：?1 记录 id，?2 目标类型，?3 目标 id，?4 投诉人，?7 刚提交的投诉，
 * ?8 计入所需的最晚加入时间（wallReporterJoinedBy），?9 一天前，?10 该分支的上限。两者都要求投诉已由本批次提交。
 * 它们是逐个分支用 SQL 写出的 shouldAutoHide；SQL 测试确保两者一致。
 */
const FILED = 'EXISTS (SELECT 1 FROM wall_reports WHERE id = ?7)';
/**
 * urgent: the reporter counts (joined by ?8), fewer than ?10 (WALL_URGENT_HIDES_PER_DAY) of their reports hid an item
 * on their own since ?9, and no earlier report of theirs on this item was dismissed.
 * urgent：投诉人计入（在 ?8 之前加入），其投诉自 ?9 以来单独隐藏的内容少于 ?10（WALL_URGENT_HIDES_PER_DAY）条，且其此前对这条内容的投诉没有被驳回过。
 */
const URGENT_HIDE = `${FILED}
  AND EXISTS (SELECT 1 FROM members WHERE id = ?4 AND created_at <= ?8)
  AND (SELECT COUNT(*) FROM wall_reports WHERE reporter_id = ?4 AND triggered_hide = 1 AND created_at > ?9) < ?10
  AND NOT EXISTS (SELECT 1 FROM wall_reports WHERE reporter_id = ?4 AND target_type = ?2 AND target_id = ?3 AND status = 'dismissed')`;
/**
 * reports: the urgent branch did not already log ?1, at least ?10 (WALL_AUTO_HIDE_REPORTS) members who count have open
 * reports on the item (one each, by the wall_reports_open index), and no moderator cleared it of reports
 * (WALL_REPORT_CLEARING_ACTIONS: an approval before it was published does not count).
 * reports：urgent 分支尚未写入 ?1，至少 ?10（WALL_AUTO_HIDE_REPORTS）位计入的成员对该内容有未处理投诉（wall_reports_open 索引保证每人一条），
 * 且没有管理员处理过它的投诉（WALL_REPORT_CLEARING_ACTIONS：发布前的审核通过不算）。
 */
const REPORTS_HIDE = `${FILED}
  AND NOT EXISTS (SELECT 1 FROM wall_actions WHERE id = ?1)
  AND (SELECT COUNT(*) FROM wall_reports r JOIN members rm ON rm.id = r.reporter_id
    WHERE r.target_type = ?2 AND r.target_id = ?3 AND r.status = 'open' AND rm.created_at <= ?8) >= ?10
  AND NOT EXISTS (SELECT 1 FROM wall_actions WHERE target_type = ?2 AND target_id = ?3
    AND action IN (${WALL_REPORT_CLEARING_ACTIONS.map((action) => `'${action}'`).join(', ')}))`;

/**
 * Files a report and, in the same batch, hides the item automatically when shouldAutoHide says so: at once for an
 * urgent reason (and then marks this report triggered_hide, which the reporter's daily cap counts), or once
 * WALL_AUTO_HIDE_REPORTS members who joined at least WALL_REPORTER_MIN_DAYS ago have open reports on an item no
 * moderator cleared. A report from a newer member is filed all the same; it just never hides anything. Everything is
 * guarded by reportableSql. The auto_hide log row (actor and reason NULL) is the guard of the hide: the urgent branch
 * tries first, the reports branch only while that one wrote nothing, and the hidden notice to the author (read from
 * the item inside SQL) and the hide itself follow only if one of them did, so it fires once. No person acted, so
 * nothing stores a reason: the item and the notice are marked auto_hidden instead, which the responses send as
 * `auto`. A post hidden this way is also unpinned.
 * 提交投诉，并在同一批次中按 shouldAutoHide 的判断自动隐藏内容：紧急原因立即隐藏（并把这条投诉标记为 triggered_hide，计入投诉人的每日上限），
 * 或者当 WALL_AUTO_HIDE_REPORTS 位加入满 WALL_REPORTER_MIN_DAYS 天的成员对一条管理员未处理过的内容有未处理投诉时隐藏。较新成员的投诉同样会被提交，
 * 只是从不隐藏任何内容。所有操作都受 reportableSql 保护。auto_hide 记录（actor 和 reason 为 NULL）是隐藏的保护条件：先尝试 urgent 分支，
 * 只有它没有写入时才尝试 reports 分支；之后给作者的 hidden 消息（收件人在 SQL 中从内容读取）和隐藏本身都只在其中之一写入后执行，因此只触发一次。
 * 没有人执行操作，所以不保存理由：内容和消息改为标记 auto_hidden，响应中以 `auto` 发出。以这种方式隐藏的帖子也会取消置顶。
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
  const joinedBy = wallReporterJoinedBy(new Date(now));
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
  // The log row of the hide, written only WHERE `guard` holds; ?1..?10 as URGENT_HIDE and REPORTS_HIDE describe.
  // 隐藏的记录，只在 `guard` 成立时写入；?1..?10 的含义见 URGENT_HIDE 和 REPORTS_HIDE。
  const hideLog = (guard: string, cap: number) => {
    const sql =
      target.targetType === 'post'
        ? `INSERT INTO wall_actions (id, actor_id, action, target_type, target_id, post_id, excerpt, reason, created_at)
           SELECT ?1, NULL, 'auto_hide', ?2, x.id, x.id, ?5, NULL, ?6 FROM wall_posts x
           WHERE x.id = ?3 AND ${reportableSql('post', '?3')} AND ${guard}`
        : `INSERT INTO wall_actions (id, actor_id, action, target_type, target_id, post_id, excerpt, reason, created_at)
           SELECT ?1, NULL, 'auto_hide', ?2, x.id, x.post_id, ?5, NULL, ?6 FROM wall_comments x
           WHERE x.id = ?3 AND ${reportableSql('comment', '?3')} AND ${guard}`;
    return db.prepare(sql).bind(actionId, target.targetType, target.targetId, readerId, excerpt, now, reportId, joinedBy, since, cap);
  };
  const logged = 'EXISTS (SELECT 1 FROM wall_actions WHERE id = ?1)';
  if (isUrgentWallReport(report.reason)) {
    statements.push(
      hideLog(URGENT_HIDE, WALL_URGENT_HIDES_PER_DAY),
      db.prepare(`UPDATE wall_reports SET triggered_hide = 1 WHERE id = ?2 AND ${logged}`).bind(actionId, reportId),
    );
  }
  statements.push(hideLog(REPORTS_HIDE, WALL_AUTO_HIDE_REPORTS));
  if (target.targetType === 'post') {
    statements.push(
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
