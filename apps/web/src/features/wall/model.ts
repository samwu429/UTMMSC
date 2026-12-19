import {
  WALL_CATEGORY_SPECS,
  defaultWallKind,
  isWallCategory,
  normalizeWallText,
  readWallDetails,
  wallDefaultAnonymous,
  wallIdentityAllowed,
  wallLine,
  type CreateWallPostBody,
  type WallCategory,
  type WallComment,
  type WallDetailField,
  type WallDetails,
  type WallKind,
  type WallMedia,
  type WallNotice,
  type WallPerson,
  type WallPost,
  type WallSort,
  type WallTheme,
  type WallViewer,
  type WallVoice,
} from '@utmmsc/shared';

/**
 * The web state of 表白墙 and the contract between its parts: the wall store keeps WallState, the pages render
 * cards and comment views built from it. Plain data and pure helpers only; nothing here touches window or
 * document at import time, so state/wallModel.ts can be tested in Node.
 * Nothing here ever holds who wrote an anonymous post or comment: the server never sends it, and the only
 * "mine" the web knows is the isMine flag the server computed.
 * 表白墙网页端的状态，以及各部分之间的约定：表白墙 store 保存 WallState，页面根据它渲染卡片和评论。这里只有普通数据和纯函数；
 * 导入时不访问 window 或 document，因此 state/wallModel.ts 可以在 Node 中测试。
 * 这里从不保存匿名帖子或评论的作者：服务器从不发送它，网页唯一知道的「我的」是服务器算好的 isMine。
 */

/** Message type the service worker posts to open windows after any wall push; push-sw.js repeats it. */
/** 任何表白墙推送之后，Service Worker 发给已打开窗口的消息类型；push-sw.js 中有同样的值。 */
export const WALL_PUSH_MESSAGE = 'utmmsc:wall';

/* Paths */
/* 路径 */

export const WALL_HOME_PATH = '/discover/wall';
export const WALL_NEW_PATH = '/discover/wall/new';
export const WALL_MINE_PATH = '/discover/wall/mine';
export const WALL_NOTICES_PATH = '/discover/wall/notices';
export const WALL_SEARCH_PATH = '/discover/wall/search';

/** The composer, opened on a category when one is given (?category=market), else on the category picker. */
/** 发帖页；给出分类时直接打开该分类（?category=market），否则先选择分类。 */
export function wallNewPath(category?: WallCategory | null): string {
  return category ? `${WALL_NEW_PATH}?category=${encodeURIComponent(category)}` : WALL_NEW_PATH;
}

/** The ?category= of a wall address, or null when absent or not a category. */
/** 表白墙地址中的 ?category=；没有或不是有效分类时为 null。 */
export function readWallCategoryParam(value: string | null | undefined): WallCategory | null {
  return isWallCategory(value) ? value : null;
}

/** /discover/wall/:id, with ?comment= to bring one comment into view. */
/** /discover/wall/:id；带 ?comment= 时把对应的评论滚动到可见处。 */
export function wallPostPath(postId: string, commentId?: string | null): string {
  const path = `${WALL_HOME_PATH}/${encodeURIComponent(postId)}`;
  return commentId ? `${path}?comment=${encodeURIComponent(commentId)}` : path;
}

/**
 * Router state of a link into the detail page, naming the page it came from, so the back control can say where
 * it returns. A push or a typed address carries none.
 * 进入详情页的链接所带的路由状态，写明来自哪个页面，返回按钮因此能说明返回到哪里。推送或手动输入的地址不带这个状态。
 */
export interface WallLinkState {
  from: 'wall' | 'mine' | 'notices' | 'search';
}

export function readWallLinkState(state: unknown): WallLinkState['from'] | null {
  const from = (state as Partial<WallLinkState> | null)?.from;
  return from === 'wall' || from === 'mine' || from === 'notices' || from === 'search' ? from : null;
}

/**
 * Where the composer goes once 发布 has an answer, and what it says. Still open: a post on the wall opens, a held
 * one opens 我的帖子 with a toast. Left meanwhile (取消 or Back while it was sending): nothing moves, since the
 * member is elsewhere now and the lists already have the post; a toast only says it went.
 * 「发布」有结果后发帖页去哪里、说什么。页面仍打开时：已上墙的打开帖子，等待审核的打开「我的帖子」并给出提示。发送期间已经离开
 * （点了「取消」或返回）时：不跳转，因为成员已经在别处，而列表中已经有这条帖子；只用提示告诉他已经发出。
 */
export function afterWallPublish(
  outcome: { status: 'published' | 'pending'; postId: string },
  stillOpen: boolean,
): { go: string | null; toast: 'posted' | 'review' | null } {
  if (!stillOpen) return { go: null, toast: outcome.status === 'pending' ? 'review' : 'posted' };
  return outcome.status === 'published' ? { go: wallPostPath(outcome.postId), toast: null } : { go: WALL_MINE_PATH, toast: 'review' };
}

/* Lists */
/* 列表 */

/**
 * What a feed shows: 最新 or 热门, one category or all (null), and for a listing category whether only open posts
 * show (只看进行中). 全部 and the other categories have no open switch; a listing has no 热门.
 * 信息流显示的内容：「最新」或「热门」，某个分类或全部（null），以及信息类分类是否「只看进行中」。「全部」和其他分类没有这个开关；
 * 信息类分类没有「热门」。
 */
export interface WallFeedQuery {
  sort: WallSort;
  category: WallCategory | null;
  open: boolean;
}

/** A feed list, by its query: feed:latest:all, feed:hot:crush, feed:latest:market:open. */
/** 按查询区分的信息流列表：feed:latest:all、feed:hot:crush、feed:latest:market:open。 */
export type WallFeedKey = `feed:${WallSort}:${WallCategory | 'all'}` | `feed:latest:${WallCategory}:open`;

/** A feed, 我的帖子, or the search results (one list, for the query in WallState.searchQuery). */
/** 信息流、「我的帖子」，或搜索结果（只有一个列表，对应 WallState.searchQuery 中的查询）。 */
export type WallListKey = WallFeedKey | 'mine' | 'search';

/** Whether posts in the category are listings: no 心动, not in 热门, and an 只看进行中 switch. */
/** 该分类的帖子是否为信息类：没有「心动」，不进「热门」，并有「只看进行中」开关。 */
export function isWallListing(category: WallCategory | null): boolean {
  return category !== null && WALL_CATEGORY_SPECS[category].listing;
}

/**
 * The one query a choice of chip, sort and switch stands for: a listing is always 最新 and keeps its switch; every
 * other choice drops the switch. So two choices that show the same posts share one list.
 * 标签、排序和开关的一组选择所代表的唯一查询：信息类分类总是「最新」并保留开关；其他选择都不带开关。显示同样帖子的两组选择因此共用一个列表。
 */
export function wallFeedQuery(sort: WallSort, category: WallCategory | null, open: boolean): WallFeedQuery {
  if (isWallListing(category)) return { sort: 'latest', category, open };
  return { sort, category, open: false };
}

export function wallFeedKey(query: WallFeedQuery): WallFeedKey {
  const { sort, category, open } = wallFeedQuery(query.sort, query.category, query.open);
  if (category && open) return `feed:latest:${category}:open`;
  return `feed:${sort}:${category ?? 'all'}`;
}

/** The query of a feed key, or null for 我的帖子 and the search results. */
/** 信息流列表 key 对应的查询；「我的帖子」和搜索结果为 null。 */
export function wallFeedQueryOf(key: WallListKey): WallFeedQuery | null {
  if (!key.startsWith('feed:')) return null;
  const [, sort, category, open] = key.split(':');
  return { sort: sort === 'hot' ? 'hot' : 'latest', category: readWallCategoryParam(category), open: open === 'open' };
}

/** 最新 of every category, the list the wall opens on and the one a new post joins first. */
/** 全部分类的「最新」：表白墙打开时显示的列表，也是新帖子首先加入的列表。 */
export const WALL_LATEST_KEY: WallFeedKey = 'feed:latest:all';

/** A list key, where a bare sort (v1's keys) means that sort of 全部. */
/** 列表 key；单独的排序（v1 的 key）表示「全部」的该排序。 */
export function wallListKey(key: WallListKey | WallSort): WallListKey {
  if (key === 'latest' || key === 'hot') return wallFeedKey({ sort: key, category: null, open: false });
  return key;
}

/** The search the results list holds: a term already put through wallLine, and a category or all. */
/** 搜索结果列表对应的搜索：已经过 wallLine 处理的搜索词，以及某个分类或全部。 */
export interface WallSearchQuery {
  q: string;
  category: WallCategory | null;
}

export type LoadState = 'idle' | 'loading' | 'failed';

export interface WallList {
  key: WallListKey;
  /** Post ids in display order, pinned ones excluded. */
  /** 按显示顺序排列的帖子 id，不含置顶的帖子。 */
  ids: string[];
  /** Pinned post ids, newest pin first; only 最新 has them. */
  /** 置顶帖子的 id，最近置顶的在前；只有「最新」有。 */
  pinned: string[];
  nextCursor: string | null;
  status: 'idle' | 'loading' | 'ready' | 'error';
  /** Page 1 is being fetched again over content already shown. */
  /** 已有内容显示时正在重新获取第一页。 */
  refreshing: boolean;
  more: LoadState;
  /** The localized message of the last failure of page 1. */
  /** 第一页最近一次失败的提示（已本地化）。 */
  error: string | null;
  loadedAt: number | null;
}

export function emptyWallList(key: WallListKey): WallList {
  return { key, ids: [], pinned: [], nextCursor: null, status: 'idle', refreshing: false, more: 'idle', error: null, loadedAt: null };
}

/* Detail */
/* 详情 */

export interface WallDetail {
  /** unavailable: the server answered the 404 every unseen post gets, or the post was deleted here. */
  /** unavailable：服务器给出了所有不可见帖子都会得到的 404，或帖子已在本设备删除。 */
  status: 'idle' | 'loading' | 'ready' | 'error' | 'unavailable';
  /** Server comments, oldest first. */
  /** 服务器的评论，最早的在前。 */
  comments: WallComment[];
  refreshing: boolean;
  error: string | null;
  loadedAt: number | null;
}

export function emptyWallDetail(): WallDetail {
  return { status: 'idle', comments: [], refreshing: false, error: null, loadedAt: null };
}

/* Comments */
/* 评论 */

/**
 * How a comment of this device renders before the server has it. Anonymous: the alias the viewer already has on
 * the post (0, 楼主, on their own anonymous post), or null for a first anonymous comment whose alias the server has
 * not given yet. Signed: the viewer, as they chose to be seen, or as the author of their own signed post (`op`).
 * Never the viewer's name for an anonymous comment.
 * 本设备的评论在服务器收到之前的显示方式。匿名：查看者在这条帖子下已有的称呼（自己的匿名帖为 0，即「楼主」），第一次匿名评论时服务器
 * 尚未分配称呼，为 null。实名：查看者本人，这是他自己的选择；或作为自己实名帖的作者（`op`）。匿名评论绝不显示查看者的名字。
 */
export type LocalVoice = { kind: 'anonymous'; alias: number | null } | { kind: 'signed'; person: WallPerson; op?: boolean };

/** The comment a reply answers, with its voice as the post shows it. */
/** 回复所针对的评论，以及它在帖子中显示的称呼。 */
export interface WallReplyTarget {
  commentId: string;
  voice: WallVoice;
}

/** A comment written here that the server has not confirmed yet. */
/** 在本设备写下、服务器尚未确认的评论。 */
export interface LocalWallComment {
  clientId: string;
  postId: string;
  body: string;
  /** What is asked of the server; ignored on the viewer's own post, which is always 楼主 (signed on a signed post). */
  /** 向服务器请求的方式；在查看者自己的帖子下会被忽略，那里永远是「楼主」（实名帖下为实名）。 */
  anonymous: boolean;
  voice: LocalVoice;
  replyTo: WallReplyTarget | null;
  createdAt: string;
  status: 'sending' | 'waiting' | 'failed';
  /** Why the last attempt failed, localized. */
  /** 上次失败的原因（已本地化）。 */
  failure: string | null;
  /** False after a refusal a resend cannot change, such as contact details; the row then offers 删除 only. */
  /** 遇到重发也改变不了的拒绝（例如含有联系方式）后为 false；这一行此时只提供「删除」。 */
  retryable: boolean;
  /** Coming back online resent it once by itself. */
  /** 恢复联网时已自动重发过一次。 */
  autoRetried: boolean;
}

/** What the detail page lists: the server's comments, then this device's pending ones. */
/** 详情页列出的内容：服务器的评论，然后是本设备尚未完成的评论。 */
export type WallCommentView = { type: 'server'; key: string; comment: WallComment } | { type: 'local'; key: string; local: LocalWallComment };

/* Likes */
/* 心动 */

/** This device's wish for 心动 on one post, so the last tap wins over slow answers. */
/** 本设备对某条帖子「心动」的意愿，以最后一次点击为准，不受慢一步的回复影响。 */
export interface LikeIntent {
  desired: boolean;
  /** What the server last said (likedByMe). */
  /** 服务器最近一次的结果（likedByMe）。 */
  confirmed: boolean;
  inFlight: boolean;
  /** Failed attempts for the current desired state; after LIKE_RETRIES it goes back to confirmed. */
  /** 当前想要状态已失败的次数；超过 LIKE_RETRIES 后恢复为 confirmed。 */
  failures: number;
  /** Offline, waiting for the online event. */
  /** 离线，等待 online 事件。 */
  waiting: boolean;
}

/* Deletions waiting for the server */
/* 等待服务器确认的删除 */

/** A post taken off the lists before the server agreed, with where it was, to put it back. */
/** 在服务器确认之前从列表中拿掉的帖子，以及它原来的位置，以便放回。 */
export interface DeletedWallPost {
  post: WallPost;
  positions: Partial<Record<WallListKey, { pinned: boolean; index: number }>>;
}

/** A comment taken off the detail before the server agreed. */
/** 在服务器确认之前从详情中拿掉的评论。 */
export interface DeletedWallComment {
  postId: string;
  comment: WallComment;
  index: number;
  /** The post's commentCount before the comment went. */
  /** 评论被拿掉之前帖子的 commentCount。 */
  commentCount: number;
}

/* Notices */
/* 消息 */

export interface WallNoticeList {
  items: WallNotice[];
  nextCursor: string | null;
  status: 'idle' | 'loading' | 'ready' | 'error';
  refreshing: boolean;
  more: LoadState;
  error: string | null;
}

export function emptyWallNotices(): WallNoticeList {
  return { items: [], nextCursor: null, status: 'idle', refreshing: false, more: 'idle', error: null };
}

/* Composer */
/* 发帖 */

/**
 * One photo of the draft as the composer shows it: a local thumbnail at once, then its upload. `media` is set once
 * both the photo and its preview are stored (status done); 发布 sends those, in this order.
 * 草稿中的一张照片在发帖页上的样子：立即显示本地缩略图，然后上传。照片和它的预览图都保存之后（status 为 done）设置 `media`；
 * 「发布」按这个顺序发送它们。
 */
export interface WallDraftMedia {
  /** Local id of the tile. */
  /** 图块的本地 id。 */
  id: string;
  /** Object URL of the local copy, for the thumbnail; whoever made it revokes it. */
  /** 本地副本的对象地址，用于缩略图；由创建它的一方负责释放。 */
  localUrl: string;
  status: 'preparing' | 'uploading' | 'done' | 'failed';
  /** 0 to 1. */
  /** 0 到 1。 */
  progress: number;
  media: WallMedia | null;
  /** Why it failed, localized. */
  /** 失败的原因（已本地化）。 */
  failure: string | null;
}

/**
 * What the composer holds between visits, in memory only and cleared on sign-out. The clientId stays until the
 * post is stored, so 发布 again after a lost answer never makes a second post. Field values are kept as typed;
 * publishing reads them with the shared rules (wallPostBody).
 * 发帖页在两次打开之间保留的内容，只存在内存中，退出登录时清除。clientId 一直保留到帖子保存成功，回复丢失后再次「发布」也不会产生第二条。
 * 字段值按输入保存；发布时用共享规则读取（wallPostBody）。
 */
export interface WallDraft {
  clientId: string;
  category: WallCategory;
  kind: WallKind;
  anonymous: boolean;
  title: string;
  to: string;
  body: string;
  details: WallDraftDetails;
  /** The colour picked in 表白 and 树洞; other categories have their own. */
  /** 在「表白」「树洞」中选择的颜色；其他分类有固定的颜色。 */
  theme: WallTheme;
  media: WallDraftMedia[];
  /**
   * True once the member chose 实名 in an anonymous-by-default category and confirmed it, in this draft. Only then does
   * 实名 survive a switch into another anonymous-by-default category; otherwise the switch gives that category's 匿名.
   * 成员在默认匿名的分类中选择并确认了「实名」后为 true，仅限这份草稿。只有这时，切换到另一个默认匿名的分类才保留「实名」；
   * 否则切换后使用该分类的「匿名」。
   */
  signedConfirmed?: boolean;
}

/**
 * The fields as the composer holds them: a number field (price, rent, spots) may still be the text typed into it,
 * which publishing reads (wallDraftDetails) before the shared rules check it.
 * 发帖页保存的字段：数字字段（价格、月租、人数）可以仍是输入的文字，发布时先读取（wallDraftDetails），再由共享规则校验。
 */
export type WallDraftDetails = { [F in WallDetailField]?: WallDetails[F] | string };

const NUMBER_FIELDS: readonly WallDetailField[] = ['price', 'rent', 'spots'];

/**
 * The draft's fields for readWallDetails: typed whole numbers become numbers, empty text drops the field, and any
 * other text stays text, so the rules refuse it by name.
 * 交给 readWallDetails 的草稿字段：输入的整数变为数字，空文字去掉该字段，其他文字保持原样，由规则按字段名拒绝。
 */
export function wallDraftDetails(details: WallDraftDetails): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [field, value] of Object.entries(details) as [WallDetailField, unknown][]) {
    if (value === undefined || value === null) continue;
    if (typeof value === 'string' && value.trim() === '') continue;
    if (NUMBER_FIELDS.includes(field) && typeof value === 'string') {
      const digits = value.normalize('NFKC').trim().replace(/^\$/, '').trim();
      out[field] = /^\d+$/.test(digits) ? Number(digits) : value;
      continue;
    }
    out[field] = value;
  }
  return out;
}

/**
 * Why a draft cannot be sent yet, with the code the API would answer: nothing written, no title where one is
 * required, an identity the category does not allow, a field the rules refuse (`field`; `missing` when a required
 * one is empty), too many photos, or photos still uploading (wall_uploads_pending, this device only).
 * 草稿暂时不能发送的原因，带有接口会给出的代码：什么都没写、需要标题却没有、分类不允许的身份、规则不接受的字段（`field`；必填字段为空时
 * `missing` 为 true）、照片太多，或照片仍在上传（wall_uploads_pending，仅限本设备）。
 */
export type WallDraftProblem =
  | { code: 'wall_text_empty' | 'wall_title_required' | 'wall_signed_only' | 'wall_media_too_many' | 'wall_uploads_pending' }
  | { code: 'wall_details_invalid'; field: WallDetailField | 'details'; missing: boolean };

/**
 * The request 发布 sends for a draft, read with the same shared rules as the API against `now`: a title only where
 * the category has one, 致 only in 表白, the colour only where the poster picks it, the stored photos in order.
 * 「发布」为草稿发送的请求，按与接口相同的共享规则、以 `now` 为准读取：只在分类有标题时带标题，「致」只在表白中，颜色只在由发帖人选择时，
 * 已保存的照片按顺序排列。
 */
export function wallPostBody(draft: WallDraft, now: Date): { ok: true; body: CreateWallPostBody } | { ok: false; problem: WallDraftProblem } {
  const spec = WALL_CATEGORY_SPECS[draft.category];
  const body = normalizeWallText(draft.body);
  const title = spec.title ? wallLine(draft.title) : '';
  if (spec.title && !title) return { ok: false, problem: { code: 'wall_title_required' } };
  if (!spec.title && !body) return { ok: false, problem: { code: 'wall_text_empty' } };
  if (!wallIdentityAllowed(draft.category, draft.anonymous)) return { ok: false, problem: { code: 'wall_signed_only' } };
  const raw = wallDraftDetails(draft.details);
  const details = readWallDetails(draft.category, draft.kind, raw, now);
  if (!details.ok) return { ok: false, problem: { code: 'wall_details_invalid', field: details.field, missing: details.field !== 'details' && raw[details.field] === undefined } };
  if (draft.media.length > spec.maxImages) return { ok: false, problem: { code: 'wall_media_too_many' } };
  const media = draft.media.map((item) => item.media);
  if (draft.media.some((item) => item.status !== 'done') || media.some((item) => !item)) return { ok: false, problem: { code: 'wall_uploads_pending' } };
  const out: CreateWallPostBody = { clientId: draft.clientId, category: draft.category, kind: draft.kind, anonymous: draft.anonymous, body };
  if (spec.title) out.title = title;
  if (spec.to) out.to = wallLine(draft.to) || null;
  if (Object.keys(details.details).length > 0) out.details = details.details;
  if (spec.theme === null) out.theme = draft.theme;
  if (media.length > 0) out.media = media as WallMedia[];
  return { ok: true, body: out };
}

/** A fresh draft in a category: its first kind, its default identity (reset on every new draft), nothing written. */
/** 某个分类的新草稿：第一个小类、默认身份（每次新建草稿都重置），尚未填写任何内容。 */
export function newWallDraft(clientId: string, category: WallCategory = 'crush'): WallDraft {
  return {
    clientId,
    category,
    kind: defaultWallKind(category),
    anonymous: wallDefaultAnonymous(category),
    title: '',
    to: '',
    body: '',
    details: {},
    theme: 'plum',
    media: [],
  };
}

/* The state */
/* 状态 */

export interface WallState {
  /** Every post known, by id; lists hold ids into it, so a like shows everywhere at once. */
  /** 所有已知的帖子，按 id 存放；列表只保存 id，因此一次心动会同时显示在所有地方。 */
  posts: Record<string, WallPost>;
  lists: Partial<Record<WallListKey, WallList>>;
  details: Record<string, WallDetail>;
  /** What the viewer may do, from the latest feed, search or detail answer. */
  /** 查看者能做什么，来自最近一次信息流、搜索或详情的回复。 */
  viewer: WallViewer | null;
  /**
   * The latest wall media token from any answer that carried a viewer. It is bound to the member, not to a role, so
   * it outlives a role change (the server checks the role on every image); a sign-out drops it.
   * 最近一次带有查看者的回复中的表白墙媒体令牌。它与成员绑定而不是与身份绑定，因此身份改变后仍然保留（服务器每次返回图片时都会检查身份）；
   * 退出登录时清除。
   */
  mediaToken: string | null;
  /** The search the 'search' list holds, or null when there is none. */
  /** 'search' 列表对应的搜索；没有时为 null。 */
  searchQuery: WallSearchQuery | null;
  likes: Record<string, LikeIntent>;
  /** By post id, oldest first. */
  /** 按帖子 id 存放，最早的在前。 */
  pendingComments: Record<string, LocalWallComment[]>;
  /** Posts fading out after 删除, by id. */
  /** 删除后正在淡出的帖子，按 id 存放。 */
  deleting: Record<string, true>;
  deletedPosts: Record<string, DeletedWallPost>;
  /** By comment id. */
  /** 按评论 id 存放。 */
  deletedComments: Record<string, DeletedWallComment>;
  /**
   * The voice the member chose for the next comment on a post, by id: true 实名, false 匿名. Absent means the
   * category's default (WALL_CATEGORY_SPECS[category].commentVoice), so a forgotten or reset choice always falls back
   * to it: anonymous for 表白, 树洞 and 求助, signed for the listings and 活动.
   * 成员为某条帖子的下一条评论选择的身份，按 id 存放：true 为「实名」，false 为「匿名」。没有记录即为分类的默认身份
   * （WALL_CATEGORY_SPECS[category].commentVoice），因此遗忘或重置后总是回到默认：表白、树洞和求助为匿名，信息类和活动为实名。
   */
  signed: Record<string, boolean>;
  notices: WallNoticeList;
  draft: WallDraft | null;
  online: boolean;
  /**
   * Bumped each time the store drops what the server told it for a role (sign-out, another member, a changed
   * role). Mounted pages key their loads on it, so they ask again instead of waiting on an answer that was dropped.
   * 每当 store 丢弃服务器按某个身份返回的数据（退出登录、换了成员、身份改变）时递增。已打开的页面以它作为加载的依据，
   * 因此会重新请求，而不是一直等待一个已被丢弃的回复。
   */
  resets: number;
}

export function initialWallState(online = true): WallState {
  return {
    posts: {},
    lists: {},
    details: {},
    viewer: null,
    mediaToken: null,
    searchQuery: null,
    likes: {},
    pendingComments: {},
    deleting: {},
    deletedPosts: {},
    deletedComments: {},
    signed: {},
    notices: emptyWallNotices(),
    draft: null,
    online,
    resets: 0,
  };
}

/**
 * 22 url-safe characters from 16 random bytes: the idempotency key of a post or a comment, so a resend after a
 * lost answer never makes a second one.
 * 由 16 个随机字节生成的 22 个 URL 安全字符：帖子或评论的幂等键，回复丢失后重发也不会产生第二条。
 */
export function newWallClientId(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
