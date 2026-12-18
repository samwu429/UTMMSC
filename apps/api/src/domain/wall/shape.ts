import {
  canModerateWall,
  decideWallModeration,
  roleTitle,
  WALL_REPORT_REASONS,
  type Role,
  type WallAction,
  type WallActionKind,
  type WallComment,
  type WallHoldReason,
  type WallModeration,
  type WallModerationDecision,
  type WallMute,
  type WallNotice,
  type WallNoticeKind,
  type WallPerson,
  type WallPost,
  type WallPostStatus,
  type WallReportReason,
  type WallReportSummary,
  type WallTargetType,
  type WallTheme,
  type WallVoice,
} from '@utmmsc/shared';

/**
 * Every wall response is built here, from records the D1 layer reads. A record may carry the author's member id,
 * but only to be compared with the reader (isMine, canDelete); no function in this file copies it, or anything
 * about the author, into what it returns. A person (WallPerson) is only ever built from a signed comment's signer,
 * a moderator who acted, or the one logged reveal, and the record types make an anonymous voice unable to carry a
 * signer at all.
 * 表白墙的每个响应都在这里根据 D1 层读取的记录组装。记录里可能带有作者的成员 id，但只用于与读者比较（isMine、canDelete）；
 * 本文件中没有任何函数会把它或与作者有关的任何信息复制到返回值中。人物（WallPerson）只会由实名评论的署名者、执行操作的管理员，
 * 或那一次留有记录的查看作者生成；记录类型本身让匿名称呼根本无法携带署名者。
 */

/** The member a response is shaped for, acting as their viewed role. */
/** 响应所面向的成员，按其当前查看的身份。 */
export interface WallReader {
  id: string;
  role: Role;
  /** An active mute: the reader may not post, comment or like now. */
  /** 存在有效的禁言：读者此刻不能发帖、评论或心动。 */
  muted: boolean;
}

/** A member shown by name: a signed commenter, a moderator in the log, or the member a reveal shows. */
/** 显示姓名的成员：实名评论者、操作记录中的管理员，或查看作者所显示的成员。 */
export interface WallPersonRecord {
  id: string;
  displayName: string;
  avatarKey: string | null;
  /** The member's real role, for roleTitle and the tier rule on signed comments. */
  /** 成员的真实身份，用于 roleTitle 和实名评论的档位规则。 */
  role: Role;
}

/** The person with their real role, so the screens can word the title in either language, and its Chinese title. */
/** 带有真实身份的人物，页面据此用任一语言写出头衔；同时附上中文头衔。 */
export function toWallPerson(person: WallPersonRecord): WallPerson {
  return { id: person.id, displayName: person.displayName, avatarKey: person.avatarKey ?? null, role: person.role, title: roleTitle(person.role) };
}

/**
 * A hide or rejection as its author (or, for a hidden comment, a moderator) receives it. When reports hid the item
 * automatically no person decided anything, so there is no reason and `auto` says so; a moderator's later hide clears
 * the item's auto_hidden and is sent with their reason instead.
 * 作者（隐藏的评论还包括管理员）收到的隐藏或未通过结果。内容因投诉被自动隐藏时没有任何人做出决定，因此没有理由，由 `auto` 说明；
 * 管理员之后的隐藏会清除内容的 auto_hidden，改为附上管理员的理由发出。
 */
export function toWallModeration(at: string, reason: string | null, auto: boolean): WallModeration {
  return auto ? { at, reason: null, auto: true } : { at, reason };
}

/**
 * Who wrote a comment, as stored. An anonymous voice has an alias and nothing else, so it cannot carry the member.
 * 已保存的评论作者称呼。匿名称呼只有编号，因此无法携带成员。
 */
export type WallVoiceRecord = { anonymous: true; alias: number } | { anonymous: false; signer: WallPersonRecord };

export function toWallVoice(voice: WallVoiceRecord): WallVoice {
  return voice.anonymous ? { kind: 'anonymous', alias: voice.alias } : { kind: 'signed', person: toWallPerson(voice.signer) };
}

/** A post as stored. authorId is server-only: compared with the reader, never copied out. */
/** 已保存的帖子。authorId 只在服务端使用：只与读者比较，从不复制出去。 */
export interface WallPostRecord {
  id: string;
  authorId: string;
  clientId: string;
  body: string;
  to: string | null;
  theme: WallTheme;
  status: WallPostStatus;
  holdReason: WallHoldReason | null;
  autoHidden: boolean;
  moderatedAt: string | null;
  moderationReason: string | null;
  pinned: boolean;
  likeCount: number;
  commentCount: number;
  createdAt: string;
  publishedAt: string | null;
  deleted: boolean;
  likedByMe: boolean;
}

/**
 * A post for one reader. isMine is the only thing the reader learns about authorship, and only about their own
 * post: every other post looks the same whoever wrote it. status and holdReason go to the author and to moderators,
 * the moderator's decision and clientId to the author only.
 * 面向某位读者的帖子。isMine 是读者唯一能得知的作者信息，而且只针对自己的帖子：其他帖子无论谁写的看起来都一样。
 * status 和 holdReason 发给作者和管理员；管理员的处理结果和 clientId 只发给作者。
 */
export function toWallPost(post: WallPostRecord, reader: WallReader): WallPost {
  const isMine = post.authorId === reader.id;
  const moderator = canModerateWall(reader.role);
  const live = post.status === 'published' && !post.deleted;
  const out: WallPost = {
    id: post.id,
    body: post.body,
    to: post.to,
    theme: post.theme,
    createdAt: post.publishedAt ?? post.createdAt,
    pinned: post.pinned,
    likeCount: post.likeCount,
    likedByMe: post.likedByMe,
    commentCount: post.commentCount,
    isMine,
    canDelete: isMine && !post.deleted,
    canReport: live && !isMine,
    canInteract: live && !reader.muted,
    canModerate: moderator && !isMine,
  };
  if (isMine || moderator) {
    out.status = post.status;
    if (post.status === 'pending' && post.holdReason) out.holdReason = post.holdReason;
  }
  if (isMine) {
    out.clientId = post.clientId;
    if ((post.status === 'hidden' || post.status === 'rejected') && post.moderatedAt) {
      out.moderation = toWallModeration(post.moderatedAt, post.moderationReason, post.status === 'hidden' && post.autoHidden);
    }
  }
  return out;
}

/** A comment as stored. authorId and postAuthorId are server-only: compared with the reader, never copied out. */
/** 已保存的评论。authorId 和 postAuthorId 只在服务端使用：只与读者比较，从不复制出去。 */
export interface WallCommentRecord {
  id: string;
  postId: string;
  authorId: string;
  postAuthorId: string;
  clientId: string;
  voice: WallVoiceRecord;
  replyToCommentId: string | null;
  /** The voice of the comment answered, or null when there is none or it is gone. */
  /** 被回复评论的称呼；没有或已不存在时为 null。 */
  replyTo: WallVoiceRecord | null;
  body: string;
  createdAt: string;
  hiddenAt: string | null;
  hiddenReason: string | null;
  autoHidden: boolean;
  deleted: boolean;
}

/**
 * Whether the reader may hide, restore or mute the author of this comment, by decideWallModeration: anonymous
 * comments pass no author role, so no tier rule applies and the answer never hints at who wrote them; a signed
 * comment passes its signer's real role.
 * 读者能否隐藏、恢复这条评论或禁言其作者，按 decideWallModeration 判断：匿名评论不传入作者身份，因此不适用档位规则，
 * 结果也不会暗示作者是谁；实名评论传入署名者的真实身份。
 */
export function wallCommentDecision(comment: Pick<WallCommentRecord, 'authorId' | 'voice'>, reader: Pick<WallReader, 'id' | 'role'>): WallModerationDecision {
  return decideWallModeration({
    actorRole: reader.role,
    own: comment.authorId === reader.id,
    signedAuthorRole: comment.voice.anonymous ? undefined : comment.voice.signer.role,
  });
}

/**
 * What the server read about an item or a mute to decide on it for one reader: `own` compares it with the reader,
 * and signedAuthorRole is the real role of a signed comment's signer, null for anything anonymous (and for a signer
 * whose row is gone). Never the author.
 * 服务端为某位读者判断一条内容或一条禁言时读取的信息：`own` 表示是否与读者本人有关；signedAuthorRole 是实名评论署名者的真实身份，
 * 任何匿名内容（以及署名者记录已不存在时）为 null。从不包含作者。
 */
export interface WallDecisionFacts {
  own: boolean;
  signedAuthorRole: Role | null;
}

/**
 * decideWallModeration on facts the server read. The moderation routes, POST /mutes/:id/lift and WallMute.canLift
 * all decide through it, so what the list offers is exactly what the route allows. Anonymous items pass no author
 * role, so their answer never depends on who wrote them.
 * 基于服务端读取的信息调用 decideWallModeration。管理接口、POST /mutes/:id/lift 和 WallMute.canLift 都通过它判断，
 * 因此列表提供的操作与接口允许的完全一致。匿名内容不传入作者身份，因此结果从不取决于作者是谁。
 */
export function wallItemDecision(role: Role, item: WallDecisionFacts): WallModerationDecision {
  return decideWallModeration({ actorRole: role, own: item.own, signedAuthorRole: item.signedAuthorRole ?? undefined });
}

/**
 * A comment for one reader. The voice is the alias or the signer, exactly as everyone sees it; isMine and clientId
 * tell only the comment's own author that it is theirs. `hidden` goes to that author and to moderators, the only
 * readers a hidden comment is shown to; it carries the hide, never the author.
 * 面向某位读者的评论。称呼是匿名称呼或署名者，与所有人看到的完全一样；isMine 和 clientId 只告诉评论作者本人这是自己的。
 * `hidden` 发给该作者和管理员（隐藏的评论只对他们显示），其中只有隐藏信息，从不包含作者。
 */
export function toWallComment(comment: WallCommentRecord, reader: WallReader): WallComment {
  const isMine = comment.authorId === reader.id;
  const hidden = comment.hiddenAt !== null;
  const out: WallComment = {
    id: comment.id,
    postId: comment.postId,
    voice: toWallVoice(comment.voice),
    replyTo: comment.replyTo ? toWallVoice(comment.replyTo) : null,
    replyToCommentId: comment.replyToCommentId,
    body: comment.body,
    createdAt: comment.createdAt,
    isMine,
    canDelete: !comment.deleted && (isMine || comment.postAuthorId === reader.id),
    canReport: !comment.deleted && !hidden && !isMine,
    canModerate: !comment.deleted && wallCommentDecision(comment, reader) === 'ok',
  };
  if (isMine) out.clientId = comment.clientId;
  if (comment.hiddenAt && (isMine || canModerateWall(reader.role))) out.hidden = toWallModeration(comment.hiddenAt, comment.hiddenReason, comment.autoHidden);
  return out;
}

/** A notice as stored, with its comment's voice for comment and reply. Never the liker or the moderator. */
/** 已保存的消息；comment 和 reply 附带其评论的称呼。从不包含心动者或管理员。 */
export interface WallNoticeRecord {
  id: string;
  kind: WallNoticeKind;
  createdAt: string;
  read: boolean;
  postId: string | null;
  commentId: string | null;
  voice: WallVoiceRecord | null;
  commentBody: string | null;
  text: string | null;
  until: string | null;
  /** A hidden notice written because reports hid the item, not a person. */
  /** 因投诉自动隐藏（而非某个人的操作）而写入的 hidden 消息。 */
  auto: boolean;
  /** Already cut and checked: null when the reader may no longer see the post. */
  /** 已截取并核对：读者已无法查看帖子时为 null。 */
  postExcerpt: string | null;
}

/**
 * One notice. like, approved, rejected, hidden, restored and muted have no actor, so nobody learns who liked or which
 * moderator acted; comment and reply carry the comment's voice as the post shows it. A hidden notice from an automatic
 * hide says so with `auto` and has no text, since no person gave a reason.
 * 一条消息。like、approved、rejected、hidden、restored 和 muted 没有操作者，因此没有人能得知是谁心动或是哪位管理员处理的；
 * comment 和 reply 带有评论在帖子中显示的称呼。自动隐藏产生的 hidden 消息以 `auto` 说明，并且没有文字，因为没有人给出理由。
 */
export function toWallNotice(notice: WallNoticeRecord): WallNotice {
  const isComment = notice.kind === 'comment' || notice.kind === 'reply';
  const auto = notice.kind === 'hidden' && notice.auto;
  const withReason = notice.kind === 'hidden' || notice.kind === 'rejected' || notice.kind === 'muted';
  const out: WallNotice = {
    id: notice.id,
    kind: notice.kind,
    createdAt: notice.createdAt,
    read: notice.read,
    postId: notice.postId,
    commentId: notice.commentId,
    actor: isComment && notice.voice ? toWallVoice(notice.voice) : null,
    text: isComment ? notice.commentBody : withReason && !auto ? notice.text : null,
    postExcerpt: notice.postExcerpt,
  };
  if (notice.kind === 'muted') out.until = notice.until ?? 'forever';
  if (auto) out.auto = true;
  return out;
}

/** One open report as the summary reads it: never the reporter. */
/** 摘要读取的一条未处理投诉：从不包含投诉人。 */
export interface WallReportRecord {
  reason: WallReportReason;
  note: string | null;
  createdAt: string;
}

/** Counts, reasons and notes of the open reports on one item, newest note first, without anyone's name. */
/** 一条内容的未处理投诉的数量、原因和补充说明，最新的说明在前，不含任何人的姓名。 */
export function summarizeWallReports(reports: readonly WallReportRecord[]): WallReportSummary | null {
  if (reports.length === 0) return null;
  const sorted = [...reports].sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
  const reasons: Partial<Record<WallReportReason, number>> = {};
  for (const reason of WALL_REPORT_REASONS) {
    const n = reports.filter((report) => report.reason === reason).length;
    if (n > 0) reasons[reason] = n;
  }
  return {
    count: reports.length,
    reasons,
    notes: sorted.map((report) => report.note).filter((note): note is string => typeof note === 'string' && note !== ''),
    latestAt: sorted[0]?.createdAt ?? '',
  };
}

/**
 * A mute as stored, without the member it was placed on, and with the facts the lift decision reads for the reader
 * (`own`, and the signer's role for a mute placed from a signed comment).
 * 已保存的禁言，不含被禁言的成员；附带解除判断针对读者所读取的信息（`own`，以及来自实名评论的禁言的署名者身份）。
 */
export interface WallMuteRecord extends WallDecisionFacts {
  id: string;
  targetType: WallTargetType;
  postId: string;
  excerpt: string;
  until: string | null;
  reason: string;
  createdAt: string;
  createdBy: WallPersonRecord | null;
}

/**
 * A mute for a moderator viewing as `role`. canLift is wallItemDecision on the same facts POST /mutes/:id/lift
 * checks, so it is true exactly when lifting would succeed. The decision facts themselves are not copied out.
 * 面向以 `role` 查看的管理员的禁言。canLift 是对 POST /mutes/:id/lift 所核对的同一信息调用 wallItemDecision 的结果，
 * 因此只有解除会成功时才为 true。判断依据本身不会被复制到返回值中。
 */
export function toWallMute(mute: WallMuteRecord, role: Role): WallMute {
  return {
    id: mute.id,
    targetType: mute.targetType,
    excerpt: mute.excerpt,
    postId: mute.postId,
    until: mute.until ?? 'forever',
    reason: mute.reason,
    createdAt: mute.createdAt,
    createdBy: mute.createdBy ? toWallPerson(mute.createdBy) : null,
    canLift: wallItemDecision(role, mute) === 'ok',
  };
}

/** One row of 操作记录. The actor is the officer who acted (null for auto_hide); the author is never stored. */
/** 「操作记录」中的一行。actor 是执行操作的管理人员（auto_hide 为 null）；从不保存作者。 */
export interface WallActionRecord {
  id: string;
  action: WallActionKind;
  actor: WallPersonRecord | null;
  targetType: WallTargetType | null;
  targetId: string | null;
  postId: string | null;
  excerpt: string | null;
  reason: string | null;
  createdAt: string;
}

export function toWallAction(action: WallActionRecord): WallAction {
  return {
    id: action.id,
    action: action.action,
    actor: action.actor ? toWallPerson(action.actor) : null,
    targetType: action.targetType,
    targetId: action.targetId,
    postId: action.postId,
    excerpt: action.excerpt,
    reason: action.reason,
    createdAt: action.createdAt,
  };
}
