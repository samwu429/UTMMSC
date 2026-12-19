import {
  isWallCategory,
  WALL_ADMIN_PAGE,
  WALL_DAILY_REVEALS,
  WALL_PIN_MAX,
  wallExpiresAt,
  type Role,
  type WallActionKind,
  type WallCategory,
  type WallHoldReason,
  type WallKind,
  type WallPostStatus,
  type WallQueueTab,
  type WallReportReason,
  type WallReviewMode,
  type WallTargetType,
} from '@utmmsc/shared';
import { randomId } from '../../domain/crypto/encoding';
import type { WallCursor } from '../../domain/wall/cursor';
import type { WallMovePlan } from '../../domain/wall/moderation';
import {
  wallMoveMeta,
  type WallActionRecord,
  type WallCommentRecord,
  type WallDecisionFacts,
  type WallMuteRecord,
  type WallPersonRecord,
  type WallQueueRecord,
  type WallReportRecord,
} from '../../domain/wall/shape';
import {
  readStoredWallDetails,
  toWallCommentRecord,
  toWallPostRecord,
  WALL_COMMENT_COLUMNS,
  WALL_COMMENT_JOINS,
  WALL_HIDDEN_TARGETS,
  WALL_PENDING_WHERE,
  WALL_POST_COLUMNS,
  WALL_REPORTED_TARGETS,
  wallPostAuthorShownSql,
  wallPostExcerptSql,
  WallSqlParams,
  type WallCommentRow,
  type WallPostRow,
} from './wall-sql';

/**
 * Moderation of 表白墙. Each write is one batch led by its wall_actions row, inserted with INSERT ... SELECT ... WHERE
 * <the state the change needs>; every other statement runs only WHERE EXISTS that row, so a repeated or racing request
 * changes nothing twice and the log has exactly one row per change. Rows record the target, an excerpt, the officer
 * and, for a move, where the post went; never the author. author_id is read only inside SQL to address a notice or a
 * mute, and by the reveal.
 * 表白墙的管理。每次写入都是一个以 wall_actions 记录开头的批次，记录以 INSERT ... SELECT ... WHERE <所需状态> 写入；
 * 其他语句都只在 WHERE EXISTS 该记录时执行，因此重复或竞争的请求不会重复修改，每次修改在记录中正好一行。记录保存目标、摘要、管理人员，
 * 移动时还保存帖子移到了哪里；从不保存作者。author_id 只在 SQL 中用于确定消息或禁言的对象，以及查看作者时读取。
 */

/**
 * An item as moderation sees it before acting. authorId is server-only: it decides `own` and, for a reveal, nothing
 * else. signedAuthorRole is the real role of a signed post's author or a signed comment's signer, for the tier rule;
 * null for anonymous items.
 * 管理操作前看到的内容。authorId 只在服务端使用：用于判断 `own`，查看作者时也只用于此。signedAuthorRole 是实名帖作者或实名评论署名者的
 * 真实身份，用于档位规则；匿名内容为 null。
 */
export interface WallTargetFacts {
  targetType: WallTargetType;
  targetId: string;
  postId: string;
  /** A comment's body; a post's title (when it has one) and body, a line apart, for the excerpt and the report snapshot. */
  /** 评论的正文；帖子的标题（有标题时）和正文，中间隔一行，用于摘要和投诉快照。 */
  body: string;
  authorId: string;
  /** A signed post or comment, whose author everyone already sees; false for anonymous ones. */
  /** 实名帖子或实名评论，所有人都已能看到其作者；匿名内容为 false。 */
  signed: boolean;
  signedAuthorRole: Role | null;
  /**
   * The post (or a comment's post) is shown by WALL_POST_AUTHOR_SHOWN: false for a signed post whose author is no
   * longer active, which no member, moderators included, sees anywhere.
   * 帖子（或评论所在的帖子）满足 WALL_POST_AUTHOR_SHOWN：作者账号已停用的实名帖为 false，任何成员（包括管理员）在任何地方都看不到它。
   */
  postShown: boolean;
  /** A post's stored media_count, which a move checks against the new category; 0 for a comment. */
  /** 帖子保存的 media_count，移动时与新分类的上限比较；评论为 0。 */
  mediaCount: number;
  /** The item, or a comment's post, was deleted by its author. */
  /** 内容（或评论所在的帖子）已被作者删除。 */
  deleted: boolean;
  /** The post's status, or the status of the post a comment is on. */
  /** 帖子的状态，或评论所在帖子的状态。 */
  postStatus: WallPostStatus;
  /** A hidden post or comment. */
  /** 已隐藏的帖子或评论。 */
  hidden: boolean;
  /** Hidden automatically by reports, not by a person. */
  /** 因投诉自动隐藏，而不是由人工隐藏。 */
  autoHidden: boolean;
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
  auto_hidden: number;
  pinned: number;
  anonymous: number;
  signer_role: Role | null;
  post_shown: number;
  media_count: number;
}

/**
 * Reads one post or comment, in any state, deleted included. Null when it never existed. The author's member row is
 * joined only for signed content (`anonymous = 0`), for its role.
 * 读取一条帖子或评论，任何状态（包括已删除）。从未存在时为 null。只有实名内容（`anonymous = 0`）才连接作者的成员记录，以读取其身份。
 */
export async function findWallTarget(db: D1Database, targetType: WallTargetType, targetId: string): Promise<WallTargetFacts | null> {
  const sql =
    targetType === 'post'
      ? `SELECT p.id, p.author_id, ${wallPostExcerptSql('p')} AS body, p.id AS post_id, p.status AS post_status, p.deleted_at, NULL AS post_deleted_at,
           p.status = 'hidden' AS hidden, p.auto_hidden, p.pinned_at IS NOT NULL AS pinned, p.anonymous, s.role AS signer_role, ${wallPostAuthorShownSql('p')} AS post_shown,
           p.media_count
         FROM wall_posts p
         LEFT JOIN members s ON p.anonymous = 0 AND s.id = p.author_id
         WHERE p.id = ?1`
      : `SELECT c.id, c.author_id, c.body, c.post_id, p.status AS post_status, c.deleted_at, p.deleted_at AS post_deleted_at,
           c.hidden_at IS NOT NULL AS hidden, c.auto_hidden, 0 AS pinned, c.anonymous, s.role AS signer_role, ${wallPostAuthorShownSql('p')} AS post_shown,
           0 AS media_count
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
    postShown: Number(row.post_shown) === 1,
    mediaCount: Number(row.media_count),
    deleted: row.deleted_at !== null || row.post_deleted_at !== null,
    postStatus: row.post_status,
    hidden: Number(row.hidden) === 1,
    autoHidden: Number(row.hidden) === 1 && Number(row.auto_hidden) === 1,
    pinned: Number(row.pinned) === 1,
  };
}

interface QueueTargetRow {
  target_type: WallTargetType;
  target_id: string;
  at: string;
  /** Reports tab only: 1 when an open report on the item has an urgent reason. */
  /** 仅「投诉」标签：内容的某条未处理投诉属于紧急原因时为 1。 */
  urgent?: number;
}

/**
 * A position in a queue tab: (time, id), and in the reports tab also whether the item there is urgent, since that tab
 * lists urgent items first.
 * 队列标签中的位置：(时间, id)；「投诉」标签先列出紧急内容，因此还记录该位置的内容是否紧急。
 */
export type WallQueueCursor = WallCursor & { urgent?: boolean };

/**
 * The targets of one queue page, one more than `limit` so the caller knows there is a next page. Nothing here reads
 * who asks, so the page is the same for every moderator. The reports tab walks (urgent DESC, latest report DESC, id
 * DESC), so its keyset compares the urgency first.
 * 队列一页的目标，比 `limit` 多取一个，以便调用方得知是否还有下一页。这里不读取是谁在请求，因此每位管理员得到的这一页都相同。
 * 「投诉」标签按 (urgent 降序, 最新投诉降序, id 降序) 遍历，因此其键集先比较是否紧急。
 */
async function queueTargets(db: D1Database, tab: WallQueueTab, cursor: WallQueueCursor | null, limit: number): Promise<QueueTargetRow[]> {
  const params = new WallSqlParams();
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
  if (tab === 'reports') {
    let after = '';
    if (cursor) {
      const urgent = params.add(cursor.urgent ? 1 : 0);
      const at = params.add(cursor.at);
      after = `WHERE (t.urgent < ${urgent} OR (t.urgent = ${urgent} AND (t.at < ${at} OR (t.at = ${at} AND t.target_id < ${params.add(cursor.id)}))))`;
    }
    const result = await db
      .prepare(
        `SELECT t.target_type, t.target_id, t.at, t.urgent FROM (SELECT target_type, target_id, latest_at AS at, urgent FROM (${WALL_REPORTED_TARGETS})) t
         ${after} ORDER BY t.urgent DESC, t.at DESC, t.target_id DESC LIMIT ${params.add(limit + 1)}`,
      )
      .bind(...params.values)
      .all<QueueTargetRow>();
    return result.results;
  }
  const after = cursor ? `WHERE (t.at < ${params.add(cursor.at)} OR (t.at = ${params.add(cursor.at)} AND t.target_id < ${params.add(cursor.id)}))` : '';
  const result = await db
    .prepare(`SELECT t.target_type, t.target_id, t.at FROM (${WALL_HIDDEN_TARGETS}) t ${after} ORDER BY t.at DESC, t.target_id DESC LIMIT ${params.add(limit + 1)}`)
    .bind(...params.values)
    .all<QueueTargetRow>();
  return result.results;
}

/**
 * One page of a queue tab for moderator `readerId`: pending posts oldest first; targets with open reports, those with
 * an urgent report first, each part by latest report; hidden posts and comments, newest first. Every moderator gets the
 * same items in the same order, by the same WHERE the admin summary counts with: their own items and signed items
 * whose author outranks them included (toWallQueueItem marks those with WallQueueItem.access). Only signed posts whose
 * author is no longer active (shown nowhere) are left out. The reader is read only for 心动 (liked_by_me) on the
 * posts. Reports are read without the reporter.
 * 管理员 `readerId` 的某个队列标签的一页：待审核帖子从旧到新；有未处理投诉的目标先列出有紧急投诉的，每部分按最新投诉从新到旧；
 * 已隐藏的帖子和评论从新到旧。每位管理员按管理概览计数所用的同一 WHERE 得到相同的内容和顺序：包括自己的内容和作者职位不低于自己的实名内容
 * （由 toWallQueueItem 用 WallQueueItem.access 标明）。只有作者账号已停用（在任何地方都不显示）的实名帖被排除。读者只用于读取帖子的心动
 * （liked_by_me）。读取投诉时不含投诉人。
 */
export async function listWallQueue(
  db: D1Database,
  readerId: string,
  tab: WallQueueTab,
  cursor: WallQueueCursor | null,
  now: string,
  limit: number = WALL_ADMIN_PAGE,
): Promise<{ items: WallQueueRecord[]; nextCursor: WallQueueCursor | null }> {
  const targets = await queueTargets(db, tab, cursor, limit);
  const page = targets.slice(0, limit);
  const lastTarget = page[page.length - 1];
  const nextCursor: WallQueueCursor | null =
    targets.length > limit && lastTarget
      ? tab === 'reports'
        ? { at: lastTarget.at, id: lastTarget.target_id, urgent: Number(lastTarget.urgent ?? 0) === 1 }
        : { at: lastTarget.at, id: lastTarget.target_id }
      : null;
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
  /** wall_actions.meta: wallMoveMeta for move_post, null for every other action. */
  /** wall_actions.meta：move_post 为 wallMoveMeta，其他操作为 null。 */
  meta: string | null;
  now: string;
}

/**
 * The log row of a change on a post, written only WHERE `guard` (over wall_posts p) holds. ?1 is the action id, ?4 the
 * post; `extra` binds from ?9 on.
 * 针对帖子修改的记录，只在 `guard`（基于 wall_posts p）成立时写入。?1 是记录 id，?4 是帖子；`extra` 从 ?9 开始绑定。
 */
function postAction(db: D1Database, action: ActionInsert, guard: string, extra: unknown[] = []): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO wall_actions (id, actor_id, action, target_type, target_id, post_id, excerpt, reason, created_at, meta)
       SELECT ?1, ?2, ?3, 'post', p.id, p.id, ?5, ?6, ?7, ?8 FROM wall_posts p WHERE p.id = ?4 AND ${guard}`,
    )
    .bind(action.id, action.actorId, action.action, action.targetId, action.excerpt, action.reason, action.now, action.meta, ...extra);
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

function actionOf(input: WallChangeInput, action: WallActionKind, meta: string | null = null): ActionInsert {
  return {
    id: randomId('wac'),
    actorId: input.actorId,
    action,
    targetType: input.target.targetType,
    targetId: input.target.targetId,
    postId: input.target.postId,
    excerpt: input.excerpt,
    reason: input.reason,
    meta,
    now: input.now,
  };
}

/**
 * pending -> published, with published_at and feed_at now, the expiry counted from now (wallExpiresAt of the post's
 * category and details, read just before the batch), and an approved notice.
 * 待审核 -> 已上墙，published_at 和 feed_at 为当前时间，过期时间从现在算起（按帖子的分类和字段调用 wallExpiresAt，在批次之前读取），
 * 并发出 approved 消息。
 */
export async function approveWallPost(db: D1Database, input: WallChangeInput): Promise<WallChange> {
  const action = actionOf(input, 'approve_post');
  const post = await db.prepare('SELECT category, details FROM wall_posts WHERE id = ?1').bind(input.target.targetId).first<{ category: string; details: string | null }>();
  const expiresAt = post && isWallCategory(post.category) ? wallExpiresAt(post.category, readStoredWallDetails(post.details), new Date(input.now)) : null;
  return runChange(
    db,
    [
      postAction(db, action, "p.status = 'pending' AND p.deleted_at IS NULL"),
      authorNotice(db, action.id, input.target, 'approved', null, input.now),
      db
        .prepare(
          `UPDATE wall_posts SET status = 'published', hold_reason = NULL, published_at = ?3, feed_at = ?3, expires_at = ?5, moderated_at = ?3, moderated_by = ?4,
             moderation_reason = NULL
           WHERE id = ?2 AND ${LOGGED('?1')}`,
        )
        .bind(action.id, input.target.targetId, input.now, input.actorId, expiresAt),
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
          `UPDATE wall_posts SET status = 'published', auto_hidden = 0, published_at = COALESCE(published_at, ?3), feed_at = COALESCE(feed_at, published_at, ?3), moderated_at = ?3, moderated_by = ?4,
             moderation_reason = NULL
           WHERE id = ?2 AND ${LOGGED('?1')}`,
        )
        .bind(action.id, input.target.targetId, input.now, input.actorId),
    ],
    stateStatement(db, input.target, action.id),
  );
}

/**
 * A move: the post's category, kind and feed time as read for the plan, where it goes, the plan, and for a pending post
 * its holds in the new place (wallMovedHolds; null leaves the holds as they are).
 * 一次移动：制定计划时读取的帖子分类、小类和排序时间，移动的目标，计划本身，以及待审核帖子在新位置的审核原因（wallMovedHolds；
 * 为 null 时审核原因保持不变）。
 */
export interface WallMoveChange extends WallChangeInput {
  from: { category: WallCategory; kind: WallKind; feedAt: string | null };
  to: { category: WallCategory; kind: WallKind };
  plan: WallMovePlan;
  holds: readonly WallHoldReason[] | null;
}

/**
 * Files a post under another category and kind (planWallMove decided the rest), logged as move_post with the reason
 * and, in meta, where it moved from and to (wallMoveMeta). The log row is written only while the post is not deleted
 * and still has the category, kind and feed time the plan was made from, so a racing move, approval or 擦亮 makes
 * this one change nothing instead of writing a stale expiry. While the post is pending, its wall_post_holds rows (and
 * the legacy hold_reason old builds read: contact when contact is among them, else review) are replaced by `holds` in
 * the same batch, so the queue and the author's 我的帖子 never show a reason that belonged to the old category.
 * 把帖子移到另一个分类和小类（其余内容由 planWallMove 决定），并连同理由记录为 move_post，meta 中记下从哪里移到哪里（wallMoveMeta）。
 * 只有帖子未删除、且仍是制定计划时的分类、小类和排序时间时才写入记录，因此同时发生的移动、审核通过或擦亮会让这次移动不做任何修改，
 * 而不是写入过时的过期时间。帖子仍待审核时，其 wall_post_holds 记录（以及旧版本读取的 hold_reason：包含联系方式时为 contact，否则为 review）
 * 在同一批次中替换为 `holds`，因此审核队列和作者的「我的帖子」永远不会显示属于旧分类的原因。
 */
export function moveWallPost(db: D1Database, input: WallMoveChange): Promise<WallChange> {
  const action = actionOf(input, 'move_post', wallMoveMeta({ from: input.from, to: input.to }));
  const statements = [
    postAction(db, action, 'p.deleted_at IS NULL AND p.category = ?9 AND p.kind = ?10 AND p.feed_at IS ?11', [input.from.category, input.from.kind, input.from.feedAt]),
    db
      .prepare(
        `UPDATE wall_posts SET category = ?3, kind = ?4, details = ?5, expires_at = ?6, resolved_at = CASE WHEN ?7 = 1 THEN NULL ELSE resolved_at END
         WHERE id = ?2 AND ${LOGGED('?1')}`,
      )
      .bind(action.id, input.target.targetId, input.to.category, input.to.kind, JSON.stringify(input.plan.details), input.plan.expiresAt, input.plan.clearResolved ? 1 : 0),
  ];
  if (input.holds !== null) {
    const pending = `${LOGGED('?1')} AND EXISTS (SELECT 1 FROM wall_posts WHERE id = ?2 AND status = 'pending')`;
    statements.push(
      db.prepare(`DELETE FROM wall_post_holds WHERE post_id = ?2 AND ${pending}`).bind(action.id, input.target.targetId),
      db
        .prepare(`INSERT INTO wall_post_holds (post_id, reason) SELECT ?2, j.value FROM json_each(?3) j WHERE ${pending}`)
        .bind(action.id, input.target.targetId, JSON.stringify(input.holds)),
      db
        .prepare(`UPDATE wall_posts SET hold_reason = ?3 WHERE id = ?2 AND status = 'pending' AND ${LOGGED('?1')}`)
        // The legacy column follows the new holds; with none left it is NULL, so a later run of 0022 never adds a false
        // 'review' hold back.
        // 旧列跟随新的审核原因；一个原因都不剩时为 NULL，因此之后再次运行 0022 也不会补回一个错误的 'review' 原因。
        .bind(action.id, input.target.targetId, input.holds.length === 0 ? null : input.holds.includes('contact') ? 'contact' : 'review'),
    );
  }
  return runChange(db, statements, stateStatement(db, input.target, action.id));
}

/** What a move reads about the author of a signed post, as at the post's creation. */
/** 移动时读取的实名帖作者的情况，以发帖时为准。 */
export interface WallMoveAuthorFacts {
  role: Role;
  actingRole: string | null;
  memberCreatedAt: string;
  /** When the post was written. */
  /** 帖子写下的时间。 */
  postCreatedAt: string;
  /** Another post of theirs with images had been published by then (and is still published, as the viewer state counts it). */
  /** 到那时，作者另一条带图片的帖子已经发布过（并且现在仍是已发布状态，与查看者状态的计算方式一致）。 */
  hadPublishedImagePost: boolean;
}

/**
 * The author facts wallMovedHolds needs, for a signed post only: the member row is joined on `anonymous = 0`, so an
 * anonymous post never reads its author's row and this answers null. Null too when the author's row is gone.
 * wallMovedHolds 所需的作者情况，只针对实名帖：成员表以 `anonymous = 0` 为条件连接，因此匿名帖从不读取其作者的记录，此时返回 null。
 * 作者记录已不存在时也为 null。
 */
export async function findWallMoveAuthorFacts(db: D1Database, postId: string): Promise<WallMoveAuthorFacts | null> {
  const row = await db
    .prepare(
      `SELECT m.role, m.acting_role, m.created_at AS member_created_at, p.created_at AS post_created_at,
         EXISTS (SELECT 1 FROM wall_posts q WHERE q.author_id = p.author_id AND q.id <> p.id AND q.status = 'published' AND q.media_count > 0
           AND q.published_at <= p.created_at) AS had_image_post
       FROM wall_posts p JOIN members m ON p.anonymous = 0 AND m.id = p.author_id
       WHERE p.id = ?1`,
    )
    .bind(postId)
    .first<{ role: Role; acting_role: string | null; member_created_at: string; post_created_at: string; had_image_post: number }>();
  if (!row) return null;
  return {
    role: row.role,
    actingRole: row.acting_role,
    memberCreatedAt: row.member_created_at,
    postCreatedAt: row.post_created_at,
    hadPublishedImagePost: Number(row.had_image_post) === 1,
  };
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
         AND (SELECT COUNT(*) FROM wall_posts WHERE pinned_at IS NOT NULL AND status = 'published' AND deleted_at IS NULL) < ?9`,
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
              `UPDATE wall_posts SET status = 'published', auto_hidden = 0, published_at = COALESCE(published_at, ?3), feed_at = COALESCE(feed_at, published_at, ?3), moderated_at = ?3, moderated_by = ?4,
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
 * of the author when the mute was placed from a signed post or a signed comment. The author is joined only when the
 * item has `anonymous = 0`, so a mute placed from anything anonymous never reads its author's member row.
 * findWallMute and listActiveWallMutes both read these columns, and the routes decide both through wallItemDecision,
 * so canLift in the list is exactly what the lift route answers.
 * 判断能否解除禁言 m 所需的信息（读者为 ?1）：`own`（禁言施加在读者身上），以及禁言来自实名帖子或实名评论时作者的真实身份。只有内容的
 * `anonymous = 0` 时才连接作者，因此来自任何匿名内容的禁言从不读取其作者的成员记录。findWallMute 和 listActiveWallMutes
 * 都读取这些列，接口也都通过 wallItemDecision 判断，因此列表中的 canLift 与解除接口的回答完全一致。
 */
const MUTE_DECISION_COLUMNS = `m.member_id = ?1 AS own, COALESCE(mc.anonymous, mp.anonymous) AS from_anonymous, ms.role AS signer_role`;
const MUTE_DECISION_JOINS = `LEFT JOIN wall_comments mc ON m.target_type = 'comment' AND mc.id = m.target_id
       LEFT JOIN wall_posts mp ON m.target_type = 'post' AND mp.id = m.target_id
       LEFT JOIN members ms ON COALESCE(mc.anonymous, mp.anonymous) = 0 AND ms.id = COALESCE(mc.author_id, mp.author_id)`;

interface MuteDecisionRow {
  own: number;
  from_anonymous: number | null;
  signer_role: Role | null;
}

/** The decision facts of one mute row: signedAuthorRole only for a mute placed from a signed post or comment. */
/** 一条禁言记录的判断依据：只有来自实名帖子或实名评论的禁言才有 signedAuthorRole。 */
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
 * Active mutes, newest first, with the moderator who placed each and never the member. Every moderator gets the same
 * list, mutes placed on the reader included (with own set, so canLift is false), as the queue includes their own
 * items: a list that left them out would show anyone comparing two moderators' lists who was muted from an anonymous
 * item. Each carries the same decision facts findWallMute reads, for canLift.
 * 有效的禁言，从新到旧，带上施加禁言的管理员，从不包含被禁言的成员。与队列包含读者自己的内容一样，每位管理员得到的列表都相同，
 * 包括施加在读者身上的禁言（带有 own，因此 canLift 为 false）：如果列表排除这些，任何人比较两位管理员的列表就能知道是谁因匿名内容被禁言。
 * 每条都带有与 findWallMute 读取的相同的判断依据，用于 canLift。
 */
export async function listActiveWallMutes(db: D1Database, readerId: string, now: string): Promise<WallMuteRecord[]> {
  const result = await db
    .prepare(
      `SELECT m.id, m.target_type, m.post_id, m.excerpt, m.until, m.reason, m.created_at,
         a.id AS by_id, a.display_name AS by_name, a.avatar_key AS by_avatar, a.role AS by_role, ${MUTE_DECISION_COLUMNS}
       FROM wall_mutes m LEFT JOIN members a ON a.id = m.created_by
       ${MUTE_DECISION_JOINS}
       WHERE m.lifted_at IS NULL AND (m.until IS NULL OR m.until > ?2)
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
      `SELECT w.id, w.action, w.target_type, w.target_id, w.post_id, w.excerpt, w.reason, w.meta, w.created_at,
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
        meta: string | null;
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
    meta: row.meta,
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
