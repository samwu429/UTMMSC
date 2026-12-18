/**
 * 表白墙: the club's anonymous confession wall. Limits and shapes shared by the wall screens, its admin section and
 * the API. A post is always anonymous; a comment is anonymous or signed, chosen per comment.
 * Nothing sent to a member ever names the author of anonymous content, except to that author themself and to a
 * holder of wall.reveal who asked for it with a logged reason.
 * 表白墙：社团的匿名表白墙。表白墙页面、其管理板块和接口共用的限制与数据结构。帖子一律匿名；评论可以匿名也可以实名，每条评论单独选择。
 * 发给成员的任何数据都不会透露匿名内容的作者，除了作者本人，以及持有 wall.reveal 并填写理由、留下记录后查看的人。
 */

/** Code points in a confession. */
/** 一条表白的字数上限（按码点计）。 */
export const WALL_POST_MAX = 500;
/** Code points in the optional 致 line, e.g. 致 图书馆三楼的你. */
/** 选填的「致」一行的字数上限（按码点计），例如「致 图书馆三楼的你」。 */
export const WALL_TO_MAX = 24;
/** Code points in a comment. */
/** 一条评论的字数上限（按码点计）。 */
export const WALL_COMMENT_MAX = 300;
/** Posts per page of the wall and of 我的表白. */
/** 表白墙和「我的表白」每页的帖子数。 */
export const WALL_PAGE_SIZE = 20;
/** 热门 looks at posts published in this many days and stops after this many pages. */
/** 「热门」只看最近这么多天发布的帖子，并在这么多页之后停止。 */
export const WALL_HOT_DAYS = 7;
export const WALL_HOT_PAGES = 5;
/** Comments the detail page receives with the post. */
/** 详情页随帖子一起收到的评论数。 */
export const WALL_DETAIL_COMMENTS = 300;
/** Confessions one member may post in a rolling 24 hours. */
/** 每位成员在任意 24 小时内最多发布的表白数。 */
export const WALL_DAILY_POSTS = 5;
/** Reports one member may file in a rolling 24 hours. */
/** 每位成员在任意 24 小时内最多提交的投诉数。 */
export const WALL_DAILY_REPORTS = 20;
/** Distinct open reports that hide a post or comment until a moderator looks at it. */
/** 一条帖子或评论收到这么多个不同成员的未处理投诉后自动隐藏，等待管理员处理。 */
export const WALL_AUTO_HIDE_REPORTS = 3;
/** Posts pinned at the top of the wall at once. */
/** 表白墙顶部同时置顶的帖子数上限。 */
export const WALL_PIN_MAX = 3;
/** Reveals one holder of wall.reveal may make in a rolling 24 hours. */
/** 持有 wall.reveal 的人在任意 24 小时内最多查看作者的次数。 */
export const WALL_DAILY_REVEALS = 10;
export const WALL_REPORT_NOTE_MAX = 200;
export const WALL_MODERATION_REASON_MAX = 200;
/** A reveal needs a written reason of at least this many code points. */
/** 查看作者必须填写至少这么多字的理由。 */
export const WALL_REVEAL_REASON_MIN = 4;
/** Notices per page of 表白墙消息. */
/** 「表白墙消息」每页的条数。 */
export const WALL_NOTICE_PAGE = 30;
/** Entries per page of the moderation queue and of the action log. */
/** 管理队列和操作记录每页的条数。 */
export const WALL_ADMIN_PAGE = 30;
/** Mute lengths a moderator can choose, in days; null is until lifted. */
/** 管理员可以选择的禁言时长（天）；null 表示直到解除。 */
export const WALL_MUTE_DAYS = [1, 7, 30, null] as const;
export type WallMuteDays = (typeof WALL_MUTE_DAYS)[number];

import type { Role } from '../identity/roles';

/** Card colours: quiet paper tones, none of them pink-for-girls or blue-for-boys. */
/** 卡片颜色：安静的纸张色调，没有「女生粉、男生蓝」的暗示。 */
export const WALL_THEMES = ['plum', 'sage', 'sand', 'mist', 'clay', 'ink'] as const;
export type WallTheme = (typeof WALL_THEMES)[number];

/**
 * published: on the wall. pending: waiting for a moderator (contact details, or every post while 发布前审核 is on).
 * hidden: taken down by a moderator, or automatically after WALL_AUTO_HIDE_REPORTS reports. rejected: a pending post
 * a moderator turned down. Deleted posts are never sent.
 * published：已在墙上。pending：等待管理员审核（含联系方式，或开启「发布前审核」时的所有帖子）。hidden：被管理员撤下，
 * 或收到 WALL_AUTO_HIDE_REPORTS 个投诉后自动隐藏。rejected：管理员未通过的待审核帖子。已删除的帖子不会发送。
 */
export const WALL_POST_STATUSES = ['published', 'pending', 'hidden', 'rejected'] as const;
export type WallPostStatus = (typeof WALL_POST_STATUSES)[number];

/** Why a post waits for review. */
/** 帖子等待审核的原因。 */
export const WALL_HOLD_REASONS = ['contact', 'review'] as const;
export type WallHoldReason = (typeof WALL_HOLD_REASONS)[number];

export const WALL_REPORT_REASONS = ['harassment', 'privacy', 'sexual', 'spam', 'other'] as const;
export type WallReportReason = (typeof WALL_REPORT_REASONS)[number];

/** 发布前审核: off publishes at once (posts with contact details still wait); all holds every post. */
/** 发布前审核：off 立即发布（含联系方式的帖子仍需审核）；all 所有帖子都需审核。 */
export const WALL_REVIEW_MODES = ['off', 'all'] as const;
export type WallReviewMode = (typeof WALL_REVIEW_MODES)[number];

export type WallTargetType = 'post' | 'comment';

/** A signed comment's author. Never used for anything anonymous. */
/** 实名评论的作者。从不用于任何匿名内容。 */
export interface WallPerson {
  id: string;
  displayName: string;
  avatarKey: string | null;
  /** The member's real role, so the screens can show the title in either language. */
  /** 成员的真实身份，页面据此用任一语言显示头衔。 */
  role: Role;
  /** roleTitle() of the member, e.g. 主席; null for ordinary members. */
  /** 成员的 roleTitle()，例如「主席」；普通成员为 null。 */
  title: string | null;
}

/**
 * Who wrote a comment, as others see it. anonymous: a name for this post only (alias 0 is the post's author, shown
 * as 楼主; see wallAliasName). signed: the member.
 * 其他人看到的评论作者。anonymous：只在这个帖子里使用的称呼（alias 为 0 表示帖子作者，显示为「楼主」；见 wallAliasName）。
 * signed：成员本人。
 */
export type WallVoice = { kind: 'anonymous'; alias: number } | { kind: 'signed'; person: WallPerson };

/** A moderator's decision, sent only to the content's author. */
/** 管理员的处理结果，只发给内容的作者。 */
export interface WallModeration {
  at: string;
  /** Null when the moderator gave none, and always null when `auto` is true. */
  /** 管理员没有填写时为 null；`auto` 为 true 时一律为 null。 */
  reason: string | null;
  /** Hidden automatically after WALL_AUTO_HIDE_REPORTS reports, not by a person; it waits for a moderator. */
  /** 收到 WALL_AUTO_HIDE_REPORTS 个投诉后自动隐藏，并非某个人的操作；等待管理员处理。 */
  auto?: boolean;
}

export interface WallComment {
  id: string;
  postId: string;
  voice: WallVoice;
  /** The voice of the comment answered, or null for a plain comment or when that comment is gone. */
  /** 被回复评论的作者称呼；普通评论或被回复的评论已不存在时为 null。 */
  replyTo: WallVoice | null;
  replyToCommentId: string | null;
  body: string;
  createdAt: string;
  /** Written by this viewer. Only true for the viewer's own comments; nobody else learns whose a comment is. */
  /** 由这位查看者所写。只对查看者自己的评论为 true；其他人无从得知评论属于谁。 */
  isMine: boolean;
  canDelete: boolean;
  canReport: boolean;
  canModerate: boolean;
  /** Only to the comment's author. */
  /** 只发给评论作者。 */
  clientId?: string;
  /** When the comment is hidden: to its author, and to moderators, who still see hidden comments. */
  /** 评论被隐藏时：发给评论作者，以及仍能看到被隐藏评论的管理员。 */
  hidden?: WallModeration;
}

export interface WallPost {
  id: string;
  body: string;
  /** The 致 line, or null. */
  /** 「致」一行，没有时为 null。 */
  to: string | null;
  theme: WallTheme;
  /** When it reached the wall; for a pending or rejected post, when it was written. */
  /** 上墙时间；待审核或未通过的帖子为撰写时间。 */
  createdAt: string;
  pinned: boolean;
  likeCount: number;
  likedByMe: boolean;
  commentCount: number;
  /** Written by this viewer. Only ever true for the viewer's own posts. */
  /** 由这位查看者所写。只会对查看者自己的帖子为 true。 */
  isMine: boolean;
  canDelete: boolean;
  canReport: boolean;
  /** The viewer may comment and like: the post is published and the viewer is not muted. */
  /** 查看者可以评论和点赞：帖子已发布且查看者未被禁言。 */
  canInteract: boolean;
  /** Holds wall.moderate and the post is not the viewer's own. */
  /** 持有 wall.moderate 且帖子不是查看者自己的。 */
  canModerate: boolean;
  /** Only to the author and to moderators. */
  /** 只发给作者和管理员。 */
  status?: WallPostStatus;
  /** Only to the author and to moderators, while pending. */
  /** 只在待审核期间发给作者和管理员。 */
  holdReason?: WallHoldReason;
  /** Only to the author, when hidden or rejected. */
  /** 只在被隐藏或未通过时发给作者。 */
  moderation?: WallModeration;
  /** Only to the author. */
  /** 只发给作者。 */
  clientId?: string;
}

/** What the viewer may do on the wall right now. */
/** 查看者此刻在表白墙上能做什么。 */
export interface WallViewer {
  /** Until when the viewer may not post, comment or like; 'forever' until a moderator lifts it; null when free. */
  /** 查看者在此之前不能发帖、评论或点赞；'forever' 表示直到管理员解除；未被禁言时为 null。 */
  mutedUntil: string | 'forever' | null;
  muteReason: string | null;
  canModerate: boolean;
  canReveal: boolean;
  canAudit: boolean;
  canManage: boolean;
  reviewMode: WallReviewMode;
  /** Posts the viewer may still publish in the rolling 24 hours. */
  /** 查看者在当前 24 小时内还能发布的帖子数。 */
  postsLeft: number;
}

export type WallSort = 'latest' | 'hot';

export interface WallFeedResponse {
  /** Pinned posts, newest pin first; only on the first page of 最新. */
  /** 置顶帖子，最近置顶的在前；只出现在「最新」的第一页。 */
  pinned: WallPost[];
  posts: WallPost[];
  nextCursor: string | null;
  viewer: WallViewer;
}

export interface WallPostResponse {
  post: WallPost;
  /** Visible comments, oldest first, at most WALL_DETAIL_COMMENTS. */
  /** 可见的评论，最早的在前，最多 WALL_DETAIL_COMMENTS 条。 */
  comments: WallComment[];
  viewer: WallViewer;
}

export interface WallMineResponse {
  posts: WallPost[];
  nextCursor: string | null;
}

export interface CreateWallPostBody {
  clientId: string;
  body: string;
  to?: string | null;
  theme: WallTheme;
}

export interface CreateWallPostResponse {
  post: WallPost;
}

export interface CreateWallCommentBody {
  clientId: string;
  body: string;
  /** Ignored on the viewer's own post, where every comment is 楼主 so the author cannot unmask themself by mistake. */
  /** 在查看者自己的帖子下会被忽略：那里每条评论都是「楼主」，作者不会因误操作暴露自己。 */
  anonymous: boolean;
  replyToCommentId?: string | null;
}

export interface CreateWallCommentResponse {
  comment: WallComment;
  commentCount: number;
}

/** DELETE /wall/comments/:id. */
/** DELETE /wall/comments/:id 的响应。 */
export interface WallCommentRemovedResponse {
  ok: true;
  commentCount: number;
}

/** The state the member wants, so the latest tap wins. */
/** 成员想要的状态，因此以最后一次点击为准。 */
export interface SetWallLikeBody {
  liked: boolean;
}

export interface WallLikeResponse {
  likedByMe: boolean;
  likeCount: number;
}

export interface CreateWallReportBody {
  targetType: WallTargetType;
  targetId: string;
  reason: WallReportReason;
  note?: string | null;
}

/**
 * like: someone liked your post (never says who). comment: a comment on your post. reply: an answer to your comment.
 * approved / rejected: a moderator decided on your pending post. hidden: a moderator, or enough reports, took your
 * post or comment down. restored: it is back. muted: you may not post, comment or like for a while.
 * like：有人为你的表白心动（从不说是谁）。comment：你的帖子有新评论。reply：有人回复了你的评论。approved / rejected：管理员审核了你的待审核帖子。
 * hidden：管理员或足够多的投诉使你的帖子或评论被隐藏。restored：内容已恢复。muted：你在一段时间内不能发帖、评论或点赞。
 */
export const WALL_NOTICE_KINDS = ['like', 'comment', 'reply', 'approved', 'rejected', 'hidden', 'restored', 'muted'] as const;
export type WallNoticeKind = (typeof WALL_NOTICE_KINDS)[number];

export interface WallNotice {
  id: string;
  kind: WallNoticeKind;
  createdAt: string;
  read: boolean;
  postId: string | null;
  commentId: string | null;
  /** comment and reply: who wrote it, as shown on the post. Null for every other kind. */
  /** comment 和 reply：评论者在帖子中显示的称呼。其他类型为 null。 */
  actor: WallVoice | null;
  /** comment and reply: the comment; hidden and rejected: the moderator's reason; muted: the reason. */
  /** comment 和 reply：评论内容；hidden 和 rejected：管理员的理由；muted：禁言理由。 */
  text: string | null;
  /** The first line of the post concerned, so the notice makes sense without opening it. */
  /** 相关帖子的开头，不打开也能看懂这条消息。 */
  postExcerpt: string | null;
  /** muted: until when ('forever' until lifted). */
  /** muted：禁言到何时（'forever' 表示直到解除）。 */
  until?: string | 'forever';
  /** hidden: true when reports hid it automatically, not a moderator; `text` is then null. */
  /** hidden：因投诉自动隐藏而非管理员操作时为 true，此时 `text` 为 null。 */
  auto?: boolean;
}

export interface WallNoticesResponse {
  notices: WallNotice[];
  nextCursor: string | null;
}

export interface WallBadgeResponse {
  unread: number;
}

// ---------------------------------------------------------------------------------------------------------------
// Moderation. Nothing here carries the author of anonymous content; WallRevealResponse is the one exception, and
// only after a logged reveal.
// 管理。这里的数据都不包含匿名内容的作者；WallRevealResponse 是唯一的例外，而且只在留下记录的查看之后。
// ---------------------------------------------------------------------------------------------------------------

/** pending: posts waiting for review. reports: items with open reports. hidden: items taken down. */
/** pending：等待审核的帖子。reports：有未处理投诉的内容。hidden：已被撤下的内容。 */
export const WALL_QUEUE_TABS = ['pending', 'reports', 'hidden'] as const;
export type WallQueueTab = (typeof WALL_QUEUE_TABS)[number];

export interface WallReportSummary {
  /** Open reports on the item, from distinct members. Reporters are never named. */
  /** 该内容未处理的投诉数，来自不同成员。从不显示投诉人。 */
  count: number;
  reasons: Partial<Record<WallReportReason, number>>;
  /** Notes reporters wrote, newest first, without names. */
  /** 投诉人写的补充说明，最新的在前，不含姓名。 */
  notes: string[];
  latestAt: string;
}

export interface WallQueueItem {
  targetType: WallTargetType;
  /** The post itself, or the post a comment is on. */
  /** 帖子本身，或评论所在的帖子。 */
  post: WallPost;
  comment: WallComment | null;
  status: WallPostStatus | 'visible';
  holdReason: WallHoldReason | null;
  /** Hidden automatically by reports rather than by a person. */
  /** 因投诉自动隐藏，而不是由人工隐藏。 */
  autoHidden: boolean;
  hiddenReason: string | null;
  reports: WallReportSummary | null;
  /** Mutes already placed on this item's author from this item. */
  /** 已经因这条内容对其作者施加的禁言。 */
  muted: boolean;
}

export interface WallQueueResponse {
  items: WallQueueItem[];
  nextCursor: string | null;
}

export interface WallModerationBody {
  reason?: string | null;
}

/** POST /wall/moderation/reports/dismiss: closes every open report on one post or comment. */
/** POST /wall/moderation/reports/dismiss：驳回某条帖子或评论上的全部未处理投诉。 */
export interface WallDismissReportsBody {
  targetType: WallTargetType;
  targetId: string;
}

export interface WallMuteBody {
  targetType: WallTargetType;
  targetId: string;
  days: WallMuteDays;
  reason: string;
}

/** A mute as moderators see it: placed on whoever wrote the item, never naming them. */
/** 管理员看到的禁言：施加在内容的作者身上，但从不显示是谁。 */
export interface WallMute {
  id: string;
  targetType: WallTargetType;
  /** The first line of the item it was placed from. */
  /** 施加禁言时所依据内容的开头。 */
  excerpt: string;
  postId: string;
  until: string | 'forever';
  reason: string;
  createdAt: string;
  createdBy: WallPerson | null;
  /** The viewer may lift it: not their own mute, and for a mute placed from a signed comment, the tier rule allows it. */
  /** 查看者可以解除：不是施加在自己身上的禁言；若禁言来自实名评论，还需职位规则允许。 */
  canLift: boolean;
}

export interface WallMutesResponse {
  mutes: WallMute[];
}

export interface WallRevealBody {
  targetType: WallTargetType;
  targetId: string;
  reason: string;
}

export interface WallRevealResponse {
  member: WallPerson;
}

export const WALL_ACTIONS = [
  'approve_post',
  'reject_post',
  'hide_post',
  'restore_post',
  'hide_comment',
  'restore_comment',
  'auto_hide',
  'dismiss_reports',
  'pin_post',
  'unpin_post',
  'mute',
  'unmute',
  'reveal_author',
  'set_review_mode',
] as const;
export type WallActionKind = (typeof WALL_ACTIONS)[number];

/** One line of 操作记录. Never names the author of anonymous content, not even for reveal_author. */
/** 「操作记录」中的一行。从不显示匿名内容的作者，reveal_author 也不例外。 */
export interface WallAction {
  id: string;
  action: WallActionKind;
  /** Null for auto_hide. */
  /** auto_hide 为 null。 */
  actor: WallPerson | null;
  targetType: WallTargetType | null;
  targetId: string | null;
  postId: string | null;
  excerpt: string | null;
  reason: string | null;
  createdAt: string;
}

export interface WallActionsResponse {
  actions: WallAction[];
  nextCursor: string | null;
}

export interface WallSettings {
  reviewMode: WallReviewMode;
}
