import type { WallComment, WallNotice, WallPerson, WallPost, WallSort, WallTheme, WallViewer, WallVoice } from '@utmmsc/shared';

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
  from: 'wall' | 'mine' | 'notices';
}

export function readWallLinkState(state: unknown): WallLinkState['from'] | null {
  const from = (state as Partial<WallLinkState> | null)?.from;
  return from === 'wall' || from === 'mine' || from === 'notices' ? from : null;
}

/**
 * Where the composer goes once 发布 has an answer, and what it says. Still open: a post on the wall opens, a held
 * one opens 我的表白 with a toast. Left meanwhile (取消 or Back while it was sending): nothing moves, since the
 * member is elsewhere now and the lists already have the post; a toast only says it went.
 * 「发布」有结果后写表白页面去哪里、说什么。页面仍打开时：已上墙的打开帖子，等待审核的打开「我的表白」并给出提示。发送期间已经离开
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

/** 最新, 热门, or 我的表白. */
/** 「最新」「热门」或「我的表白」。 */
export type WallListKey = WallSort | 'mine';

export const WALL_LIST_KEYS: readonly WallListKey[] = ['latest', 'hot', 'mine'];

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
 * the post (0, 楼主, on their own post), or null for a first anonymous comment whose alias the server has not
 * given yet. Signed: the viewer, as they chose to be seen. Never the viewer's name for an anonymous comment.
 * 本设备的评论在服务器收到之前的显示方式。匿名：查看者在这条帖子下已有的称呼（自己的帖子为 0，即「楼主」），第一次匿名评论时服务器
 * 尚未分配称呼，为 null。实名：查看者本人，这是他自己的选择。匿名评论绝不显示查看者的名字。
 */
export type LocalVoice = { kind: 'anonymous'; alias: number | null } | { kind: 'signed'; person: WallPerson };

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
  /** What is asked of the server; ignored on the viewer's own post, which is always 楼主. */
  /** 向服务器请求的方式；在查看者自己的帖子下会被忽略，那里永远是「楼主」。 */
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
/* 写表白 */

/**
 * What the composer holds between visits, in memory only and cleared on sign-out. The clientId stays until the
 * post is stored, so 发布 again after a lost answer never makes a second post.
 * 写表白页面在两次打开之间保留的内容，只存在内存中，退出登录时清除。clientId 一直保留到帖子保存成功，回复丢失后再次「发布」也不会产生第二条。
 */
export interface WallDraft {
  clientId: string;
  to: string;
  body: string;
  theme: WallTheme;
}

/* The state */
/* 状态 */

export interface WallState {
  /** Every post known, by id; lists hold ids into it, so a like shows everywhere at once. */
  /** 所有已知的帖子，按 id 存放；列表只保存 id，因此一次心动会同时显示在所有地方。 */
  posts: Record<string, WallPost>;
  lists: Partial<Record<WallListKey, WallList>>;
  details: Record<string, WallDetail>;
  /** What the viewer may do, from the latest feed or detail answer. */
  /** 查看者能做什么，来自最近一次信息流或详情的回复。 */
  viewer: WallViewer | null;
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
   * Posts on which the next comment is 实名, by id. Absent means 匿名, the default, so a forgotten or reset choice
   * always falls back to anonymous.
   * 下一条评论为「实名」的帖子，按 id 存放。没有记录即为默认的「匿名」，因此遗忘或重置后总是回到匿名。
   */
  signed: Record<string, true>;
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
