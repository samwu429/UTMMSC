import { ROLES, roleTier, type Role, type WallHoldReason, type WallPostStatus, type WallTheme } from '@utmmsc/shared';
import type { WallCommentRecord, WallPersonRecord, WallPostRecord, WallVoiceRecord } from '../../domain/wall/shape';

/**
 * SQL shared by the wall's D1 modules and the admin summary. Every query binds the reader as ?1. author_id is read
 * only to compare it with ?1 or to address a notice and a mute; members are joined only for signed comments
 * (`c.anonymous = 0` is part of the join), so an anonymous author's row is never even read.
 * 表白墙各 D1 模块和管理概览共用的 SQL。每条查询都把读者绑定为 ?1。author_id 只用于与 ?1 比较，或用于确定消息和禁言的对象；
 * 只有实名评论才会连接成员表（`c.anonymous = 0` 是连接条件的一部分），因此匿名作者的成员记录根本不会被读取。
 */

/** Positional parameters after the reader, who is always ?1; without a reader they start at ?1. */
/** 读者之后的位置参数；读者始终是 ?1；没有读者时从 ?1 开始。 */
export class WallSqlParams {
  readonly values: unknown[];

  constructor(readerId?: string) {
    this.values = readerId === undefined ? [] : [readerId];
  }

  add(value: unknown): string {
    this.values.push(value);
    return `?${this.values.length}`;
  }

  list(values: readonly unknown[]): string {
    return values.map((value) => this.add(value)).join(', ');
  }
}

/** A signed comment by a member who is no longer active is not shown, as in moments; anonymous ones always are. */
/** 与好友动态一样，已停用成员的实名评论不显示；匿名评论始终显示。 */
export const WALL_COMMENT_AUTHOR_SHOWN = `(c.anonymous = 1 OR s.status = 'active')`;

/** The comments shown on a post: not deleted, and a signed one only while its signer is active. */
/** 帖子中显示的评论：未删除；实名评论只在署名者仍在用时显示。 */
export const WALL_COMMENT_SHOWN = `c.deleted_at IS NULL AND ${WALL_COMMENT_AUTHOR_SHOWN}`;

/**
 * The number of comments post `post` shows everyone, counted when it is read: shown by WALL_COMMENT_SHOWN and not
 * hidden. Counting live, as moments does, keeps the number equal to the list whatever happens to a signer's account
 * (disabled or restored), which a stored counter would miss. The subquery has its own c and s, so it can sit inside
 * any query over wall_posts p.
 * 帖子 `post` 对所有人显示的评论数，在读取时统计：满足 WALL_COMMENT_SHOWN 且未隐藏。与好友动态一样实时统计，
 * 无论署名者的账号发生什么（停用或恢复），这个数都与列表一致；保存的计数器会漏掉这些变化。子查询有自己的 c 和 s，
 * 因此可以放在任何基于 wall_posts p 的查询中。
 */
export function wallCommentCountSql(post: string): string {
  return `(SELECT COUNT(*) FROM wall_comments c LEFT JOIN members s ON c.anonymous = 0 AND s.id = c.author_id
    WHERE c.post_id = ${post} AND c.hidden_at IS NULL AND ${WALL_COMMENT_SHOWN})`;
}

/** A post as a query returns it with WALL_POST_COLUMNS. */
/** 使用 WALL_POST_COLUMNS 查询返回的帖子。 */
export interface WallPostRow {
  id: string;
  author_id: string;
  client_id: string;
  body: string;
  to_line: string | null;
  theme: WallTheme;
  status: WallPostStatus;
  hold_reason: WallHoldReason | null;
  auto_hidden: number;
  moderated_at: string | null;
  moderation_reason: string | null;
  pinned_at: string | null;
  like_count: number;
  comment_count: number;
  created_at: string;
  published_at: string | null;
  deleted_at: string | null;
  liked_by_me: number;
}

/** Columns of wall_posts p, with its live comment count and whether ?1 liked it. */
/** wall_posts p 的列，以及实时统计的评论数和 ?1 是否心动过。 */
export const WALL_POST_COLUMNS = `p.id, p.author_id, p.client_id, p.body, p.to_line, p.theme, p.status, p.hold_reason, p.auto_hidden,
  p.moderated_at, p.moderation_reason, p.pinned_at, p.like_count, ${wallCommentCountSql('p.id')} AS comment_count, p.created_at,
  p.published_at, p.deleted_at, EXISTS (SELECT 1 FROM wall_likes l WHERE l.post_id = p.id AND l.member_id = ?1) AS liked_by_me`;

export function toWallPostRecord(row: WallPostRow): WallPostRecord {
  return {
    id: row.id,
    authorId: row.author_id,
    clientId: row.client_id,
    body: row.body,
    to: row.to_line,
    theme: row.theme,
    status: row.status,
    holdReason: row.hold_reason,
    autoHidden: row.auto_hidden === 1,
    moderatedAt: row.moderated_at,
    moderationReason: row.moderation_reason,
    pinned: row.pinned_at !== null,
    likeCount: Number(row.like_count),
    commentCount: Number(row.comment_count),
    createdAt: row.created_at,
    publishedAt: row.published_at,
    deleted: row.deleted_at !== null,
    likedByMe: Number(row.liked_by_me) === 1,
  };
}

/**
 * Whether ?1 may open a post: published; or their own; or ?<moderator> is 1 for a holder of wall.moderate. Never a
 * deleted one. Pending, hidden, rejected, deleted and missing posts all fail it the same way.
 * ?1 能否打开一条帖子：已上墙；或是自己的；或 ?<moderator> 为 1（持有 wall.moderate）。已删除的一律不行。
 * 待审核、已隐藏、未通过、已删除和不存在的帖子都以同样的方式不满足。
 */
export function wallPostVisibleSql(moderator: string): string {
  return `(p.deleted_at IS NULL AND (p.status = 'published' OR p.author_id = ?1 OR ${moderator} = 1))`;
}

/** A comment as a query returns it with WALL_COMMENT_COLUMNS and WALL_COMMENT_JOINS. */
/** 使用 WALL_COMMENT_COLUMNS 和 WALL_COMMENT_JOINS 查询返回的评论。 */
export interface WallCommentRow {
  id: string;
  post_id: string;
  author_id: string;
  post_author_id: string;
  client_id: string;
  anonymous: number;
  alias: number | null;
  reply_to_comment_id: string | null;
  body: string;
  created_at: string;
  hidden_at: string | null;
  hidden_reason: string | null;
  auto_hidden: number;
  deleted_at: string | null;
  signer_id: string | null;
  signer_name: string | null;
  signer_avatar: string | null;
  signer_role: Role | null;
  signer_status: string | null;
  reply_anonymous: number | null;
  reply_alias: number | null;
  reply_signer_id: string | null;
  reply_signer_name: string | null;
  reply_signer_avatar: string | null;
  reply_signer_role: Role | null;
}

export const WALL_COMMENT_COLUMNS = `c.id, c.post_id, c.author_id, p.author_id AS post_author_id, c.client_id, c.anonymous, c.alias,
  c.reply_to_comment_id, c.body, c.created_at, c.hidden_at, c.hidden_reason, c.auto_hidden, c.deleted_at,
  s.id AS signer_id, s.display_name AS signer_name, s.avatar_key AS signer_avatar, s.role AS signer_role, s.status AS signer_status,
  r.anonymous AS reply_anonymous, r.alias AS reply_alias, rs.id AS reply_signer_id, rs.display_name AS reply_signer_name,
  rs.avatar_key AS reply_signer_avatar, rs.role AS reply_signer_role`;

/**
 * The comment c, its post p, its signer s (signed comments only) and the comment it answers r while that one is still
 * shown (not deleted or hidden), with r's signer rs while active.
 * 评论 c、其帖子 p、署名者 s（仅实名评论），以及仍在显示（未删除、未隐藏）的被回复评论 r，和仍在用的 r 的署名者 rs。
 */
export const WALL_COMMENT_JOINS = `FROM wall_comments c
  JOIN wall_posts p ON p.id = c.post_id
  LEFT JOIN members s ON c.anonymous = 0 AND s.id = c.author_id
  LEFT JOIN wall_comments r ON r.id = c.reply_to_comment_id AND r.deleted_at IS NULL AND r.hidden_at IS NULL
  LEFT JOIN members rs ON r.anonymous = 0 AND rs.id = r.author_id AND rs.status = 'active'`;

function person(id: string | null, name: string | null, avatar: string | null, role: Role | null): WallPersonRecord | null {
  if (!id || name === null || !role) return null;
  return { id, displayName: name, avatarKey: avatar, role };
}

/** The voice of the comment row, or null for a signed comment whose signer row is gone. */
/** 评论记录的称呼；实名评论的署名者记录已不存在时为 null。 */
function voiceOf(row: WallCommentRow): WallVoiceRecord | null {
  if (row.anonymous === 1) return { anonymous: true, alias: Number(row.alias ?? 0) };
  const signer = person(row.signer_id, row.signer_name, row.signer_avatar, row.signer_role);
  return signer ? { anonymous: false, signer } : null;
}

function replyVoiceOf(row: WallCommentRow): WallVoiceRecord | null {
  if (row.reply_anonymous === null) return null;
  if (Number(row.reply_anonymous) === 1) return { anonymous: true, alias: Number(row.reply_alias ?? 0) };
  const signer = person(row.reply_signer_id, row.reply_signer_name, row.reply_signer_avatar, row.reply_signer_role);
  return signer ? { anonymous: false, signer } : null;
}

export function toWallCommentRecord(row: WallCommentRow): WallCommentRecord | null {
  const voice = voiceOf(row);
  if (!voice) return null;
  return {
    id: row.id,
    postId: row.post_id,
    authorId: row.author_id,
    postAuthorId: row.post_author_id,
    clientId: row.client_id,
    voice,
    replyToCommentId: row.reply_to_comment_id,
    replyTo: replyVoiceOf(row),
    body: row.body,
    createdAt: row.created_at,
    hiddenAt: row.hidden_at,
    hiddenReason: row.hidden_reason,
    autoHidden: row.auto_hidden === 1,
    deleted: row.deleted_at !== null,
  };
}

/** Reads the live comment count of one post, as the last statement of a batch that changed one of its comments. */
/** 读取一条帖子的实时评论数，作为修改其某条评论的批次的最后一条语句。 */
export function commentCountStatement(db: D1Database, postId: string): D1PreparedStatement {
  return db.prepare(`SELECT ${wallCommentCountSql('?1')} AS comment_count`).bind(postId);
}

/** The count commentCountStatement read, 0 when its result is missing. */
/** commentCountStatement 读到的数量；结果缺失时为 0。 */
export function commentCountOf(result: D1Result | undefined): number {
  return Number((result?.results[0] as { comment_count?: number } | undefined)?.comment_count ?? 0);
}

/**
 * Pending posts a moderator ?1 may handle: not deleted and not their own. The queue's pending tab and the admin
 * summary's pendingWallPosts both use it, so the count matches the list. Pending holds posts only, which are always
 * anonymous, so no tier rule applies here.
 * 管理员 ?1 可以处理的待审核帖子：未删除且不是自己的。审核队列的待审核标签和管理概览的 pendingWallPosts 都使用它，因此计数与列表一致。
 * 待审核只有帖子，而帖子一律匿名，因此这里不适用档位规则。
 */
export const WALL_PENDING_WHERE = `p.status = 'pending' AND p.deleted_at IS NULL AND p.author_id <> ?1`;

/**
 * roleTier() of a role-valued SQL expression, written out from ROLES and roleTier itself so the two never drift.
 * 用 SQL 表达的某个身份的 roleTier()，直接由 ROLES 和 roleTier 本身生成，因此两者不会不一致。
 */
function roleTierSql(role: string): string {
  return `(CASE ${role} ${ROLES.map((each) => `WHEN '${each}' THEN ${roleTier(each)}`).join(' ')} END)`;
}

/**
 * Whether moderator ?1, viewing as role `role`, may act on comment `comment` by the tier rule of decideWallModeration:
 * it fails only for a signed comment whose signer's real role sits in the viewer's tier or above, and never for the
 * system admin. An anonymous comment always passes and its author's member row is never read (`anonymous = 0` is part
 * of the lookup), so leaving items out by rank cannot hint at who wrote anything anonymous. A signed comment whose
 * signer row is gone passes, as decideWallModeration lets a null role through. Posts are always anonymous and never
 * need it.
 * 以身份 `role` 查看的管理员 ?1 能否按 decideWallModeration 的档位规则处理评论 `comment`：只有署名者真实身份的档位不低于查看者的实名评论
 * 才不满足，而系统管理员从不受限。匿名评论一律满足，其作者的成员记录也根本不会被读取（`anonymous = 0` 是查找条件的一部分），
 * 因此按职位排除内容不可能暗示匿名内容的作者是谁。署名者记录已不存在的实名评论满足条件，与 decideWallModeration 放行 null 身份一致。
 * 帖子一律匿名，从不需要它。
 */
export function wallCommentActableSql(comment: string, role: string): string {
  return `NOT EXISTS (SELECT 1 FROM members ts WHERE ${comment}.anonymous = 0 AND ts.id = ${comment}.author_id AND ${role} <> 'superadmin'
    AND ${roleTierSql('ts.role')} >= ${roleTierSql(role)})`;
}

/**
 * The targets with open reports that moderator ?1, viewing as role `role`, may handle, one row each with its latest
 * report: the item still exists, is not deleted (nor is a comment's post), was not written by ?1, and for a signed
 * comment passes wallCommentActableSql. The queue's reports tab and the admin summary's openWallReports both use it,
 * so the count matches the list.
 * 以身份 `role` 查看的管理员 ?1 可以处理的、有未处理投诉的目标，每个目标一行并带上最新投诉时间：内容仍存在、未删除（评论所在的帖子也未删除）、
 * 不是 ?1 写的，且实名评论满足 wallCommentActableSql。审核队列的投诉标签和管理概览的 openWallReports 都使用它，因此计数与列表一致。
 */
export function wallReportedTargetsSql(role: string): string {
  return `SELECT r.target_type, r.target_id, MAX(r.created_at) AS latest_at
  FROM wall_reports r
  LEFT JOIN wall_posts rp ON r.target_type = 'post' AND rp.id = r.target_id
  LEFT JOIN wall_comments rc ON r.target_type = 'comment' AND rc.id = r.target_id
  LEFT JOIN wall_posts rcp ON rcp.id = rc.post_id
  WHERE r.status = 'open' AND (
    (r.target_type = 'post' AND rp.deleted_at IS NULL AND rp.author_id <> ?1)
    OR (r.target_type = 'comment' AND rc.deleted_at IS NULL AND rcp.deleted_at IS NULL AND rc.author_id <> ?1 AND ${wallCommentActableSql('rc', role)})
  )
  GROUP BY r.target_type, r.target_id`;
}

/**
 * The hidden posts and comments moderator ?1, viewing as role `role`, may handle, newest hide first by `at`: not
 * deleted (nor a comment's post), not written by ?1, and for a signed comment passing wallCommentActableSql, as in
 * wallReportedTargetsSql.
 * 以身份 `role` 查看的管理员 ?1 可以处理的已隐藏帖子和评论，`at` 为隐藏时间：未删除（评论所在的帖子也未删除）、不是 ?1 写的，
 * 且实名评论满足 wallCommentActableSql，与 wallReportedTargetsSql 相同。
 */
export function wallHiddenTargetsSql(role: string): string {
  return `SELECT 'post' AS target_type, p.id AS target_id, p.moderated_at AS at FROM wall_posts p
    WHERE p.status = 'hidden' AND p.deleted_at IS NULL AND p.author_id <> ?1
  UNION ALL
  SELECT 'comment' AS target_type, c.id AS target_id, c.hidden_at AS at FROM wall_comments c JOIN wall_posts p ON p.id = c.post_id
    WHERE c.hidden_at IS NOT NULL AND c.deleted_at IS NULL AND p.deleted_at IS NULL AND c.author_id <> ?1 AND ${wallCommentActableSql('c', role)}`;
}

/** An active mute on member ?<member> at ?<now>: not lifted and not over. */
/** 成员 ?<member> 在 ?<now> 时有效的禁言：未解除且未结束。 */
export function wallMutedSql(member: string, now: string): string {
  return `EXISTS (SELECT 1 FROM wall_mutes mu WHERE mu.member_id = ${member} AND mu.lifted_at IS NULL AND (mu.until IS NULL OR mu.until > ${now}))`;
}
