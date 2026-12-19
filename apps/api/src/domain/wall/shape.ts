import {
  canModerateWall,
  decideWallModeration,
  isUrgentWallReport,
  isWallCategory,
  isWallKindOf,
  roleTitle,
  WALL_CATEGORY_SPECS,
  WALL_CLEARING_ACTION_KINDS,
  WALL_HOLD_REASONS,
  WALL_REPORT_REASONS,
  wallResolvedLabel,
  wallStateOf,
  wallThemeFor,
  type Role,
  type WallAction,
  type WallActionKind,
  type WallCategory,
  type WallComment,
  type WallDetails,
  type WallHoldReason,
  type WallKind,
  type WallMedia,
  type WallModeration,
  type WallModerationDecision,
  type WallMute,
  type WallNotice,
  type WallNoticeKind,
  type WallPerson,
  type WallPlacement,
  type WallPost,
  type WallPostStatus,
  type WallQueueAccess,
  type WallQueueItem,
  type WallReportReason,
  type WallReportSummary,
  type WallTargetType,
  type WallTheme,
  type WallVoice,
} from '@utmmsc/shared';
import { wallBumpAvailableAt, wallBumpDue } from './lifecycle';

/**
 * Every wall response is built here, from records the D1 layer reads. A record may carry the author's member id,
 * but only to be compared with the reader (isMine, canDelete); no function in this file copies it into what it
 * returns. A person (WallPerson) is only ever built from the author of a signed post, a signed comment's signer, a
 * moderator who acted, or the one logged reveal, and the record types make an anonymous post or voice unable to carry
 * a person at all.
 * 表白墙的每个响应都在这里根据 D1 层读取的记录组装。记录里可能带有作者的成员 id，但只用于与读者比较（isMine、canDelete）；
 * 本文件中没有任何函数会把它复制到返回值中。人物（WallPerson）只会由实名帖子的作者、实名评论的署名者、执行操作的管理员，
 * 或那一次留有记录的查看作者生成；记录类型本身让匿名帖子和匿名称呼根本无法携带人物。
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
  /** The member's real role, for roleTitle and the tier rule on signed posts and comments. */
  /** 成员的真实身份，用于 roleTitle 和实名帖子、实名评论的档位规则。 */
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
export type WallVoiceRecord = { anonymous: true; alias: number } | { anonymous: false; signer: WallPersonRecord; op?: boolean };

/** The voice as everyone sees it; `op` only when the signer wrote the signed post, so the screens add 楼主. */
/** 所有人看到的称呼；只有署名者就是实名帖作者时才带 `op`，页面据此加上「楼主」。 */
export function toWallVoice(voice: WallVoiceRecord): WallVoice {
  if (voice.anonymous) return { kind: 'anonymous', alias: voice.alias };
  const out: WallVoice = { kind: 'signed', person: toWallPerson(voice.signer) };
  if (voice.op) out.op = true;
  return out;
}

/**
 * A post as stored. authorId is server-only: compared with the reader, never copied out. `author` is read only for a
 * signed post (the query joins the member on `anonymous = 0`), so an anonymous post cannot carry one. `theme` is the
 * stored pick; the colour shown is wallThemeFor.
 * 已保存的帖子。authorId 只在服务端使用：只与读者比较，从不复制出去。`author` 只对实名帖读取（查询以 `anonymous = 0` 为条件连接成员），
 * 因此匿名帖不可能带有作者。`theme` 是保存的选择；显示的颜色由 wallThemeFor 决定。
 */
export interface WallPostRecord {
  id: string;
  authorId: string;
  clientId: string;
  category: WallCategory;
  kind: WallKind;
  anonymous: boolean;
  author: WallPersonRecord | null;
  title: string | null;
  body: string;
  to: string | null;
  details: WallDetails;
  /** In position order. */
  /** 按位置排序。 */
  media: WallMedia[];
  theme: WallTheme;
  status: WallPostStatus;
  /** Every reason the post waits while pending, in any order. */
  /** 待审核期间等待的全部原因，顺序不限。 */
  holds: WallHoldReason[];
  autoHidden: boolean;
  moderatedAt: string | null;
  moderationReason: string | null;
  pinned: boolean;
  likeCount: number;
  commentCount: number;
  createdAt: string;
  publishedAt: string | null;
  /** The 最新 order: published_at, moved forward by 擦亮; null until published. */
  /** 「最新」排序：即 published_at，擦亮时向前移动；发布之前为 null。 */
  feedAt: string | null;
  bumpedAt: string | null;
  resolvedAt: string | null;
  expiresAt: string | null;
  deleted: boolean;
  likedByMe: boolean;
}

/**
 * Whether the reader may take every action on this post (hide, reject, move, pin, mute its author), by
 * decideWallModeration: an anonymous post passes no author role, so no tier rule applies and the answer never hints at
 * who wrote it; a signed post passes its author's real role (null when the author's row is gone). An 'outranked'
 * answer still allows the clearing actions (wallActionDecision).
 * 读者能否对这条帖子执行所有操作（隐藏、拒绝、移动、置顶、禁言作者），按 decideWallModeration 判断：匿名帖不传入作者身份，因此不适用档位规则，
 * 结果也不会暗示作者是谁；实名帖传入作者的真实身份（作者记录已不存在时为 null）。结果为 'outranked' 时仍可以做放行或恢复类操作（wallActionDecision）。
 */
export function wallPostDecision(post: Pick<WallPostRecord, 'authorId' | 'anonymous' | 'author'>, reader: Pick<WallReader, 'id' | 'role'>): WallModerationDecision {
  return decideWallModeration({
    actorRole: reader.role,
    own: post.authorId === reader.id,
    signedAuthorRole: post.anonymous ? undefined : (post.author?.role ?? null),
  });
}

/**
 * A post for one reader at `now`. isMine is the only thing the reader learns about who wrote an anonymous post, and
 * only about their own; a signed post names its author to everyone. status and holds go to the author and to
 * moderators, the moderator's decision, clientId and the 擦亮 timing to the author only. A listing has no 心动. The
 * author may mark a published post resolved when its kind has a resolved wording, and 擦亮 a published, unresolved
 * post in a bumpable category WALL_BUMP_DAYS after its feed time.
 * 面向某位读者、按 `now` 组装的帖子。对匿名帖来说，isMine 是读者唯一能得知的作者信息，而且只针对自己的帖子；实名帖对所有人显示作者。
 * status 和 holds 发给作者和管理员；管理员的处理结果、clientId 和擦亮时间只发给作者。信息类帖子没有「心动」。小类有「已解决」说法时，
 * 作者可以把已发布的帖子标记为已解决；可擦亮分类中已发布且未解决的帖子，在其排序时间满 WALL_BUMP_DAYS 天后作者可以擦亮。
 */
export function toWallPost(post: WallPostRecord, reader: WallReader, now: Date = new Date()): WallPost {
  const isMine = post.authorId === reader.id;
  const moderator = canModerateWall(reader.role);
  const spec = WALL_CATEGORY_SPECS[post.category];
  const live = post.status === 'published' && !post.deleted;
  const canInteract = live && !reader.muted;
  const bumpable = isMine && live && spec.bumpable && post.resolvedAt === null && post.feedAt !== null;
  const bumpDue = bumpable && wallBumpDue(post.feedAt as string, now);
  const out: WallPost = {
    id: post.id,
    category: post.category,
    kind: post.kind,
    anonymous: post.anonymous,
    author: !post.anonymous && post.author ? toWallPerson(post.author) : null,
    title: post.title,
    body: post.body,
    to: post.to,
    details: post.details,
    media: post.media.map((item) => ({ key: item.key, previewKey: item.previewKey, width: item.width, height: item.height })),
    theme: wallThemeFor(post.category, post.theme),
    createdAt: post.publishedAt ?? post.createdAt,
    bumpedAt: post.bumpedAt,
    state: wallStateOf({ resolvedAt: post.resolvedAt, expiresAt: post.expiresAt }, now),
    resolvedAt: post.resolvedAt,
    expiresAt: post.expiresAt,
    pinned: post.pinned,
    likeCount: post.likeCount,
    likedByMe: post.likedByMe,
    commentCount: post.commentCount,
    isMine,
    canDelete: isMine && !post.deleted,
    canReport: live && !isMine,
    canInteract,
    canLike: canInteract && !spec.listing,
    canModerate: wallPostDecision(post, reader) === 'ok',
    canResolve: isMine && live && wallResolvedLabel(post.category, post.kind) !== null,
    canBump: bumpDue,
  };
  if (bumpable && !bumpDue) out.bumpAvailableAt = wallBumpAvailableAt(post.feedAt as string);
  if (isMine || moderator) {
    out.status = post.status;
    if (post.status === 'pending') out.holds = WALL_HOLD_REASONS.filter((reason) => post.holds.includes(reason));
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
 * Whether the reader may take every action on this comment (hide it, mute its author), by decideWallModeration:
 * anonymous comments pass no author role, so no tier rule applies and the answer never hints at who wrote them; a
 * signed comment passes its signer's real role. An 'outranked' answer still allows restoring it and dismissing its
 * reports (wallActionDecision).
 * 读者能否对这条评论执行所有操作（隐藏、禁言作者），按 decideWallModeration 判断：匿名评论不传入作者身份，因此不适用档位规则，
 * 结果也不会暗示作者是谁；实名评论传入署名者的真实身份。结果为 'outranked' 时仍可以恢复评论和驳回投诉（wallActionDecision）。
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
 * and signedAuthorRole is the real role of a signed post's author or a signed comment's signer, null for anything
 * anonymous (and for an author whose row is gone). Never the author.
 * 服务端为某位读者判断一条内容或一条禁言时读取的信息：`own` 表示是否与读者本人有关；signedAuthorRole 是实名帖作者或实名评论署名者的真实身份，
 * 任何匿名内容（以及作者记录已不存在时）为 null。从不包含作者。
 */
export interface WallDecisionFacts {
  own: boolean;
  signedAuthorRole: Role | null;
}

/**
 * decideWallModeration on facts the server read. The moderation routes (through wallActionDecision), POST
 * /mutes/:id/lift, WallMute.canLift and WallQueueItem.access all decide through it, so what a list offers is exactly
 * what the route allows. Anonymous items pass no author role, so their answer never depends on who wrote them.
 * 基于服务端读取的信息调用 decideWallModeration。管理接口（通过 wallActionDecision）、POST /mutes/:id/lift、WallMute.canLift 和
 * WallQueueItem.access 都通过它判断，因此列表提供的操作与接口允许的完全一致。匿名内容不传入作者身份，因此结果从不取决于作者是谁。
 */
export function wallItemDecision(role: Role, item: WallDecisionFacts): WallModerationDecision {
  return decideWallModeration({ actorRole: role, own: item.own, signedAuthorRole: item.signedAuthorRole ?? undefined });
}

/**
 * One of WALL_CLEARING_ACTION_KINDS: an action that lets an item through or puts it back (approve_post, restore_post,
 * restore_comment, dismiss_reports), which takes nothing from its author.
 * 属于 WALL_CLEARING_ACTION_KINDS 的操作：放行或恢复内容（approve_post、restore_post、restore_comment、dismiss_reports），
 * 不会让作者失去任何东西。
 */
export function isWallClearingAction(action: WallActionKind): boolean {
  return (WALL_CLEARING_ACTION_KINDS as readonly WallActionKind[]).includes(action);
}

/**
 * wallItemDecision for one action. A clearing action (isWallClearingAction) skips the tier rule, so a held or
 * auto-hidden signed post by an officer of any rank can be let through by any other moderator and never waits for the
 * system admin; it is still refused on the moderator's own item. Restoring skips the rule only for a hide that reports
 * placed (`autoHidden`): a hide a person placed is undone only by someone who could have placed it, so a junior
 * moderator never overrides a senior one. Every other action (reject, hide, mute, move, pin, unpin) keeps the tier
 * rule. Every moderation route decides through this.
 * 针对某一项操作的 wallItemDecision。放行或恢复类操作（isWallClearingAction）不受档位规则限制，因此任何职位的干部被扣下或被自动隐藏的实名帖，
 * 其他任何管理员都能放行，不必等系统管理员；但仍不能处理自己的内容。恢复只对投诉造成的隐藏（`autoHidden`）不受档位限制：人工隐藏只能由有权
 * 隐藏它的人撤销，因此职位较低的管理员不会推翻职位较高的管理员。其他操作（拒绝、隐藏、禁言、移动、置顶、取消置顶）仍适用档位规则。
 * 所有管理接口都通过它判断。
 */
export function wallActionDecision(role: Role, item: WallDecisionFacts, action: WallActionKind, autoHidden = false): WallModerationDecision {
  const decision = wallItemDecision(role, item);
  if (decision !== 'outranked' || !isWallClearingAction(action)) return decision;
  const restoring = action === 'restore_post' || action === 'restore_comment';
  return restoring && !autoHidden ? decision : 'ok';
}

/**
 * WallQueueItem.access from the reader's decision on the item: all when every action is open to them; clearing when
 * only the tier rule stands in the way, so only the clearing actions are; none for their own item (and, never in the
 * queue, a reader without wall.moderate). Only the item's own author ever sees none, so the list itself is the same for
 * every moderator.
 * 根据读者对内容的判断得出 WallQueueItem.access：所有操作都可用时为 all；只受档位规则限制时为 clearing，此时只能做放行或恢复类操作；
 * 自己的内容（以及不会出现在队列中的、没有 wall.moderate 的读者）为 none。只有内容的作者本人才会看到 none，因此列表本身对每位管理员都相同。
 */
export function wallQueueAccess(decision: WallModerationDecision): WallQueueAccess {
  if (decision === 'ok') return 'all';
  return decision === 'outranked' ? 'clearing' : 'none';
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

/**
 * Counts, reasons and notes of the open reports on one item, newest note first, without anyone's name; urgent when
 * any reason is urgent (isUrgentWallReport).
 * 一条内容的未处理投诉的数量、原因和补充说明，最新的说明在前，不含任何人的姓名；任何一条原因属于紧急原因（isUrgentWallReport）时 urgent 为 true。
 */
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
    urgent: reports.some((report) => isUrgentWallReport(report.reason)),
    reasons,
    notes: sorted.map((report) => report.note).filter((note): note is string => typeof note === 'string' && note !== ''),
    latestAt: sorted[0]?.createdAt ?? '',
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

/**
 * One queue item for moderator `reader`. Every moderator gets the same items in the same order; what differs is
 * `access`, from wallQueueAccess on the post (a post item) or the comment (a comment item): none on the reader's own
 * item, clearing on a signed item whose author the tier rule puts out of reach, all otherwise. An automatic hide has
 * no reason: autoHidden (and comment.hidden.auto) says what happened instead.
 * 面向管理员 `reader` 的一项队列内容。所有管理员得到的内容和顺序都相同；不同的只是 `access`：对帖子类条目按帖子、对评论类条目按评论调用
 * wallQueueAccess 得出——读者自己的内容为 none，按档位规则读者无权处理其作者的实名内容为 clearing，其余为 all。自动隐藏没有理由：
 * 改由 autoHidden（以及 comment.hidden.auto）说明发生了什么。
 */
export function toWallQueueItem(item: WallQueueRecord, reader: WallReader, now: Date = new Date()): WallQueueItem {
  const comment = item.comment;
  const postItem = item.targetType === 'post' || comment === null;
  const commentHidden = comment !== null && comment.hiddenAt !== null;
  const autoHidden = postItem ? item.post.status === 'hidden' && item.post.autoHidden : commentHidden && comment.autoHidden;
  const hiddenReason = autoHidden ? null : postItem ? (item.post.status === 'hidden' ? item.post.moderationReason : null) : commentHidden ? comment.hiddenReason : null;
  return {
    targetType: item.targetType,
    post: toWallPost(item.post, reader, now),
    comment: comment ? toWallComment(comment, reader) : null,
    status: postItem ? item.post.status : commentHidden ? 'hidden' : 'visible',
    holds: postItem && item.post.status === 'pending' ? WALL_HOLD_REASONS.filter((reason) => item.post.holds.includes(reason)) : [],
    autoHidden,
    hiddenReason,
    reports: summarizeWallReports(item.reports),
    muted: item.muted,
    access: wallQueueAccess(postItem ? wallPostDecision(item.post, reader) : wallCommentDecision(comment, reader)),
  };
}

/**
 * A mute as stored, without the member it was placed on, and with the facts the lift decision reads for the reader
 * (`own`, and the author's role for a mute placed from a signed post or comment).
 * 已保存的禁言，不含被禁言的成员；附带解除判断针对读者所读取的信息（`own`，以及来自实名帖子或实名评论的禁言的作者身份）。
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
  /** wall_actions.meta as stored: wallMoveMeta for move_post, null for every other action. */
  /** 保存的 wall_actions.meta：move_post 为 wallMoveMeta，其他操作为 null。 */
  meta: string | null;
  createdAt: string;
}

/** Where a move took a post from and to. */
/** 一次移动把帖子从哪里移到哪里。 */
export interface WallMoveMeta {
  from: WallPlacement;
  to: WallPlacement;
}

/** The wall_actions.meta of a move_post row: JSON {from:{category,kind}, to:{category,kind}}. */
/** move_post 记录的 wall_actions.meta：JSON {from:{category,kind}, to:{category,kind}}。 */
export function wallMoveMeta(move: WallMoveMeta): string {
  return JSON.stringify({ from: { category: move.from.category, kind: move.from.kind }, to: { category: move.to.category, kind: move.to.kind } });
}

function placementOf(value: unknown): WallPlacement | null {
  if (value === null || typeof value !== 'object') return null;
  const { category, kind } = value as { category?: unknown; kind?: unknown };
  if (typeof category !== 'string' || typeof kind !== 'string' || !isWallCategory(category) || !isWallKindOf(category, kind)) return null;
  return { category, kind };
}

/**
 * WallAction.move from a row: the stored meta of a move_post row read back, and null for every other action, for a
 * move logged before the column existed, and for anything that is not a known category and kind on both sides.
 * 从记录得出 WallAction.move：读取 move_post 记录保存的 meta；其他操作、在该列出现之前记录的移动，以及任何一侧不是已知分类和小类的内容，都为 null。
 */
export function readWallMoveMeta(action: WallActionKind, meta: string | null): WallMoveMeta | null {
  if (action !== 'move_post' || meta === null) return null;
  let value: unknown;
  try {
    value = JSON.parse(meta) as unknown;
  } catch {
    return null;
  }
  if (value === null || typeof value !== 'object') return null;
  const from = placementOf((value as { from?: unknown }).from);
  const to = placementOf((value as { to?: unknown }).to);
  return from && to ? { from, to } : null;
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
    move: readWallMoveMeta(action.action, action.meta),
    createdAt: action.createdAt,
  };
}
