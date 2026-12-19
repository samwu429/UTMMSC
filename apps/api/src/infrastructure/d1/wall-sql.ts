import {
  defaultWallKind,
  isWallCategory,
  isWallKindOf,
  WALL_URGENT_REPORT_REASONS,
  type Role,
  type WallCategory,
  type WallDetails,
  type WallHoldReason,
  type WallKind,
  type WallMedia,
  type WallPostStatus,
  type WallTheme,
} from '@utmmsc/shared';
import type { WallCommentRecord, WallPersonRecord, WallPostRecord, WallVoiceRecord } from '../../domain/wall/shape';

/**
 * SQL shared by the wall's D1 modules and the admin summary. A query read for a reader binds them as ?1; the queue's
 * WHEREs (WALL_PENDING_WHERE, WALL_REPORTED_TARGETS, WALL_HIDDEN_TARGETS) have no reader at all, since every moderator
 * gets the same queue. author_id is read only to compare it with ?1 or to address a notice and a mute; members are
 * joined only for signed posts and signed comments (`anonymous = 0` is part of every such lookup), so an anonymous
 * author's row is never even read.
 * 表白墙各 D1 模块和管理概览共用的 SQL。面向某位读者的查询把读者绑定为 ?1；审核队列的 WHERE（WALL_PENDING_WHERE、WALL_REPORTED_TARGETS、
 * WALL_HIDDEN_TARGETS）根本没有读者，因为每位管理员得到的队列都相同。author_id 只用于与 ?1 比较，或用于确定消息和禁言的对象；
 * 只有实名帖子和实名评论才会查找成员表（每一处这样的查找都以 `anonymous = 0` 为条件），因此匿名作者的成员记录根本不会被读取。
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
  category: string;
  kind: string;
  anonymous: number;
  title: string | null;
  body: string;
  to_line: string | null;
  details: string | null;
  theme: WallTheme;
  status: WallPostStatus;
  auto_hidden: number;
  moderated_at: string | null;
  moderation_reason: string | null;
  pinned_at: string | null;
  like_count: number;
  comment_count: number;
  created_at: string;
  published_at: string | null;
  feed_at: string | null;
  bumped_at: string | null;
  resolved_at: string | null;
  expires_at: string | null;
  deleted_at: string | null;
  liked_by_me: number;
  /** JSON of the signing author, only for a signed post. */
  /** 实名帖作者的 JSON，只对实名帖读取。 */
  author_json: string | null;
  /** JSON array of the post's hold reasons. */
  /** 帖子审核原因的 JSON 数组。 */
  holds_json: string | null;
  /** JSON array of the post's images, each with its position. */
  /** 帖子图片的 JSON 数组，每张带有位置。 */
  media_json: string | null;
}

/**
 * A signed post `post` is shown only while its author's account is active, as signed comments are; an anonymous post
 * always is, and its author's row is never read.
 * 与实名评论一样，实名帖 `post` 只在作者账号仍在用时显示；匿名帖始终显示，其作者的成员记录也从不被读取。
 */
export function wallPostAuthorShownSql(post: string): string {
  return `(${post}.anonymous = 1 OR EXISTS (SELECT 1 FROM members pa WHERE ${post}.anonymous = 0 AND pa.id = ${post}.author_id AND pa.status = 'active'))`;
}

/** wallPostAuthorShownSql for wall_posts p. */
/** 针对 wall_posts p 的 wallPostAuthorShownSql。 */
export const WALL_POST_AUTHOR_SHOWN = wallPostAuthorShownSql('p');

/**
 * The text an excerpt of post `post` is cut from (wallExcerpt takes its first line): the title when the post has one,
 * since a post with a title may have no body, then the body.
 * 截取帖子 `post` 摘要所用的文字（wallExcerpt 取其第一行）：帖子有标题时先放标题（有标题的帖子可以没有正文），再放正文。
 */
export function wallPostExcerptSql(post: string): string {
  return `(CASE WHEN ${post}.title IS NULL OR ${post}.title = '' THEN ${post}.body ELSE ${post}.title || char(10) || ${post}.body END)`;
}

/**
 * Columns of wall_posts p, with its live comment count, whether ?1 liked it, and as JSON the signing author (read
 * only when `p.anonymous = 0`), the hold reasons and the images. Scalar subqueries rather than joins, so the columns
 * fit any query over wall_posts p.
 * wall_posts p 的列，以及实时统计的评论数、?1 是否心动过，和 JSON 形式的实名作者（只在 `p.anonymous = 0` 时读取）、审核原因与图片。
 * 使用标量子查询而不是连接，因此这些列可以放进任何基于 wall_posts p 的查询。
 */
export const WALL_POST_COLUMNS = `p.id, p.author_id, p.client_id, p.category, p.kind, p.anonymous, p.title, p.body, p.to_line, p.details, p.theme,
  p.status, p.auto_hidden, p.moderated_at, p.moderation_reason, p.pinned_at, p.like_count, ${wallCommentCountSql('p.id')} AS comment_count,
  p.created_at, p.published_at, p.feed_at, p.bumped_at, p.resolved_at, p.expires_at, p.deleted_at,
  EXISTS (SELECT 1 FROM wall_likes l WHERE l.post_id = p.id AND l.member_id = ?1) AS liked_by_me,
  (SELECT json_object('id', pa.id, 'name', pa.display_name, 'avatar', pa.avatar_key, 'role', pa.role) FROM members pa
    WHERE p.anonymous = 0 AND pa.id = p.author_id) AS author_json,
  (SELECT json_group_array(h.reason) FROM wall_post_holds h WHERE h.post_id = p.id) AS holds_json,
  (SELECT json_group_array(json_object('position', m.position, 'key', m.object_key, 'previewKey', m.preview_key, 'width', m.width, 'height', m.height))
    FROM wall_media m WHERE m.post_id = p.id) AS media_json`;

function parseJson(text: string | null): unknown {
  if (text === null) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

/** The stored details, an object; anything else reads as none. */
/** 保存的结构化字段，须为对象；其他任何内容都按没有处理。 */
export function readStoredWallDetails(text: string | null): WallDetails {
  const value = parseJson(text);
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as WallDetails) : {};
}

function authorOf(row: WallPostRow): WallPersonRecord | null {
  if (row.anonymous !== 0) return null;
  const value = parseJson(row.author_json) as { id?: unknown; name?: unknown; avatar?: unknown; role?: unknown } | null;
  if (!value || typeof value.id !== 'string' || typeof value.name !== 'string' || typeof value.role !== 'string') return null;
  return { id: value.id, displayName: value.name, avatarKey: typeof value.avatar === 'string' ? value.avatar : null, role: value.role as Role };
}

function holdsOf(row: WallPostRow): WallHoldReason[] {
  const value = parseJson(row.holds_json);
  return Array.isArray(value) ? value.filter((reason): reason is WallHoldReason => typeof reason === 'string') : [];
}

function mediaOf(row: WallPostRow): WallMedia[] {
  const value = parseJson(row.media_json);
  if (!Array.isArray(value)) return [];
  return (value as { position: number; key: string; previewKey: string; width: number; height: number }[])
    .filter((item) => item && typeof item.key === 'string')
    .sort((a, b) => a.position - b.position)
    .map((item) => ({ key: item.key, previewKey: item.previewKey, width: Number(item.width), height: Number(item.height) }));
}

export function toWallPostRecord(row: WallPostRow): WallPostRecord {
  // A row from before v2 always has the defaults; an unknown value can only come from a newer build, read as the
  // category's first kind (表白 for an unknown category).
  // v2 之前的行一律是默认值；未知的值只可能来自更新的版本，按分类的第一个小类读取（未知分类按「表白」）。
  const category: WallCategory = isWallCategory(row.category) ? row.category : 'crush';
  const kind: WallKind = isWallKindOf(category, row.kind) ? row.kind : defaultWallKind(category);
  return {
    id: row.id,
    authorId: row.author_id,
    clientId: row.client_id,
    category,
    kind,
    anonymous: row.anonymous !== 0,
    author: authorOf(row),
    title: row.title,
    body: row.body,
    to: row.to_line,
    details: readStoredWallDetails(row.details),
    media: mediaOf(row),
    theme: row.theme,
    status: row.status,
    holds: holdsOf(row),
    autoHidden: row.auto_hidden === 1,
    moderatedAt: row.moderated_at,
    moderationReason: row.moderation_reason,
    pinned: row.pinned_at !== null,
    likeCount: Number(row.like_count),
    commentCount: Number(row.comment_count),
    createdAt: row.created_at,
    publishedAt: row.published_at,
    feedAt: row.feed_at,
    bumpedAt: row.bumped_at,
    resolvedAt: row.resolved_at,
    expiresAt: row.expires_at,
    deleted: row.deleted_at !== null,
    likedByMe: Number(row.liked_by_me) === 1,
  };
}

/**
 * Whether ?1 may open a post: published; or their own; or ?<moderator> is 1 for a holder of wall.moderate. Never a
 * deleted one, and never a signed post whose author is no longer active. Pending, hidden, rejected, deleted and
 * missing posts all fail it the same way.
 * ?1 能否打开一条帖子：已上墙；或是自己的；或 ?<moderator> 为 1（持有 wall.moderate）。已删除的一律不行，作者账号已停用的实名帖也不行。
 * 待审核、已隐藏、未通过、已删除和不存在的帖子都以同样的方式不满足。
 */
export function wallPostVisibleSql(moderator: string): string {
  return `(p.deleted_at IS NULL AND (p.status = 'published' OR p.author_id = ?1 OR ${moderator} = 1) AND ${WALL_POST_AUTHOR_SHOWN})`;
}

/** Published, not deleted, and shown by WALL_POST_AUTHOR_SHOWN: what every member may see. */
/** 已发布、未删除且满足 WALL_POST_AUTHOR_SHOWN：所有成员都能看到的帖子。 */
export const WALL_POST_PUBLIC = `(p.status = 'published' AND p.deleted_at IS NULL AND ${WALL_POST_AUTHOR_SHOWN})`;

/** Open at ?<now>: not resolved, and not expired. */
/** 在 ?<now> 时进行中：未标记解决且未过期。 */
export function wallPostOpenSql(now: string): string {
  return `(p.resolved_at IS NULL AND (p.expires_at IS NULL OR p.expires_at > ${now}))`;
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
  /** The signed comment was written by the author of the signed post it is on. */
  /** 这条实名评论的作者就是所在实名帖的作者。 */
  op: number;
  reply_anonymous: number | null;
  reply_alias: number | null;
  reply_signer_id: string | null;
  reply_signer_name: string | null;
  reply_signer_avatar: string | null;
  reply_signer_role: Role | null;
  reply_op: number | null;
}

export const WALL_COMMENT_COLUMNS = `c.id, c.post_id, c.author_id, p.author_id AS post_author_id, c.client_id, c.anonymous, c.alias,
  c.reply_to_comment_id, c.body, c.created_at, c.hidden_at, c.hidden_reason, c.auto_hidden, c.deleted_at,
  s.id AS signer_id, s.display_name AS signer_name, s.avatar_key AS signer_avatar, s.role AS signer_role, s.status AS signer_status,
  (c.anonymous = 0 AND p.anonymous = 0 AND c.author_id = p.author_id) AS op,
  r.anonymous AS reply_anonymous, r.alias AS reply_alias, rs.id AS reply_signer_id, rs.display_name AS reply_signer_name,
  rs.avatar_key AS reply_signer_avatar, rs.role AS reply_signer_role, (r.anonymous = 0 AND p.anonymous = 0 AND r.author_id = p.author_id) AS reply_op`;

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
  if (!signer) return null;
  return Number(row.op) === 1 ? { anonymous: false, signer, op: true } : { anonymous: false, signer };
}

function replyVoiceOf(row: WallCommentRow): WallVoiceRecord | null {
  if (row.reply_anonymous === null) return null;
  if (Number(row.reply_anonymous) === 1) return { anonymous: true, alias: Number(row.reply_alias ?? 0) };
  const signer = person(row.reply_signer_id, row.reply_signer_name, row.reply_signer_avatar, row.reply_signer_role);
  if (!signer) return null;
  return Number(row.reply_op) === 1 ? { anonymous: false, signer, op: true } : { anonymous: false, signer };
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
 * The pending posts of the queue, over wall_posts p: not deleted and shown (WALL_POST_AUTHOR_SHOWN: a signed post only
 * while its author is active). Nothing here depends on who reads it, so every moderator sees the same list and the
 * same count: their own posts and signed posts whose author outranks them included, which WallQueueItem.access marks
 * instead (a list that left out the reader's own items would show anyone comparing two moderators' screens who wrote an
 * anonymous one). The queue's pending tab and the admin summary's pendingWallPosts both use it, so the count matches
 * the list. Binds nothing.
 * 审核队列中的待审核帖子（基于 wall_posts p）：未删除且仍显示（WALL_POST_AUTHOR_SHOWN：实名帖只在作者仍在用时显示）。这里没有任何条件取决于
 * 读者是谁，因此每位管理员看到的列表和计数都相同：包括自己的帖子和作者职位不低于自己的实名帖，改由 WallQueueItem.access 标明
 * （如果列表排除读者自己的内容，任何人比较两位管理员的屏幕就能知道匿名内容是谁写的）。审核队列的待审核标签和管理概览的 pendingWallPosts
 * 都使用它，因此计数与列表一致。不绑定任何参数。
 */
export const WALL_PENDING_WHERE = `p.status = 'pending' AND p.deleted_at IS NULL AND ${WALL_POST_AUTHOR_SHOWN}`;

/** Whether report `report` has an urgent reason (WALL_URGENT_REPORT_REASONS), as 1 or 0. */
/** 投诉 `report` 的原因是否属于紧急原因（WALL_URGENT_REPORT_REASONS），结果为 1 或 0。 */
export function wallUrgentReportSql(report: string): string {
  return `(${report}.reason IN (${WALL_URGENT_REPORT_REASONS.map((reason) => `'${reason}'`).join(', ')}))`;
}

/**
 * The targets with open reports, one row each with its latest report and `urgent` (1 when any open report on it has an
 * urgent reason): the item still exists, is not deleted (nor is a comment's post) and its post is shown
 * (WALL_POST_AUTHOR_SHOWN). The same for every moderator, as WALL_PENDING_WHERE explains. The queue's reports tab and
 * the admin summary's openWallReports both use it, so the count matches the list. Binds nothing.
 * 有未处理投诉的目标，每个目标一行，带上最新投诉时间和 `urgent`（其任何一条未处理投诉属于紧急原因时为 1）：内容仍存在、未删除
 * （评论所在的帖子也未删除），且所在帖子仍显示（WALL_POST_AUTHOR_SHOWN）。与 WALL_PENDING_WHERE 所说的一样，对每位管理员都相同。
 * 审核队列的投诉标签和管理概览的 openWallReports 都使用它，因此计数与列表一致。不绑定任何参数。
 */
export const WALL_REPORTED_TARGETS = `SELECT r.target_type, r.target_id, MAX(r.created_at) AS latest_at, MAX(${wallUrgentReportSql('r')}) AS urgent
  FROM wall_reports r
  LEFT JOIN wall_posts rp ON r.target_type = 'post' AND rp.id = r.target_id
  LEFT JOIN wall_comments rc ON r.target_type = 'comment' AND rc.id = r.target_id
  LEFT JOIN wall_posts rcp ON rcp.id = rc.post_id
  WHERE r.status = 'open' AND (
    (r.target_type = 'post' AND rp.deleted_at IS NULL AND ${wallPostAuthorShownSql('rp')})
    OR (r.target_type = 'comment' AND rc.deleted_at IS NULL AND rcp.deleted_at IS NULL AND ${wallPostAuthorShownSql('rcp')})
  )
  GROUP BY r.target_type, r.target_id`;

/**
 * The hidden posts and comments, newest hide first by `at`: not deleted (nor a comment's post) and the post shown, the
 * same for every moderator as in WALL_REPORTED_TARGETS. Binds nothing.
 * 已隐藏的帖子和评论，`at` 为隐藏时间：未删除（评论所在的帖子也未删除）且所在帖子仍显示，与 WALL_REPORTED_TARGETS 一样对每位管理员都相同。
 * 不绑定任何参数。
 */
export const WALL_HIDDEN_TARGETS = `SELECT 'post' AS target_type, p.id AS target_id, p.moderated_at AS at FROM wall_posts p
    WHERE p.status = 'hidden' AND p.deleted_at IS NULL AND ${WALL_POST_AUTHOR_SHOWN}
  UNION ALL
  SELECT 'comment' AS target_type, c.id AS target_id, c.hidden_at AS at FROM wall_comments c JOIN wall_posts p ON p.id = c.post_id
    WHERE c.hidden_at IS NOT NULL AND c.deleted_at IS NULL AND p.deleted_at IS NULL AND ${WALL_POST_AUTHOR_SHOWN}`;

/** An active mute on member ?<member> at ?<now>: not lifted and not over. */
/** 成员 ?<member> 在 ?<now> 时有效的禁言：未解除且未结束。 */
export function wallMutedSql(member: string, now: string): string {
  return `EXISTS (SELECT 1 FROM wall_mutes mu WHERE mu.member_id = ${member} AND mu.lifted_at IS NULL AND (mu.until IS NULL OR mu.until > ${now}))`;
}
