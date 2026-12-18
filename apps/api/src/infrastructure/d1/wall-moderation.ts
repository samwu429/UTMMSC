import {
  WALL_ADMIN_PAGE,
  WALL_DAILY_REVEALS,
  WALL_PIN_MAX,
  type Role,
  type WallActionKind,
  type WallPostStatus,
  type WallQueueTab,
  type WallReportReason,
  type WallReviewMode,
  type WallTargetType,
} from '@utmmsc/shared';
import { randomId } from '../../domain/crypto/encoding';
import type { WallCursor } from '../../domain/wall/cursor';
import type {
  WallActionRecord,
  WallCommentRecord,
  WallDecisionFacts,
  WallMuteRecord,
  WallPersonRecord,
  WallPostRecord,
  WallReportRecord,
} from '../../domain/wall/shape';
import {
  toWallCommentRecord,
  toWallPostRecord,
  WALL_COMMENT_COLUMNS,
  WALL_COMMENT_JOINS,
  WALL_PENDING_WHERE,
  WALL_POST_COLUMNS,
  wallHiddenTargetsSql,
  wallReportedTargetsSql,
  WallSqlParams,
  type WallCommentRow,
  type WallPostRow,
} from './wall-sql';

/**
 * Moderation of 表白墙. Each write is one batch led by its wall_actions row, inserted with INSERT ... SELECT ... WHERE
 * <the state the change needs>; every other statement runs only WHERE EXISTS that row, so a repeated or racing request
 * changes nothing twice and the log has exactly one row per change. Rows record the target, an excerpt and the
 * officer, never the author. author_id is read only inside SQL to address a notice or a mute, and by the reveal.
 * 表白墙的管理。每次写入都是一个以 wall_actions 记录开头的批次，记录以 INSERT ... SELECT ... WHERE <所需状态> 写入；
 * 其他语句都只在 WHERE EXISTS 该记录时执行，因此重复或竞争的请求不会重复修改，每次修改在记录中正好一行。记录保存目标、摘要和管理人员，
 * 从不保存作者。author_id 只在 SQL 中用于确定消息或禁言的对象，以及查看作者时读取。
 */

/**
 * An item as moderation sees it before acting. authorId is server-only: it decides `own` and, for a reveal, nothing
 * else. signedAuthorRole is the real role of a signed comment's signer, for the tier rule; null for anonymous items.
 * 管理操作前看到的内容。authorId 只在服务端使用：用于判断 `own`，查看作者时也只用于此。signedAuthorRole 是实名评论署名者的真实身份，
 * 用于档位规则；匿名内容为 null。
 */
export interface WallTargetFacts {
  targetType: WallTargetType;
  targetId: string;
  postId: string;
  body: string;
  authorId: string;
  /** A signed comment, whose author everyone already sees; false for every post and anonymous comment. */
  /** 实名评论，所有人都已能看到其作者；所有帖子和匿名评论都为 false。 */
  signed: boolean;
  signedAuthorRole: Role | null;
  /** The item, or a comment's post, was deleted by its author. */
  /** 内容（或评论所在的帖子）已被作者删除。 */
  deleted: boolean;
  /** The post's status, or the status of the post a comment is on. */
  /** 帖子的状态，或评论所在帖子的状态。 */
  postStatus: WallPostStatus;
  /** A hidden post or comment. */
  /** 已隐藏的帖子或评论。 */
  hidden: boolean;
  pinned: boolean;
}

interface TargetRow {
  id: string;
  author_id: string;
  body: string;
  post_id: string;
  post_status: WallPostStatus;
  deleted_at: string | null;
  post_deleted_at: string | null;
  hidden: number;
  pinned: number;
  anonymous: number;
  signer_role: Role | null;
}

/** Reads one post or comment, in any state, deleted included. Null when it never existed. */
/** 读取一条帖子或评论，任何状态（包括已删除）。从未存在时为 null。 */
export async function findWallTarget(db: D1Database, targetType: WallTargetType, targetId: string): Promise<WallTargetFacts | null> {
  const sql =
    targetType === 'post'
      ? `SELECT p.id, p.author_id, p.body, p.id AS post_id, p.status AS post_status, p.deleted_at, NULL AS post_deleted_at,
           p.status = 'hidden' AS hidden, p.pinned_at IS NOT NULL AS pinned, 1 AS anonymous, NULL AS signer_role
         FROM wall_posts p WHERE p.id = ?1`
      : `SELECT c.id, c.author_id, c.body, c.post_id, p.status AS post_status, c.deleted_at, p.deleted_at AS post_deleted_at,
           c.hidden_at IS NOT NULL AS hidden, 0 AS pinned, c.anonymous, s.role AS signer_role
         FROM wall_comments c JOIN wall_posts p ON p.id = c.post_id
         LEFT JOIN members s ON c.anonymous = 0 AND s.id = c.author_id
         WHERE c.id = ?1`;
  const row = await db.prepare(sql).bind(targetId).first<TargetRow>();
  if (!row) return null;
  return {
    targetType,
    targetId: row.id,
    postId: row.post_id,
    body: row.body,
    authorId: row.author_id,
    signed: Number(row.anonymous) === 0,
    signedAuthorRole: Number(row.anonymous) === 1 ? null : row.signer_role,
    deleted: row.deleted_at !== null || row.post_deleted_at !== null,
    postStatus: row.post_status,
    hidden: Number(row.hidden) === 1,
    pinned: Number(row.pinned) === 1,
  };
}

/** One row of the moderation queue before shaping: the post, the comment for a comment item, its open reports. */
/** 管理队列中整理前的一行：帖子、评论类条目的评论，以及其未处理的投诉。 */
export interface WallQueueRecord {
  targetType: WallTargetType;
  post: WallPostRecord;
  comment: WallCommentRecord | null;
  reports: WallReportRecord[];
  muted: boolean;
  /** The cursor this item stands at in its tab. */
  /** 这一项在其标签中的游标位置。 */
  at: string;
}

interface QueueTargetRow {
  target_type: WallTargetType;
  target_id: string;
  at: string;
}

/** The moderator a queue page is for: their id, and the role they view the wall as, for the tier rule. */
/** 队列页面所面向的管理员：其 id，以及其查看表白墙所用的身份（用于档位规则）。 */
export interface WallQueueReader {
  id: string;
  role: Role;
}

/** The targets of one queue page, one more than `limit` so the caller knows there is a next page. */
/** 队列一页的目标，比 `limit` 多取一个，以便调用方得知是否还有下一页。 */
async function queueTargets(db: D1Database, reader: WallQueueReader, tab: WallQueueTab, cursor: WallCursor | null, limit: number): Promise<QueueTargetRow[]> {
  const params = new WallSqlParams(reader.id);
  if (tab === 'pending') {
    const after = cursor ? `AND (p.created_at > ${params.add(cursor.at)} OR (p.created_at = ${params.add(cursor.at)} AND p.id > ${params.add(cursor.id)}))` : '';
    const result = await db
      .prepare(
        `SELECT 'post' AS target_type, p.id AS target_id, p.created_at AS at FROM wall_posts p
         WHERE ${WALL_PENDING_WHERE} ${after}
         ORDER BY p.created_at, p.id LIMIT ${params.add(limit + 1)}`,
      )
      .bind(...params.values)
      .all<QueueTargetRow>();
    return result.results;
  }
  const role = params.add(reader.role);
  const source =
    tab === 'reports' ? `SELECT target_type, target_id, latest_at AS at FROM (${wallReportedTargetsSql(role)})` : wallHiddenTargetsSql(role);
  const after = cursor ? `WHERE (t.at < ${params.add(cursor.at)} OR (t.at = ${params.add(cursor.at)} AND t.target_id < ${params.add(cursor.id)}))` : '';
  const result = await db
    .prepare(`SELECT t.target_type, t.target_id, t.at FROM (${source}) t ${after} ORDER BY t.at DESC, t.target_id DESC LIMIT ${params.add(limit + 1)}`)
    .bind(...params.values)
    .all<QueueTargetRow>();
  return result.results;
}

/**
 * One page of a queue tab for moderator `reader`: pending posts oldest first; targets with open reports, latest
 * report first; hidden posts and comments, newest first. Items the reader wrote, and signed comments whose signer the
 * tier rule puts out of the reader's reach, are left out by the same WHERE the admin summary counts with, so the
 * queue only holds items the reader can act on. Anonymous items are never left out by who wrote them. Reports are
 * read without the reporter.
 * 管理员 `reader` 的某个队列标签的一页：待审核帖子从旧到新；有未处理投诉的目标按最新投诉从新到旧；已隐藏的帖子和评论从新到旧。
 * 读者自己写的内容，以及按档位规则读者无权处理其署名者的实名评论，都按管理概览计数所用的同一 WHERE 排除，因此队列中只有读者能处理的内容。
 * 匿名内容从不因作者是谁而被排除。读取投诉时不含投诉人。
 */
export async function listWallQueue(
  db: D1Database,
  reader: WallQueueReader,
  tab: WallQueueTab,
  cursor: WallCursor | null,
  now: string,
  limit: number = WALL_ADMIN_PAGE,
): Promise<{ items: WallQueueRecord[]; nextCursor: WallCursor | null }> {
  const readerId = reader.id;
  const targets = await queueTargets(db, reader, tab, cursor, limit);
  const page = targets.slice(0, limit);
  const lastTarget = page[page.length - 1];
  const nextCursor = targets.length > limit && lastTarget ? { at: lastTarget.at, id: lastTarget.target_id } : null;
  if (page.length === 0) return { items: [], nextCursor };

  const commentIds = page.filter((target) => target.target_type === 'comment').map((target) => target.target_id);
  const targetIds = page.map((target) => target.target_id);
  const comments = new Map<string, WallCommentRecord>();
  if (commentIds.length > 0) {
    const commentParams = new WallSqlParams();
    const result = await db
      .prepare(`SELECT ${WALL_COMMENT_COLUMNS} ${WALL_COMMENT_JOINS} WHERE c.id IN (${commentParams.list(commentIds)})`)
      .bind(...commentParams.values)
      .all<WallCommentRow>();
    for (const row of result.results) {
      const record = toWallCommentRecord(row);
      if (record) comments.set(record.id, record);
    }
  }
  const postIds = [
    ...new Set(page.map((target) => (target.target_type === 'post' ? target.target_id : comments.get(target.target_id)?.postId)).filter((id): id is string => !!id)),
  ];
  const postParams = new WallSqlParams(readerId);
  const postList = postParams.list(postIds.length > 0 ? postIds : ['']);
  const reportParams = new WallSqlParams();
  const reportList = reportParams.list(targetIds);
  const muteParams = new WallSqlParams();
  const muteList = muteParams.list(targetIds);
  const muteNow = muteParams.add(now);
  const [postResult, reportResult, muteResult] = await db.batch([
    db.prepare(`SELECT ${WALL_POST_COLUMNS} FROM wall_posts p WHERE p.id IN (${postList})`).bind(...postParams.values),
    db.prepare(`SELECT target_type, target_id, reason, note, created_at FROM wall_reports WHERE status = 'open' AND target_id IN (${reportList})`).bind(...reportParams.values),
    db
      .prepare(`SELECT DISTINCT target_type, target_id FROM wall_mutes WHERE target_id IN (${muteList}) AND lifted_at IS NULL AND (until IS NULL OR until > ${muteNow})`)
      .bind(...muteParams.values),
  ]);
  const posts = new Map(((postResult?.results ?? []) as WallPostRow[]).map((row) => [row.id, toWallPostRecord(row)]));
  const reports = new Map<string, WallReportRecord[]>();
  for (const row of (reportResult?.results ?? []) as { target_type: string; target_id: string; reason: WallReportReason; note: string | null; created_at: string }[]) {
    const key = `${row.target_type}:${row.target_id}`;
    const list = reports.get(key) ?? [];
    list.push({ reason: row.reason, note: row.note, createdAt: row.created_at });
    reports.set(key, list);
  }
  const muted = new Set(((muteResult?.results ?? []) as { target_type: string; target_id: string }[]).map((row) => `${row.target_type}:${row.target_id}`));

  const items: WallQueueRecord[] = [];
  for (const target of page) {
    const comment = target.target_type === 'comment' ? comments.get(target.target_id) ?? null : null;
    const post = posts.get(target.target_type === 'post' ? target.target_id : comment?.postId ?? '');
    if (!post || (target.target_type === 'comment' && !comment)) continue;
    const key = `${target.target_type}:${target.target_id}`;
    items.push({ targetType: target.target_type, post, comment, reports: reports.get(key) ?? [], muted: muted.has(key), at: target.at });
  }
  return { items, nextCursor };
}

/** What a guarded change did: done when its log row was written; the item's state afterwards either way. */
/** 带保护的修改的结果：写入了记录即为 done；无论如何都附带修改后的内容状态。 */
export interface WallChange {
  done: boolean;
  /** The post's status, or the status of the post a comment is on. */
  /** 帖子的状态，或评论所在帖子的状态。 */
  postStatus: WallPostStatus | null;
  hidden: boolean;
  pinned: boolean;
}

const LOGGED = (action: string) => `EXISTS (SELECT 1 FROM wall_actions WHERE id = ${action})`;

interface ActionInsert {
  id: string;
  actorId: string | null;
  action: WallActionKind;
  targetType: WallTargetType;
  targetId: string;
  postId: string;
  excerpt: string;
  reason: string | null;
  now: string;
}

/**
 * The log row of a change on a post, written only WHERE `guard` (over wall_posts p) holds. ?1 is the action id.
 * 针对帖子修改的记录，只在 `guard`（基于 wall_posts p）成立时写入。?1 是记录 id。
 */
function postAction(db: D1Database, action: ActionInsert, guard: string, extra: unknown[] = []): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO wall_actions (id, actor_id, action, target_type, target_id, post_id, excerpt, reason, created_at)
       SELECT ?1, ?2, ?3, 'post', p.id, p.id, ?5, ?6, ?7 FROM wall_posts p WHERE p.id = ?4 AND ${guard}`,
    )
    .bind(action.id, action.actorId, action.action, action.targetId, action.excerpt, action.reason, action.now, ...extra);
}

/** The same for a comment, WHERE `guard` over wall_comments c holds. */
/** 针对评论的同类记录，在 `guard`（基于 wall_comments c）成立时写入。 */
function commentAction(db: D1Database, action: ActionInsert, guard: string): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO wall_actions (id, actor_id, action, target_type, target_id, post_id, excerpt, reason, created_at)
       SELECT ?1, ?2, ?3, 'comment', c.id, c.post_id, ?5, ?6, ?7 FROM wall_comments c WHERE c.id = ?4 AND ${guard}`,
    )
    .bind(action.id, action.actorId, action.action, action.targetId, action.excerpt, action.reason, action.now);
}

/** A notice to the author of the item, read inside SQL, written only if the change was logged and `when` holds. */
/** 发给内容作者的消息；作者在 SQL 中读取，只在修改已记录且 `when` 成立时写入。 */
function authorNotice(
  db: D1Database,
  actionId: string,
  target: { targetType: WallTargetType; targetId: string },
  kind: 'approved' | 'rejected' | 'hidden' | 'restored',
  text: string | null,
  now: string,
  when = '1 = 1',
): D1PreparedStatement {
  const sql =
    target.targetType === 'post'
      ? `INSERT INTO wall_notices (id, recipient_id, kind, post_id, text, created_at)
         SELECT ?2, p.author_id, ?4, p.id, ?5, ?6 FROM wall_posts p WHERE p.id = ?3 AND ${LOGGED('?1')} AND ${when}`
      : `INSERT INTO wall_notices (id, recipient_id, kind, post_id, comment_id, text, created_at)
         SELECT ?2, c.author_id, ?4, c.post_id, c.id, ?5, ?6 FROM wall_comments c WHERE c.id = ?3 AND ${LOGGED('?1')} AND ${when}`;
  return db.prepare(sql).bind(actionId, randomId('wnt'), target.targetId, kind, text, now);
}

/** Resolves the open reports on an item as upheld or dismissed, only if the change was logged. */
/** 只在修改已记录时，把内容的未处理投诉处理为成立或驳回。 */
function resolveReports(db: D1Database, actionId: string, target: { targetType: WallTargetType; targetId: string }, status: 'upheld' | 'dismissed', actorId: string, now: string) {
  return db
    .prepare(
      `UPDATE wall_reports SET status = ?4, resolved_by = ?5, resolved_at = ?6
       WHERE target_type = ?2 AND target_id = ?3 AND status = 'open' AND ${LOGGED('?1')}`,
    )
    .bind(actionId, target.targetType, target.targetId, status, actorId, now);
}

function stateStatement(db: D1Database, target: { targetType: WallTargetType; targetId: string }, actionId: string): D1PreparedStatement {
  const sql =
    target.targetType === 'post'
      ? `SELECT p.status AS post_status, p.status = 'hidden' AS hidden, p.pinned_at IS NOT NULL AS pinned, ${LOGGED('?2')} AS done
         FROM wall_posts p WHERE p.id = ?1`
      : `SELECT p.status AS post_status, c.hidden_at IS NOT NULL AS hidden, 0 AS pinned, ${LOGGED('?2')} AS done
         FROM wall_comments c JOIN wall_posts p ON p.id = c.post_id WHERE c.id = ?1`;
  return db.prepare(sql).bind(target.targetId, actionId);
}

async function runChange(db: D1Database, statements: D1PreparedStatement[], state: D1PreparedStatement): Promise<WallChange> {
  const results = await db.batch([...statements, state]);
  const row = results[results.length - 1]?.results[0] as { post_status: WallPostStatus; hidden: number; pinned: number; done: number } | undefined;
  return { done: Number(row?.done ?? 0) === 1, postStatus: row?.post_status ?? null, hidden: Number(row?.hidden ?? 0) === 1, pinned: Number(row?.pinned ?? 0) === 1 };
}

/** The officer, the item and the reason of one change. */
/** 一次修改的管理人员、内容和理由。 */
export interface WallChangeInput {
  actorId: string;
  target: WallTargetFacts;
  excerpt: string;
  reason: string | null;
  now: string;
}

function actionOf(input: WallChangeInput, action: WallActionKind): ActionInsert {
  return {
    id: randomId('wac'),
    actorId: input.actorId,
    action,
    targetType: input.target.targetType,
    targetId: input.target.targetId,
    postId: input.target.postId,
    excerpt: input.excerpt,
    reason: input.reason,
    now: input.now,
  };
}

/** pending -> published, with published_at now and an approved notice. */
/** 待审核 -> 已上墙，published_at 为当前时间，并发出 approved 消息。 */
export function approveWallPost(db: D1Database, input: WallChangeInput): Promise<WallChange> {
  const action = actionOf(input, 'approve_post');
  return runChange(
    db,
    [
      postAction(db, action, "p.status = 'pending' AND p.deleted_at IS NULL"),
      authorNotice(db, action.id, input.target, 'approved', null, input.now),
      db
        .prepare(
          `UPDATE wall_posts SET status = 'published', hold_reason = NULL, published_at = ?3, moderated_at = ?3, moderated_by = ?4, moderation_reason = NULL
           WHERE id = ?2 AND ${LOGGED('?1')}`,
        )
        .bind(action.id, input.target.targetId, input.now, input.actorId),
    ],
    stateStatement(db, input.target, action.id),
  );
}

/** pending -> rejected, with a rejected notice carrying the reason. */
/** 待审核 -> 未通过，并发出带理由的 rejected 消息。 */
export function rejectWallPost(db: D1Database, input: WallChangeInput): Promise<WallChange> {
  const action = actionOf(input, 'reject_post');
  return runChange(
    db,
    [
      postAction(db, action, "p.status = 'pending' AND p.deleted_at IS NULL"),
      authorNotice(db, action.id, input.target, 'rejected', input.reason, input.now),
      db
        .prepare(`UPDATE wall_posts SET status = 'rejected', moderated_at = ?3, moderated_by = ?4, moderation_reason = ?5 WHERE id = ?2 AND ${LOGGED('?1')}`)
        .bind(action.id, input.target.targetId, input.now, input.actorId, input.reason),
    ],
    stateStatement(db, input.target, action.id),
  );
}

/**
 * published -> hidden, or an automatic hide confirmed by a person: open reports are upheld, the post is unpinned, and
 * the author is told only when it was still on the wall (an automatic hide already told them). The moderator's reason
 * replaces the automatic hide (auto_hidden back to 0), so the author then sees a person's decision, not `auto`.
 * 已上墙 -> 已隐藏，或由人工确认自动隐藏：未处理的投诉处理为成立，取消置顶；只有帖子此前仍在墙上时才通知作者（自动隐藏时已经通知过）。
 * 管理员的理由取代自动隐藏（auto_hidden 恢复为 0），因此作者之后看到的是人工的处理结果，而不是 `auto`。
 */
export function hideWallPost(db: D1Database, input: WallChangeInput): Promise<WallChange> {
  const action = actionOf(input, 'hide_post');
  return runChange(
    db,
    [
      postAction(db, action, "p.deleted_at IS NULL AND (p.status = 'published' OR (p.status = 'hidden' AND p.auto_hidden = 1))"),
      authorNotice(db, action.id, input.target, 'hidden', input.reason, input.now, `p.status = 'published'`),
      resolveReports(db, action.id, input.target, 'upheld', input.actorId, input.now),
      db
        .prepare(
          `UPDATE wall_posts SET status = 'hidden', auto_hidden = 0, moderated_at = ?3, moderated_by = ?4, moderation_reason = ?5, pinned_at = NULL, pinned_by = NULL
           WHERE id = ?2 AND ${LOGGED('?1')}`,
        )
        .bind(action.id, input.target.targetId, input.now, input.actorId, input.reason),
    ],
    stateStatement(db, input.target, action.id),
  );
}

/**
 * hidden -> published with a restored notice. Upheld reports stay upheld; reports still open (an automatic hide) are
 * dismissed, since a person judged the post fine and the next report must not hide it again at once.
 * 已隐藏 -> 已上墙，并发出 restored 消息。已成立的投诉保持成立；仍未处理的投诉（自动隐藏时）处理为驳回，因为已由人工判断帖子没有问题，
 * 下一条投诉不应立刻再次隐藏它。
 */
export function restoreWallPost(db: D1Database, input: WallChangeInput): Promise<WallChange> {
  const action = actionOf(input, 'restore_post');
  return runChange(
    db,
    [
      postAction(db, action, "p.status = 'hidden' AND p.deleted_at IS NULL"),
      authorNotice(db, action.id, input.target, 'restored', null, input.now),
      resolveReports(db, action.id, input.target, 'dismissed', input.actorId, input.now),
      db
        .prepare(
          `UPDATE wall_posts SET status = 'published', auto_hidden = 0, published_at = COALESCE(published_at, ?3), moderated_at = ?3, moderated_by = ?4,
             moderation_reason = NULL
           WHERE id = ?2 AND ${LOGGED('?1')}`,
        )
        .bind(action.id, input.target.targetId, input.now, input.actorId),
    ],
    stateStatement(db, input.target, action.id),
  );
}

/** Pins a published post while fewer than WALL_PIN_MAX are pinned. */
/** 在置顶数少于 WALL_PIN_MAX 时置顶一条已上墙的帖子。 */
export function pinWallPost(db: D1Database, input: WallChangeInput): Promise<WallChange> {
  const action = actionOf(input, 'pin_post');
  return runChange(
    db,
    [
      postAction(
        db,
        action,
        `p.status = 'published' AND p.deleted_at IS NULL AND p.pinned_at IS NULL
         AND (SELECT COUNT(*) FROM wall_posts WHERE pinned_at IS NOT NULL AND status = 'published' AND deleted_at IS NULL) < ?8`,
        [WALL_PIN_MAX],
      ),
      db.prepare(`UPDATE wall_posts SET pinned_at = ?3, pinned_by = ?4 WHERE id = ?2 AND ${LOGGED('?1')}`).bind(action.id, input.target.targetId, input.now, input.actorId),
    ],
    stateStatement(db, input.target, action.id),
  );
}

export function unpinWallPost(db: D1Database, input: WallChangeInput): Promise<WallChange> {
  const action = actionOf(input, 'unpin_post');
  return runChange(
    db,
    [
      postAction(db, action, 'p.pinned_at IS NOT NULL'),
      db.prepare(`UPDATE wall_posts SET pinned_at = NULL, pinned_by = NULL WHERE id = ?2 AND ${LOGGED('?1')}`).bind(action.id, input.target.targetId),
    ],
    stateStatement(db, input.target, action.id),
  );
}

/**
 * A shown comment -> hidden, or an automatic hide confirmed: like hideWallPost. The moderator's reason replaces the
 * automatic hide (auto_hidden back to 0), so the author and the queue then see a person's decision.
 * 显示中的评论 -> 已隐藏，或确认自动隐藏：与 hideWallPost 相同。管理员的理由取代自动隐藏（auto_hidden 恢复为 0），
 * 因此作者和审核队列之后看到的是人工的处理结果。
 */
export function hideWallComment(db: D1Database, input: WallChangeInput): Promise<WallChange> {
  const action = actionOf(input, 'hide_comment');
  return runChange(
    db,
    [
      commentAction(db, action, 'c.deleted_at IS NULL AND (c.hidden_at IS NULL OR c.auto_hidden = 1)'),
      authorNotice(db, action.id, input.target, 'hidden', input.reason, input.now, 'c.hidden_at IS NULL'),
      resolveReports(db, action.id, input.target, 'upheld', input.actorId, input.now),
      db
        .prepare(`UPDATE wall_comments SET hidden_at = ?3, hidden_by = ?4, hidden_reason = ?5, auto_hidden = 0 WHERE id = ?2 AND ${LOGGED('?1')}`)
        .bind(action.id, input.target.targetId, input.now, input.actorId, input.reason),
    ],
    stateStatement(db, input.target, action.id),
  );
}

/** hidden comment -> shown, like restoreWallPost. */
/** 已隐藏的评论 -> 显示，与 restoreWallPost 相同。 */
export function restoreWallComment(db: D1Database, input: WallChangeInput): Promise<WallChange> {
  const action = actionOf(input, 'restore_comment');
  return runChange(
    db,
    [
      commentAction(db, action, 'c.hidden_at IS NOT NULL AND c.deleted_at IS NULL'),
      authorNotice(db, action.id, input.target, 'restored', null, input.now),
      resolveReports(db, action.id, input.target, 'dismissed', input.actorId, input.now),
      db
        .prepare(`UPDATE wall_comments SET hidden_at = NULL, hidden_by = NULL, hidden_reason = NULL, auto_hidden = 0 WHERE id = ?2 AND ${LOGGED('?1')}`)
        .bind(action.id, input.target.targetId),
    ],
    stateStatement(db, input.target, action.id),
  );
}

/**
 * Dismisses every open report on an item, logged once as dismiss_reports while there are any. An item the reports hid
 * automatically is restored, with a restored notice to its author.
 * 驳回一条内容的所有未处理投诉；只要有投诉，就记录一次 dismiss_reports。被投诉自动隐藏的内容会恢复，并通知作者 restored。
 */
export function dismissWallReports(db: D1Database, input: WallChangeInput): Promise<WallChange> {
  const action = actionOf(input, 'dismiss_reports');
  // ?4 is the target id in postAction and commentAction.
  // 在 postAction 和 commentAction 中 ?4 是目标 id。
  const open = (type: WallTargetType) => `EXISTS (SELECT 1 FROM wall_reports WHERE target_type = '${type}' AND target_id = ?4 AND status = 'open')`;
  const statements =
    input.target.targetType === 'post'
      ? [
          postAction(db, action, open('post')),
          authorNotice(db, action.id, input.target, 'restored', null, input.now, "p.status = 'hidden' AND p.auto_hidden = 1 AND p.deleted_at IS NULL"),
          db
            .prepare(
              `UPDATE wall_posts SET status = 'published', auto_hidden = 0, published_at = COALESCE(published_at, ?3), moderated_at = ?3, moderated_by = ?4,
                 moderation_reason = NULL
               WHERE id = ?2 AND status = 'hidden' AND auto_hidden = 1 AND deleted_at IS NULL AND ${LOGGED('?1')}`,
            )
            .bind(action.id, input.target.targetId, input.now, input.actorId),
        ]
      : [
          commentAction(db, action, open('comment')),
          authorNotice(db, action.id, input.target, 'restored', null, input.now, 'c.hidden_at IS NOT NULL AND c.auto_hidden = 1 AND c.deleted_at IS NULL'),
          db
            .prepare(
              `UPDATE wall_comments SET hidden_at = NULL, hidden_by = NULL, hidden_reason = NULL, auto_hidden = 0
               WHERE id = ?2 AND hidden_at IS NOT NULL AND auto_hidden = 1 AND deleted_at IS NULL AND ${LOGGED('?1')}`,
            )
            .bind(action.id, input.target.targetId),
        ];
  return runChange(db, [...statements, resolveReports(db, action.id, input.target, 'dismissed', input.actorId, input.now)], stateStatement(db, input.target, action.id));
}

/**
 * Places a mute on the author of an item: always a new row, so it never fails or tells anyone the author was muted
 * already. The member is read from the item inside SQL and never returned; the log row and the muted notice (with
 * the reason and the end, NULL until lifted) follow in the same batch.
 * 对内容的作者施加禁言：始终新增一行，因此从不失败，也不会让任何人得知作者已被禁言。成员在 SQL 中从内容读取，从不返回；
 * 记录和 muted 消息（带理由和结束时间，NULL 表示直到解除）在同一批次中写入。
 */
export async function placeWallMute(db: D1Database, input: WallChangeInput & { until: string | null; reason: string }): Promise<void> {
  const muteId = randomId('wmu');
  const table = input.target.targetType === 'post' ? 'wall_posts' : 'wall_comments';
  const action = actionOf(input, 'mute');
  await db.batch([
    db
      .prepare(
        `INSERT INTO wall_mutes (id, member_id, target_type, target_id, post_id, excerpt, until, reason, created_by, created_at)
         SELECT ?1, x.author_id, ?2, x.id, ?4, ?5, ?6, ?7, ?8, ?9 FROM ${table} x WHERE x.id = ?3`,
      )
      .bind(muteId, input.target.targetType, input.target.targetId, input.target.postId, input.excerpt, input.until, input.reason, input.actorId, input.now),
    db
      .prepare(
        `INSERT INTO wall_actions (id, actor_id, action, target_type, target_id, post_id, excerpt, reason, created_at)
         SELECT ?2, ?3, 'mute', ?4, ?5, ?6, ?7, ?8, ?9 WHERE EXISTS (SELECT 1 FROM wall_mutes WHERE id = ?1)`,
      )
      .bind(muteId, action.id, input.actorId, input.target.targetType, input.target.targetId, input.target.postId, input.excerpt, input.reason, input.now),
    db
      .prepare(
        `INSERT INTO wall_notices (id, recipient_id, kind, post_id, comment_id, text, until, created_at)
         SELECT ?2, m.member_id, 'muted', m.post_id, CASE WHEN m.target_type = 'comment' THEN m.target_id END, m.reason, m.until, m.created_at
         FROM wall_mutes m WHERE m.id = ?1`,
      )
      .bind(muteId, randomId('wnt')),
  ]);
}

/**
 * What deciding a lift needs about mute m, for reader ?1: `own` (the mute was placed on the reader) and the real role
 * of the signer when the mute was placed from a signed comment. The signer is joined only when `anonymous = 0`, so a
 * mute placed from a post or an anonymous comment never reads its author's member row. findWallMute and
 * listActiveWallMutes both read these columns, and the routes decide both through wallItemDecision, so canLift in the
 * list is exactly what the lift route answers.
 * 判断能否解除禁言 m 所需的信息（读者为 ?1）：`own`（禁言施加在读者身上），以及禁言来自实名评论时署名者的真实身份。只有
 * `anonymous = 0` 时才连接署名者，因此来自帖子或匿名评论的禁言从不读取其作者的成员记录。findWallMute 和 listActiveWallMutes
 * 都读取这些列，接口也都通过 wallItemDecision 判断，因此列表中的 canLift 与解除接口的回答完全一致。
 */
const MUTE_DECISION_COLUMNS = `m.member_id = ?1 AS own, mc.anonymous AS from_anonymous, ms.role AS signer_role`;
const MUTE_DECISION_JOINS = `LEFT JOIN wall_comments mc ON m.target_type = 'comment' AND mc.id = m.target_id
       LEFT JOIN members ms ON mc.anonymous = 0 AND ms.id = mc.author_id`;

interface MuteDecisionRow {
  own: number;
  from_anonymous: number | null;
  signer_role: Role | null;
}

/** The decision facts of one mute row: signedAuthorRole only for a mute placed from a signed comment. */
/** 一条禁言记录的判断依据：只有来自实名评论的禁言才有 signedAuthorRole。 */
function muteDecisionOf(row: MuteDecisionRow): WallDecisionFacts {
  const signed = row.from_anonymous !== null && Number(row.from_anonymous) === 0;
  return { own: Number(row.own) === 1, signedAuthorRole: signed ? row.signer_role : null };
}

/** A mute as the lift route checks it, for one reader. Never carries the member it was placed on. */
/** 解除禁言接口针对某位读者核对的禁言。从不包含被禁言的成员。 */
export interface WallMuteFacts extends WallDecisionFacts {
  id: string;
  targetType: WallTargetType;
  targetId: string;
  postId: string;
  excerpt: string;
  lifted: boolean;
}

export async function findWallMute(db: D1Database, readerId: string, muteId: string): Promise<WallMuteFacts | null> {
  const row = await db
    .prepare(
      `SELECT m.id, m.target_type, m.target_id, m.post_id, m.excerpt, m.lifted_at, ${MUTE_DECISION_COLUMNS}
       FROM wall_mutes m
       ${MUTE_DECISION_JOINS}
       WHERE m.id = ?2`,
    )
    .bind(readerId, muteId)
    .first<
      MuteDecisionRow & {
        id: string;
        target_type: WallTargetType;
        target_id: string;
        post_id: string;
        excerpt: string;
        lifted_at: string | null;
      }
    >();
  if (!row) return null;
  return {
    id: row.id,
    targetType: row.target_type,
    targetId: row.target_id,
    postId: row.post_id,
    excerpt: row.excerpt,
    lifted: row.lifted_at !== null,
    ...muteDecisionOf(row),
  };
}

/** Lifts one mute, logged as unmute, only while it is not lifted. */
/** 解除一条禁言，并记录为 unmute；只在尚未解除时执行。 */
export async function liftWallMute(db: D1Database, actorId: string, mute: WallMuteFacts, now: string): Promise<void> {
  const actionId = randomId('wac');
  await db.batch([
    db
      .prepare(
        `INSERT INTO wall_actions (id, actor_id, action, target_type, target_id, post_id, excerpt, reason, created_at)
         SELECT ?1, ?2, 'unmute', m.target_type, m.target_id, m.post_id, m.excerpt, NULL, ?4 FROM wall_mutes m WHERE m.id = ?3 AND m.lifted_at IS NULL`,
      )
      .bind(actionId, actorId, mute.id, now),
    db.prepare(`UPDATE wall_mutes SET lifted_at = ?3, lifted_by = ?2 WHERE id = ?4 AND ${LOGGED('?1')}`).bind(actionId, actorId, now, mute.id),
  ]);
}

interface PersonColumns {
  by_id: string | null;
  by_name: string | null;
  by_avatar: string | null;
  by_role: Role | null;
}

function personOf(row: PersonColumns): WallPersonRecord | null {
  if (!row.by_id || row.by_name === null || !row.by_role) return null;
  return { id: row.by_id, displayName: row.by_name, avatarKey: row.by_avatar, role: row.by_role };
}

/** Longest list of active mutes returned at once. */
/** 一次返回的有效禁言最多条数。 */
const MUTES_MAX = 200;

/**
 * Active mutes, newest first, with the moderator who placed each and never the member. Mutes on the reader are left
 * out, as their own items are in the queue. Each carries the same decision facts findWallMute reads, for canLift.
 * 有效的禁言，从新到旧，带上施加禁言的管理员，从不包含被禁言的成员。与队列不显示自己的内容一样，施加在读者身上的禁言不显示。
 * 每条都带有与 findWallMute 读取的相同的判断依据，用于 canLift。
 */
export async function listActiveWallMutes(db: D1Database, readerId: string, now: string): Promise<WallMuteRecord[]> {
  const result = await db
    .prepare(
      `SELECT m.id, m.target_type, m.post_id, m.excerpt, m.until, m.reason, m.created_at,
         a.id AS by_id, a.display_name AS by_name, a.avatar_key AS by_avatar, a.role AS by_role, ${MUTE_DECISION_COLUMNS}
       FROM wall_mutes m LEFT JOIN members a ON a.id = m.created_by
       ${MUTE_DECISION_JOINS}
       WHERE m.lifted_at IS NULL AND (m.until IS NULL OR m.until > ?2) AND m.member_id <> ?1
       ORDER BY m.created_at DESC, m.id DESC LIMIT ?3`,
    )
    .bind(readerId, now, MUTES_MAX)
    .all<
      PersonColumns &
        MuteDecisionRow & { id: string; target_type: WallTargetType; post_id: string; excerpt: string; until: string | null; reason: string; created_at: string }
    >();
  return result.results.map((row) => ({
    id: row.id,
    targetType: row.target_type,
    postId: row.post_id,
    excerpt: row.excerpt,
    until: row.until,
    reason: row.reason,
    createdAt: row.created_at,
    createdBy: personOf(row),
    ...muteDecisionOf(row),
  }));
}

/**
 * Reveals the author of one item: the reveal_author log row is written first, guarded by the officer's daily cap
 * counted from wall_actions, and the member is selected in the same batch only WHERE that row exists. The log stores
 * the item, excerpt and reason, never the member shown. Null when the cap was reached.
 * 查看一条内容的作者：先写入 reveal_author 记录（受按 wall_actions 统计的管理人员每日上限保护），成员只在同一批次中该记录存在时才被选取。
 * 记录保存内容、摘要和理由，从不保存所看到的成员。达到上限时为 null。
 */
export async function revealWallAuthor(db: D1Database, input: WallChangeInput & { reason: string; since: string }): Promise<WallPersonRecord | null> {
  const action = actionOf(input, 'reveal_author');
  const table = input.target.targetType === 'post' ? 'wall_posts' : 'wall_comments';
  const [, revealed] = await db.batch([
    db
      .prepare(
        `INSERT INTO wall_actions (id, actor_id, action, target_type, target_id, post_id, excerpt, reason, created_at)
         SELECT ?1, ?2, 'reveal_author', ?3, x.id, ?5, ?6, ?7, ?8 FROM ${table} x
         WHERE x.id = ?4 AND (SELECT COUNT(*) FROM wall_actions WHERE actor_id = ?2 AND action = 'reveal_author' AND created_at > ?9) < ?10`,
      )
      .bind(action.id, input.actorId, input.target.targetType, input.target.targetId, input.target.postId, input.excerpt, input.reason, input.now, input.since, WALL_DAILY_REVEALS),
    db
      .prepare(
        `SELECT m.id AS by_id, m.display_name AS by_name, m.avatar_key AS by_avatar, m.role AS by_role
         FROM ${table} x JOIN members m ON m.id = x.author_id WHERE x.id = ?2 AND ${LOGGED('?1')}`,
      )
      .bind(action.id, input.target.targetId),
  ]);
  const row = revealed?.results[0] as PersonColumns | undefined;
  return row ? personOf(row) : null;
}

/** 操作记录, newest first after `cursor`, with the officer who acted (null for auto_hide). */
/** 操作记录，从 `cursor` 之后按从新到旧排列，带上执行操作的管理人员（auto_hide 为 null）。 */
export async function listWallActions(
  db: D1Database,
  cursor: WallCursor | null,
  limit: number = WALL_ADMIN_PAGE,
): Promise<{ actions: WallActionRecord[]; nextCursor: WallCursor | null }> {
  const params = new WallSqlParams();
  const after = cursor ? `WHERE (w.created_at < ${params.add(cursor.at)} OR (w.created_at = ${params.add(cursor.at)} AND w.id < ${params.add(cursor.id)}))` : '';
  const result = await db
    .prepare(
      `SELECT w.id, w.action, w.target_type, w.target_id, w.post_id, w.excerpt, w.reason, w.created_at,
         a.id AS by_id, a.display_name AS by_name, a.avatar_key AS by_avatar, a.role AS by_role
       FROM wall_actions w LEFT JOIN members a ON a.id = w.actor_id
       ${after}
       ORDER BY w.created_at DESC, w.id DESC LIMIT ${params.add(limit + 1)}`,
    )
    .bind(...params.values)
    .all<
      PersonColumns & {
        id: string;
        action: WallActionKind;
        target_type: WallTargetType | null;
        target_id: string | null;
        post_id: string | null;
        excerpt: string | null;
        reason: string | null;
        created_at: string;
      }
    >();
  const actions: WallActionRecord[] = result.results.map((row) => ({
    id: row.id,
    action: row.action,
    actor: personOf(row),
    targetType: row.target_type,
    targetId: row.target_id,
    postId: row.post_id,
    excerpt: row.excerpt,
    reason: row.reason,
    createdAt: row.created_at,
  }));
  const shown = actions.slice(0, limit);
  const last = shown[shown.length - 1];
  return { actions: shown, nextCursor: actions.length > limit && last ? { at: last.createdAt, id: last.id } : null };
}

/** 发布前审核; off while no row exists. */
/** 发布前审核；没有记录时为 off。 */
export async function findWallReviewMode(db: D1Database): Promise<WallReviewMode> {
  const row = await db.prepare("SELECT value FROM wall_settings WHERE key = 'review_mode'").first<{ value: string }>();
  return row?.value === 'all' ? 'all' : 'off';
}

/**
 * Sets 发布前审核, logging set_review_mode (excerpt: the new value) only when it changes. Returns the value afterwards.
 * 设置发布前审核；只在值改变时记录 set_review_mode（摘要为新值）。返回之后的值。
 */
export async function setWallReviewMode(db: D1Database, actorId: string, mode: WallReviewMode, now: string): Promise<WallReviewMode> {
  const actionId = randomId('wac');
  const [, , read] = await db.batch([
    db
      .prepare(
        `INSERT INTO wall_actions (id, actor_id, action, target_type, target_id, post_id, excerpt, reason, created_at)
         SELECT ?1, ?2, 'set_review_mode', NULL, NULL, NULL, ?3, NULL, ?4
         WHERE COALESCE((SELECT value FROM wall_settings WHERE key = 'review_mode'), 'off') <> ?3`,
      )
      .bind(actionId, actorId, mode, now),
    db
      .prepare(
        `INSERT INTO wall_settings (key, value, updated_by, updated_at) SELECT 'review_mode', ?3, ?2, ?4 WHERE ${LOGGED('?1')}
         ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
      )
      .bind(actionId, actorId, mode, now),
    db.prepare("SELECT value FROM wall_settings WHERE key = 'review_mode'"),
  ]);
  return (read?.results[0] as { value?: string } | undefined)?.value === 'all' ? 'all' : 'off';
}
