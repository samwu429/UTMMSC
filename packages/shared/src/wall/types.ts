/**
 * 表白墙: the club's campus wall. Like the walls Chinese students know, it carries much more than confessions:
 * questions, buy and sell, lost and found, buddies and rides, housing, events and venting (see categories.ts).
 * Limits and shapes shared by the wall screens, its admin section and the API. A post is anonymous or signed, as its
 * category allows; a comment is anonymous or signed, chosen per comment.
 * Nothing sent to a member ever names the author of anonymous content, except to that author themself and to a
 * holder of wall.reveal who asked for it with a logged reason.
 * 表白墙：社团的校园墙。和同学们熟悉的表白墙一样，它承载的远不止表白：求助、二手、失物招领、搭子拼车、租房、活动和树洞（见 categories.ts）。
 * 表白墙页面、其管理板块和接口共用的限制与数据结构。帖子按分类规则匿名或实名；评论可以匿名也可以实名，每条评论单独选择。
 * 发给成员的任何数据都不会透露匿名内容的作者，除了作者本人，以及持有 wall.reveal 并填写理由、留下记录后查看的人。
 */

/** Code points in a post's body. */
/** 帖子正文的字数上限（按码点计）。 */
export const WALL_POST_MAX = 1000;
/** Code points in the optional 致 line, e.g. 致 图书馆三楼的你. */
/** 选填的「致」一行的字数上限（按码点计），例如「致 图书馆三楼的你」。 */
export const WALL_TO_MAX = 24;
/** Code points in a comment. */
/** 一条评论的字数上限（按码点计）。 */
export const WALL_COMMENT_MAX = 300;
/** Posts per page of the wall, of search and of 我的帖子. */
/** 表白墙、搜索和「我的帖子」每页的帖子数。 */
export const WALL_PAGE_SIZE = 20;
/** 热门 looks at posts published in this many days and stops after this many pages. */
/** 「热门」只看最近这么多天发布的帖子，并在这么多页之后停止。 */
export const WALL_HOT_DAYS = 7;
export const WALL_HOT_PAGES = 5;
/** Comments the detail page receives with the post. */
/** 详情页随帖子一起收到的评论数。 */
export const WALL_DETAIL_COMMENTS = 300;
/** Posts one member may publish in a rolling 24 hours. */
/** 每位成员在任意 24 小时内最多发布的帖子数。 */
export const WALL_DAILY_POSTS = 5;
/** Reports one member may file in a rolling 24 hours. */
/** 每位成员在任意 24 小时内最多提交的投诉数。 */
export const WALL_DAILY_REPORTS = 20;
/**
 * Distinct open reports that hide a post or comment until a moderator looks at it. An urgent reason
 * (WALL_URGENT_REPORT_REASONS) hides it on the first report. Only reporters who joined at least
 * WALL_REPORTER_MIN_DAYS ago count, one reporter's urgent reports hide at most WALL_URGENT_HIDES_PER_DAY items a
 * day, and non-urgent reports never hide what a moderator approved or restored.
 * 一条帖子或评论收到这么多个不同成员的未处理投诉后自动隐藏，等待管理员处理。紧急原因（WALL_URGENT_REPORT_REASONS）第一次投诉就隐藏。
 * 只有加入满 WALL_REPORTER_MIN_DAYS 天的投诉人才计入；同一投诉人的紧急投诉每天最多隐藏 WALL_URGENT_HIDES_PER_DAY 条内容；
 * 非紧急投诉不会隐藏管理员已经通过或恢复的内容。
 */
export const WALL_AUTO_HIDE_REPORTS = 3;
export const WALL_REPORTER_MIN_DAYS = 14;
export const WALL_URGENT_HIDES_PER_DAY = 3;
/** Comments one member may write in a rolling hour. */
/** 每位成员在任意一小时内最多发表的评论数。 */
export const WALL_COMMENTS_PER_HOUR = 30;
/** A post repeating one of the author's own from the last this many days is refused (擦亮 exists for that). */
/** 与作者自己最近这么多天内的帖子重复的新帖子会被拒绝（需要顶帖时请用「擦亮」）。 */
export const WALL_DUPLICATE_DAYS = 7;
/** Open listings one member may have at once, per category. */
/** 每位成员在各分类中同时进行中的帖子数上限。 */
export const WALL_ACTIVE_LISTINGS: Readonly<Partial<Record<WallCategory, number>>> = { market: 10, buddy: 3, housing: 2 };
/** 擦亮 moves an open listing back to the top and restarts its expiry, once in this many days. */
/** 「擦亮」把进行中的帖子重新顶到最前并重新计算过期时间，每这么多天一次。 */
export const WALL_BUMP_DAYS = 7;
/** Search terms, in code points. */
/** 搜索词的长度范围（按码点计）。 */
export const WALL_SEARCH_MIN = 2;
export const WALL_SEARCH_MAX = 40;
/**
 * Wall images: the phone re-encodes every photo to a JPEG at most WALL_IMAGE_LONG_EDGE on the long edge, plus a
 * WALL_IMAGE_PREVIEW_EDGE preview, so no camera metadata (GPS) survives; the API accepts JPEG only and strips
 * metadata again.
 * 表白墙图片：手机把每张照片重新编码为长边不超过 WALL_IMAGE_LONG_EDGE 的 JPEG，另加一张 WALL_IMAGE_PREVIEW_EDGE 的预览图，
 * 因此不会保留任何相机元数据（GPS）；接口只接受 JPEG，并会再次去除元数据。
 */
export const WALL_IMAGE_MAX_BYTES = 3 * 1024 * 1024;
export const WALL_IMAGE_LONG_EDGE = 2048;
export const WALL_IMAGE_PREVIEW_EDGE = 720;
export const WALL_IMAGE_DIMENSION_MAX = 4096;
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
import type { WallCategory, WallDetails, WallKind, WallPostState } from './categories';

/** Card colours: quiet paper tones, none of them pink-for-girls or blue-for-boys. */
/** 卡片颜色：安静的纸张色调，没有「女生粉、男生蓝」的暗示。 */
export const WALL_THEMES = ['plum', 'sage', 'sand', 'mist', 'clay', 'ink'] as const;
export type WallTheme = (typeof WALL_THEMES)[number];

/**
 * published: on the wall. pending: waiting for a moderator (see WALL_HOLD_REASONS).
 * hidden: taken down by a moderator, or automatically after WALL_AUTO_HIDE_REPORTS reports. rejected: a pending post
 * a moderator turned down. Deleted posts are never sent.
 * published：已在墙上。pending：等待管理员审核（含联系方式，或开启「发布前审核」时的所有帖子）。hidden：被管理员撤下，
 * 或收到 WALL_AUTO_HIDE_REPORTS 个投诉后自动隐藏。rejected：管理员未通过的待审核帖子。已删除的帖子不会发送。
 */
export const WALL_POST_STATUSES = ['published', 'pending', 'hidden', 'rejected'] as const;
export type WallPostStatus = (typeof WALL_POST_STATUSES)[number];

/**
 * Why a post waits for review (a post may have several; see wallPostHolds). contact: someone's phone, WeChat and
 * the like where the category does not allow it. link: any link. keyword: words of contract cheating, money moving
 * or sexual offers. image: images that need a look first. category: a kind that is always reviewed (租房, 捞人, 避雷,
 * 活动). review: 发布前审核 is on.
 * 帖子等待审核的原因（一条帖子可能有多个，见 wallPostHolds）。contact：在不允许的分类中出现电话、微信等联系方式。link：任何链接。
 * keyword：代写代考、换汇跑分或色情交易相关的词。image：需要先看一眼的图片。category：总是需要审核的小类（租房、捞人、避雷、活动）。
 * review：开启了「发布前审核」。
 */
export const WALL_HOLD_REASONS = ['contact', 'link', 'keyword', 'image', 'category', 'review'] as const;
export type WallHoldReason = (typeof WALL_HOLD_REASONS)[number];

/** In the order the report sheet lists them: the urgent ones first. */
/** 按投诉面板中的显示顺序排列：紧急原因在前。 */
export const WALL_REPORT_REASONS = ['about_me', 'privacy', 'sexual', 'threat', 'harassment', 'scam', 'cheating', 'spam', 'rumour', 'other'] as const;
export type WallReportReason = (typeof WALL_REPORT_REASONS)[number];
/** Harm that cannot wait: one report hides the item until a moderator looks at it. */
/** 不能等待的伤害：一次投诉就会隐藏内容，直到管理员处理。 */
export const WALL_URGENT_REPORT_REASONS: readonly WallReportReason[] = ['about_me', 'privacy', 'sexual', 'threat'];
export function isUrgentWallReport(reason: WallReportReason): boolean {
  return WALL_URGENT_REPORT_REASONS.includes(reason);
}

/** 发布前审核: off publishes at once (posts with other holds still wait); all holds every post. */
/** 发布前审核：off 立即发布（有其他审核原因的帖子仍需审核）；all 所有帖子都需审核。 */
export const WALL_REVIEW_MODES = ['off', 'all'] as const;
export type WallReviewMode = (typeof WALL_REVIEW_MODES)[number];

export type WallTargetType = 'post' | 'comment';

/** The author of a signed post or comment. Never used for anything anonymous. */
/** 实名帖子或实名评论的作者。从不用于任何匿名内容。 */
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
 * as 楼主; see wallAliasName). signed: the member; `op` is true when they wrote the (signed) post, so the screens add
 * the 楼主 tag. On an anonymous post the author always comments as alias 0; on a signed post always signed.
 * 其他人看到的评论作者。anonymous：只在这个帖子里使用的称呼（alias 为 0 表示帖子作者，显示为「楼主」；见 wallAliasName）。
 * signed：成员本人；`op` 为 true 表示此人就是（实名）帖子的作者，页面会加上「楼主」标签。在匿名帖下，作者始终以编号 0 评论；
 * 在实名帖下始终实名评论。
 */
export type WallVoice = { kind: 'anonymous'; alias: number } | { kind: 'signed'; person: WallPerson; op?: boolean };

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

/** One image of a post. Served by GET /wall/media/:name?t=<WallViewer.mediaToken>, see wallMediaName. */
/** 帖子的一张图片。通过 GET /wall/media/:name?t=<WallViewer.mediaToken> 获取，见 wallMediaName。 */
export interface WallMedia {
  /** wall/<32 hex>.jpg */
  /** wall/<32 位十六进制>.jpg */
  key: string;
  /** The WALL_IMAGE_PREVIEW_EDGE JPEG, also wall/<32 hex>.jpg. */
  /** 长边 WALL_IMAGE_PREVIEW_EDGE 的 JPEG 预览图，同样是 wall/<32 hex>.jpg。 */
  previewKey: string;
  width: number;
  height: number;
  /**
   * Only on the viewer's own post while it is not published (pending, hidden or rejected): a token for this image and
   * its preview alone, used in place of the viewer's mediaToken. The viewer's mediaToken serves published posts only,
   * so a copied image link can never be used to test who wrote a post that is not on the wall.
   * 仅出现在查看者自己的、尚未发布（待审核、已隐藏或未通过）的帖子上：只对这张图片及其预览图有效的令牌，用来代替查看者的 mediaToken。
   * 查看者的 mediaToken 只能打开已发布帖子的图片，因此复制出去的图片链接永远无法用来试探不在墙上的帖子是谁写的。
   */
  token?: string;
}

/** POST /wall/media: one uploaded JPEG (a photo or its preview), not yet on a post. */
/** POST /wall/media：上传的一张 JPEG（照片或其预览图），尚未用于帖子。 */
export interface WallUploadResponse {
  key: string;
  width: number;
  height: number;
}

/** The URL name of a wall image key: wall/<hex>.jpg becomes <hex>.jpg. */
/** 表白墙图片 key 在网址中的名称：wall/<hex>.jpg 变为 <hex>.jpg。 */
export function wallMediaName(key: string): string {
  return key.startsWith('wall/') ? key.slice('wall/'.length) : key;
}

/** A key the API issues for wall images: wall/ and 32 lower-case hex digits, .jpg. */
/** 接口为表白墙图片生成的 key：wall/ 加 32 位小写十六进制数字，扩展名 .jpg。 */
export const WALL_MEDIA_KEY_PATTERN = /^wall\/[0-9a-f]{32}\.jpg$/;

export interface WallPost {
  id: string;
  category: WallCategory;
  kind: WallKind;
  /** Signed or anonymous. Anonymous posts never carry `author`, not even for moderators. */
  /** 实名或匿名。匿名帖子从不包含 `author`，管理员也看不到。 */
  anonymous: boolean;
  /** The member who signed the post; null for every anonymous post. */
  /** 实名发帖的成员；匿名帖子一律为 null。 */
  author: WallPerson | null;
  /** Required in 二手, 失物, 租房 and 活动; null elsewhere. */
  /** 二手、失物、租房和活动必填；其他分类为 null。 */
  title: string | null;
  /** May be empty when the category has a title. */
  /** 分类有标题时可以为空。 */
  body: string;
  /** The 致 line (表白 only), or null. */
  /** 「致」一行（仅限表白），没有时为 null。 */
  to: string | null;
  details: WallDetails;
  media: WallMedia[];
  /** The colour shown: the category's own, or the poster's pick in 表白 and 树洞 (wallThemeFor). */
  /** 显示的颜色：分类固定的颜色，或在「表白」「树洞」中由发帖人选择的颜色（wallThemeFor）。 */
  theme: WallTheme;
  /** When it reached the wall; for a pending or rejected post, when it was written. */
  /** 上墙时间；待审核或未通过的帖子为撰写时间。 */
  createdAt: string;
  /** The latest 擦亮, or null. */
  /** 最近一次「擦亮」的时间，没有时为 null。 */
  bumpedAt: string | null;
  state: WallPostState;
  resolvedAt: string | null;
  /** When an open post stops being current, or null when it never does. */
  /** 进行中的帖子何时失效；永不失效时为 null。 */
  expiresAt: string | null;
  pinned: boolean;
  likeCount: number;
  likedByMe: boolean;
  commentCount: number;
  /** Written by this viewer. Only ever true for the viewer's own posts. */
  /** 由这位查看者所写。只会对查看者自己的帖子为 true。 */
  isMine: boolean;
  canDelete: boolean;
  canReport: boolean;
  /** The viewer may comment: the post is published and the viewer is not muted. */
  /** 查看者可以评论：帖子已发布且查看者未被禁言。 */
  canInteract: boolean;
  /** canInteract, and the category is not a listing (listings have no 心动). */
  /** 满足 canInteract，且分类不是信息类（信息类帖子没有「心动」）。 */
  canLike: boolean;
  /** Holds wall.moderate, the post is not the viewer's own, and for a signed post the tier rule allows it. */
  /** 持有 wall.moderate、帖子不是查看者自己的，且实名帖还需职位规则允许。 */
  canModerate: boolean;
  /** The author may mark it resolved or reopen it: published, and the kind has a resolved wording. */
  /** 作者可以标记为已解决或重新开放：帖子已发布，且该小类有「已解决」的说法。 */
  canResolve: boolean;
  /** The author may 擦亮 now: a published, unresolved post in a bumpable category, WALL_BUMP_DAYS after the last. */
  /** 作者现在可以擦亮：已发布、未标记解决、属于可擦亮的分类，且距上次已满 WALL_BUMP_DAYS 天。 */
  canBump: boolean;
  /** To the author of a bumpable post that cannot be bumped yet: when it can. */
  /** 发给暂时不能擦亮的可擦亮帖子的作者：何时可以擦亮。 */
  bumpAvailableAt?: string;
  /** Only to the author and to moderators. */
  /** 只发给作者和管理员。 */
  status?: WallPostStatus;
  /** Only to the author and to moderators, while pending: every reason it waits, in WALL_HOLD_REASONS order. */
  /** 只在待审核期间发给作者和管理员：等待审核的全部原因，按 WALL_HOLD_REASONS 的顺序。 */
  holds?: WallHoldReason[];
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
  /** The viewer's posts with images wait for review: no published image post yet, or joined in the last 14 days. */
  /** 查看者带图片的帖子需要审核：还没有已发布的带图帖子，或加入不满 14 天。 */
  imagesReviewed: boolean;
  /**
   * The token for GET /wall/media/:name?t=, valid until the second UTC midnight. It opens the images of published posts
   * only; for a holder of wall.moderate it opens the images of every post that is not deleted. The viewer's own posts
   * that are not published carry their own per-image token (WallMedia.token).
   * GET /wall/media/:name?t= 使用的令牌，有效期到第二个 UTC 零点。它只能打开已发布帖子的图片；持有 wall.moderate 的人可以打开所有未删除帖子的图片。
   * 查看者自己尚未发布的帖子，其图片各自带有专用令牌（WallMedia.token）。
   */
  mediaToken: string;
}

/**
 * GET /wall/posts?sort=&category=&open=&cursor=. 热门 leaves out listings and posts that are resolved or expired;
 * asking for 热门 in a listing category is refused. open=1 leaves out resolved and expired posts.
 * GET /wall/posts?sort=&category=&open=&cursor=。「热门」不包括信息类帖子以及已解决或已过期的帖子；在信息类分类中请求「热门」会被拒绝。
 * open=1 不包括已解决和已过期的帖子。
 */
export type WallSort = 'latest' | 'hot';

export interface WallFeedResponse {
  /** Pinned posts in the category asked for (all when none), newest pin first; only on the first page of 最新. */
  /** 所请求分类中的置顶帖子（未指定分类时为全部），最近置顶的在前；只出现在「最新」的第一页。 */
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
  /** Same as WallViewer.mediaToken, so 我的帖子 can show images when it is the first wall page opened. */
  /** 与 WallViewer.mediaToken 相同，使「我的帖子」作为第一个打开的表白墙页面时也能显示图片。 */
  mediaToken: string;
}

/** GET /wall/search?q=&category=&cursor=: published posts whose text contains q, newest first. */
/** GET /wall/search?q=&category=&cursor=：文字中包含 q 的已发布帖子，最新的在前。 */
export interface WallSearchResponse {
  posts: WallPost[];
  nextCursor: string | null;
  viewer: WallViewer;
}

export interface CreateWallPostBody {
  clientId: string;
  category: WallCategory;
  kind: WallKind;
  /** Must be false in a signed_only category. */
  /** 在只能实名的分类中必须为 false。 */
  anonymous: boolean;
  /** Required where the category has a title; ignored elsewhere. */
  /** 分类有标题时必填；其他分类会被忽略。 */
  title?: string | null;
  body: string;
  /** 表白 only; ignored elsewhere. */
  /** 仅限表白；其他分类会被忽略。 */
  to?: string | null;
  details?: WallDetails;
  /** Used in 表白 and 树洞; the other categories have their own colour. */
  /** 用于表白和树洞；其他分类有固定的颜色。 */
  theme?: WallTheme;
  /** Uploads from POST /wall/media by this member, unused, at most the category's maxImages. */
  /** 由本人通过 POST /wall/media 上传且尚未使用的图片，最多为分类的 maxImages 张。 */
  media?: WallMedia[];
}

/** POST /wall/posts/:id/resolve: the author marks the post 已出 / 已找到 / … (true) or reopens it (false). */
/** POST /wall/posts/:id/resolve：作者把帖子标记为「已出 / 已找到 / …」（true）或重新开放（false）。 */
export interface SetWallResolvedBody {
  resolved: boolean;
}

/** POST /wall/posts/:id/resolve and POST /wall/posts/:id/bump. */
/** POST /wall/posts/:id/resolve 和 POST /wall/posts/:id/bump 的响应。 */
export interface WallPostUpdatedResponse {
  post: WallPost;
}

export interface CreateWallPostResponse {
  post: WallPost;
}

export interface CreateWallCommentBody {
  clientId: string;
  body: string;
  /**
   * Ignored on the viewer's own post: on an anonymous post every comment is 楼主, so the author cannot unmask
   * themself by mistake; on a signed post every comment is signed.
   * 在查看者自己的帖子下会被忽略：匿名帖下每条评论都是「楼主」，作者不会因误操作暴露自己；实名帖下每条评论都是实名。
   */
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
 * like：有人为你的帖子心动（从不说是谁）。comment：你的帖子有新评论。reply：有人回复了你的评论。approved / rejected：管理员审核了你的待审核帖子。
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
  /** At least one open report has an urgent reason; the reports tab lists these first. */
  /** 至少有一条未处理投诉属于紧急原因；「投诉」标签页把这些排在前面。 */
  urgent: boolean;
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
  /** Every reason a pending post waits; empty otherwise. */
  /** 待审核帖子等待的全部原因；其他情况为空。 */
  holds: WallHoldReason[];
  /** Hidden automatically by reports rather than by a person. */
  /** 因投诉自动隐藏，而不是由人工隐藏。 */
  autoHidden: boolean;
  hiddenReason: string | null;
  reports: WallReportSummary | null;
  /** Mutes already placed on this item's author from this item. */
  /** 已经因这条内容对其作者施加的禁言。 */
  muted: boolean;
  /**
   * What the viewer may do with this item. Every moderator sees the same list, so a missing item never tells one
   * moderator that another wrote it; the server refuses what this does not allow.
   * 查看者可以对这条内容做什么。所有管理员看到的列表完全相同，因此少了某一条永远不会让一位管理员推断出是另一位写的；此处不允许的操作，接口也会拒绝。
   */
  access: WallQueueAccess;
}

/**
 * all: every action. clearing: only the actions that put an item back or let it through (approve_post, dismiss_reports,
 * and restore_post / restore_comment when reports placed the hide; a person's hide is undone only by someone who could
 * have placed it), for a signed item whose author the viewer does not outrank. none: the viewer wrote it (only they
 * see this value), or a mute on them.
 * all：所有操作。clearing：只能做放行或恢复类操作（approve_post、dismiss_reports，以及隐藏由投诉造成时的 restore_post / restore_comment；
 * 人工隐藏只能由有权隐藏它的人撤销），用于查看者职位不高于作者的实名内容。none：查看者本人写的（只有本人会看到这个值），或施加在本人身上的禁言。
 */
export type WallQueueAccess = 'all' | 'clearing' | 'none';

/** The actions WallQueueAccess 'clearing' still allows. */
/** WallQueueAccess 为 'clearing' 时仍然允许的操作。 */
export const WALL_CLEARING_ACTION_KINDS = ['approve_post', 'restore_post', 'restore_comment', 'dismiss_reports'] as const;

export interface WallQueueResponse {
  items: WallQueueItem[];
  nextCursor: string | null;
  /** The moderator's wall media token, for the images of the posts listed. */
  /** 管理员的表白墙媒体令牌，用于显示所列帖子的图片。 */
  mediaToken: string;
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
  /** The viewer may lift it: not their own mute, and for a mute placed from a signed post or comment, the tier rule allows it. */
  /** 查看者可以解除：不是施加在自己身上的禁言；若禁言来自实名帖子或实名评论，还需职位规则允许。 */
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
  'move_post',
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
  /** For move_post: the category and kind before and after; null for every other action. */
  /** move_post 时为移动前后的分类和小类；其他操作为 null。 */
  move: { from: WallPlacement; to: WallPlacement } | null;
  createdAt: string;
}

export interface WallPlacement {
  category: WallCategory;
  kind: WallKind;
}

export interface WallActionsResponse {
  actions: WallAction[];
  nextCursor: string | null;
}

export interface WallSettings {
  reviewMode: WallReviewMode;
}

/**
 * POST /wall/moderation/posts/:id/move: a moderator files a post under another category and kind. Fields the new
 * category does not take are dropped. Refused when an anonymous post would land in a signed_only category, or when
 * it has more images than the new category allows. Logged as move_post.
 * POST /wall/moderation/posts/:id/move：管理员把帖子移到另一个分类和小类。新分类不接受的字段会被丢弃。若匿名帖会被移到只能实名的分类，
 * 或图片数超过新分类的上限，则拒绝。记录为 move_post。
 */
export interface WallMoveBody {
  category: WallCategory;
  kind: WallKind;
  reason?: string | null;
}
