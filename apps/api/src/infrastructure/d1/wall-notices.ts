import { WALL_NOTICE_PAGE, wallExcerpt, type Role, type WallNoticeKind } from '@utmmsc/shared';
import type { WallCursor } from '../../domain/wall/cursor';
import type { WallNoticeRecord, WallVoiceRecord } from '../../domain/wall/shape';
import { wallPostExcerptSql, WallSqlParams } from './wall-sql';

/**
 * 表白墙消息. A comment or reply notice shows its comment's voice, read from the comment exactly as the post shows it:
 * the signer is joined only for a signed comment. Nothing else about a member is read: the liker (actor_id) and the
 * moderator who acted are never selected.
 * 表白墙消息。评论和回复消息显示其评论的称呼，与帖子中的显示方式完全相同：只有实名评论才连接署名者。不读取任何其他成员信息：
 * 心动者（actor_id）和执行操作的管理员从不被选取。
 */

const NOTICE_JOINS = `FROM wall_notices n
  LEFT JOIN wall_comments c ON c.id = n.comment_id
  LEFT JOIN members s ON c.anonymous = 0 AND s.id = c.author_id
  LEFT JOIN wall_posts p ON p.id = n.post_id`;

/**
 * Whether a notice still shows; the list and the unread count share it, so the badge never counts a notice the list
 * leaves out. A muted notice always shows: the mute stands whatever became of the item it was placed from. Every other
 * kind goes away once its post or its comment is deleted (a notice without one joins NULL and passes), so no notice
 * keeps the badge lit for, or links to, content that is gone. A comment or reply notice also lasts only while its
 * comment is shown where the recipient can still read it: not hidden, signed only by an active member, on a post
 * that is published or is the recipient's own (which they open in any state). Restoring the post or the comment
 * brings the notice back.
 * 消息是否仍显示；列表和未读数共用这一条件，因此角标从不计入列表不显示的消息。muted 消息始终显示：无论施加禁言所依据的内容后来如何，
 * 禁言依然有效。其他类型在其帖子或评论被删除后消失（没有帖子或评论的消息连接结果为 NULL，照常显示），因此不会有消息为已不存在的内容
 * 点亮角标或链接过去。评论或回复消息还要求其评论仍显示在收件人能阅读的地方：未隐藏、实名评论的署名者仍在用，且帖子已上墙或是收件人自己的
 * （自己的帖子任何状态都能打开）。帖子或评论恢复后，消息随之回来。
 */
const NOTICE_SHOWN = `(n.kind = 'muted' OR (
  p.deleted_at IS NULL AND c.deleted_at IS NULL AND (n.kind NOT IN ('comment', 'reply') OR (
    c.id IS NOT NULL AND c.hidden_at IS NULL AND (c.anonymous = 1 OR s.status = 'active')
    AND (p.status = 'published' OR p.author_id = n.recipient_id)
  ))
))`;

interface NoticeRow {
  id: string;
  kind: WallNoticeKind;
  created_at: string;
  read_at: string | null;
  post_id: string | null;
  comment_id: string | null;
  text: string | null;
  until: string | null;
  auto_hidden: number;
  anonymous: number | null;
  alias: number | null;
  comment_body: string | null;
  signer_id: string | null;
  signer_name: string | null;
  signer_avatar: string | null;
  signer_role: Role | null;
  post_body: string | null;
  post_visible: number;
}

function voiceOf(row: NoticeRow): WallVoiceRecord | null {
  if (row.anonymous === null) return null;
  if (Number(row.anonymous) === 1) return { anonymous: true, alias: Number(row.alias ?? 0) };
  if (!row.signer_id || row.signer_name === null || !row.signer_role) return null;
  return { anonymous: false, signer: { id: row.signer_id, displayName: row.signer_name, avatarKey: row.signer_avatar, role: row.signer_role } };
}

function toRecord(row: NoticeRow): WallNoticeRecord {
  return {
    id: row.id,
    kind: row.kind,
    createdAt: row.created_at,
    read: row.read_at !== null,
    postId: row.post_id,
    commentId: row.comment_id,
    voice: voiceOf(row),
    commentBody: row.comment_body,
    text: row.text,
    until: row.until,
    auto: Number(row.auto_hidden) === 1,
    postExcerpt: Number(row.post_visible) === 1 && row.post_body !== null ? wallExcerpt(row.post_body) : null,
  };
}

/**
 * The reader's notices, newest first after `cursor`, walking wall_notices_inbox. postExcerpt is filled only while the
 * reader may still open the post (moderator says whether they may open any status), cut from its title when it has
 * one, else from its body (wallPostExcerptSql).
 * 读者的消息，从 `cursor` 之后按从新到旧排列，按 wall_notices_inbox 索引遍历。只有读者仍能打开帖子时才填写 postExcerpt
 * （moderator 表示读者能否打开任何状态的帖子），有标题时取自标题，否则取自正文（wallPostExcerptSql）。
 */
export async function listWallNotices(
  db: D1Database,
  readerId: string,
  moderator: boolean,
  cursor: WallCursor | null,
  limit: number = WALL_NOTICE_PAGE,
): Promise<{ notices: WallNoticeRecord[]; nextCursor: WallCursor | null }> {
  const params = new WallSqlParams(readerId);
  const canModerate = params.add(moderator ? 1 : 0);
  const after = cursor ? `AND (n.created_at < ${params.add(cursor.at)} OR (n.created_at = ${params.add(cursor.at)} AND n.id < ${params.add(cursor.id)}))` : '';
  const result = await db
    .prepare(
      `SELECT n.id, n.kind, n.created_at, n.read_at, n.post_id, n.comment_id, n.text, n.until, n.auto_hidden,
         c.anonymous, c.alias, c.body AS comment_body,
         s.id AS signer_id, s.display_name AS signer_name, s.avatar_key AS signer_avatar, s.role AS signer_role,
         ${wallPostExcerptSql('p')} AS post_body,
         CASE WHEN p.id IS NOT NULL AND p.deleted_at IS NULL AND (p.status = 'published' OR p.author_id = ?1 OR ${canModerate} = 1) THEN 1 ELSE 0 END AS post_visible
       ${NOTICE_JOINS}
       WHERE n.recipient_id = ?1 AND ${NOTICE_SHOWN} ${after}
       ORDER BY n.created_at DESC, n.id DESC LIMIT ${params.add(limit + 1)}`,
    )
    .bind(...params.values)
    .all<NoticeRow>();
  const notices = result.results.map(toRecord);
  const shown = notices.slice(0, limit);
  const last = shown[shown.length - 1];
  return { notices: shown, nextCursor: notices.length > limit && last ? { at: last.createdAt, id: last.id } : null };
}

/** Unread notices the list would show. */
/** 列表中会显示的未读消息数。 */
export async function countUnreadWallNotices(db: D1Database, readerId: string): Promise<number> {
  const row = await db
    .prepare(`SELECT COUNT(*) AS n ${NOTICE_JOINS} WHERE n.recipient_id = ?1 AND n.read_at IS NULL AND ${NOTICE_SHOWN}`)
    .bind(readerId)
    .first<{ n: number }>();
  return Number(row?.n ?? 0);
}

/** Marks every notice of the reader read. */
/** 把读者的所有消息标为已读。 */
export async function markWallNoticesRead(db: D1Database, readerId: string, now: string): Promise<void> {
  await db.prepare('UPDATE wall_notices SET read_at = ?2 WHERE recipient_id = ?1 AND read_at IS NULL').bind(readerId, now).run();
}
