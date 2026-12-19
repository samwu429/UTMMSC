import {
  WALL_CATEGORY_SPECS,
  type CreateWallCommentResponse,
  type WallComment,
  type WallLikeResponse,
  type WallModeration,
  type WallPerson,
  type WallPost,
  type WallViewer,
} from '@utmmsc/shared';
import {
  emptyWallDetail,
  emptyWallList,
  isWallListing,
  wallFeedQueryOf,
  type DeletedWallPost,
  type LikeIntent,
  type LocalVoice,
  type LocalWallComment,
  type WallCommentView,
  type WallDetail,
  type WallFeedQuery,
  type WallList,
  type WallListKey,
  type WallState,
} from '../model';

/**
 * Every optimistic change of 表白墙 as a function from one WallState to the next: pages of a list, 心动 where the
 * last tap wins, comments sent before the server has them, and deletions that can be put back. Nothing here
 * sends a request, reads the clock or touches the browser, so all of it is tested in Node.
 * 表白墙的每一个乐观更新都写成从一个 WallState 到下一个的函数：列表分页、以最后一次点击为准的心动、服务器收到之前就显示的评论，
 * 以及可以放回的删除。这里不发请求、不读时钟、不访问浏览器，因此全部可以在 Node 中测试。
 */

/** A failed 心动 is retried this many times before it goes back to what the server said. */
/** 心动失败后重试这么多次，然后恢复为服务器的状态。 */
export const LIKE_RETRIES = 2;

/** Structural equality of plain JSON data, so an unchanged answer keeps the objects React already has. */
/** 普通 JSON 数据的结构相等判断，内容不变的回复因此保留 React 已有的对象。 */
export function sameData(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((item, index) => sameData(item, b[index]));
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = Object.keys(left);
  if (keys.length !== Object.keys(right).length) return false;
  return keys.every((key) => Object.prototype.hasOwnProperty.call(right, key) && sameData(left[key], right[key]));
}

/** The posts with `incoming` written in; a post whose data did not change keeps its object. */
/** 写入 `incoming` 之后的帖子记录；数据没有变化的帖子保留原来的对象。 */
export function upsertPosts(posts: Record<string, WallPost>, incoming: readonly WallPost[]): Record<string, WallPost> {
  let next = posts;
  for (const post of incoming) {
    const existing = next[post.id];
    if (existing && sameData(existing, post)) continue;
    if (next === posts) next = { ...posts };
    next[post.id] = post;
  }
  return next;
}

/**
 * A post fetched before this device's 心动 or comment was confirmed keeps the confirmed counts, so an older
 * answer never takes a heart or a comment back.
 * 在本设备的心动或评论被确认之前取到的帖子，保留已确认的计数，较旧的回复因此不会把心或评论收回。
 */
export function keepConfirmedActivity(fetched: WallPost, stored: WallPost | undefined): WallPost {
  if (!stored) return fetched;
  const kept = { ...fetched, likedByMe: stored.likedByMe, likeCount: stored.likeCount, commentCount: stored.commentCount };
  return sameData(kept, fetched) ? fetched : kept;
}

export function listOf(state: WallState, key: WallListKey): WallList {
  return state.lists[key] ?? emptyWallList(key);
}

export function withList<S extends WallState>(state: S, key: WallListKey, update: (list: WallList) => WallList): S {
  const current = listOf(state, key);
  const next = update(current);
  if (next === current && state.lists[key]) return state;
  return { ...state, lists: { ...state.lists, [key]: next } };
}

function withPost<S extends WallState>(state: S, postId: string, update: (post: WallPost) => WallPost): S {
  const post = state.posts[postId];
  if (!post) return state;
  const next = update(post);
  if (next === post) return state;
  return { ...state, posts: { ...state.posts, [postId]: next } };
}

function withDetail<S extends WallState>(state: S, postId: string, update: (detail: WallDetail) => WallDetail): S {
  const current = state.details[postId] ?? emptyWallDetail();
  const next = update(current);
  if (next === current && state.details[postId]) return state;
  return { ...state, details: { ...state.details, [postId]: next } };
}

/**
 * The viewer of an answer, and with it the wall media token, which every answer that carries a viewer renews. The
 * objects stay when nothing changed.
 * 回复中的查看者，以及随之而来的表白墙媒体令牌；每个带有查看者的回复都会更新它。内容不变时保留原来的对象。
 */
export function withViewer<S extends WallState>(state: S, viewer: WallViewer | undefined): S {
  if (!viewer) return state;
  let next = state;
  if (!sameData(next.viewer, viewer)) next = { ...next, viewer };
  if (viewer.mediaToken && next.mediaToken !== viewer.mediaToken) next = { ...next, mediaToken: viewer.mediaToken };
  return next;
}

/**
 * A wall media token from an answer without a viewer (我的帖子 carries one of its own). The state stays when it is the
 * same or absent.
 * 来自不带查看者的回复的表白墙媒体令牌（「我的帖子」自带一个）。令牌相同或没有时保留原来的状态。
 */
export function withMediaToken<S extends WallState>(state: S, mediaToken: string | undefined): S {
  if (!mediaToken || state.mediaToken === mediaToken) return state;
  return { ...state, mediaToken };
}

/**
 * A renewal of the wall's image links: the new media token, and the photos of posts already shown taken from the
 * fresh copies, which carry new tokens of their own on the viewer's posts that are not on the wall. Nothing else of
 * a post moves, so a renewal never undoes a like or a comment count shown here.
 * 表白墙图片链接的更新：新的媒体令牌；已显示帖子的照片取自新的副本（查看者自己尚未上墙的帖子上，照片带有各自的新令牌）。帖子的其他内容
 * 都不变，更新因此不会撤回这里显示的心动或评论数。
 */
export function withRenewedMedia<S extends WallState>(state: S, posts: readonly WallPost[], mediaToken: string | undefined): S {
  let next = withMediaToken(state, mediaToken);
  for (const post of posts) {
    const stored = next.posts[post.id];
    if (!stored || sameData(stored.media, post.media)) continue;
    next = { ...next, posts: { ...next.posts, [post.id]: { ...stored, media: post.media } } };
  }
  return next;
}

/* Lists */
/* 列表 */

/**
 * Whether the server would put the post in a feed with this query: the category, only open posts for 只看进行中, and
 * for 热门 no listing and nothing resolved or expired. Lists of this device follow the same rule when a post changes.
 * 服务器是否会把这条帖子放进该查询的信息流：分类相符；「只看进行中」只要进行中的帖子；「热门」不含信息类帖子，也不含已解决或已过期的帖子。
 * 帖子改变时，本设备的列表遵循同样的规则。
 */
export function feedHolds(query: WallFeedQuery, post: Pick<WallPost, 'category' | 'state'>): boolean {
  if (query.category && post.category !== query.category) return false;
  if (query.open && post.state !== 'open') return false;
  if (query.sort === 'hot' && (isWallListing(post.category) || post.state !== 'open')) return false;
  return true;
}

/** The loaded feed lists, with their queries. */
/** 已加载的信息流列表及其查询。 */
function feedKeys(state: WallState): { key: WallListKey; query: WallFeedQuery }[] {
  const out: { key: WallListKey; query: WallFeedQuery }[] = [];
  for (const key of Object.keys(state.lists) as WallListKey[]) {
    const query = wallFeedQueryOf(key);
    if (query) out.push({ key, query });
  }
  return out;
}

/** One page of a list as the server sent it. */
/** 服务器发来的列表的一页。 */
export interface WallPage {
  posts: readonly WallPost[];
  /** 最新's pinned posts; only on page 1. */
  /** 「最新」的置顶帖子；只在第一页出现。 */
  pinned?: readonly WallPost[];
  nextCursor: string | null;
  viewer?: WallViewer;
  /** 我的帖子's own media token, as it has no viewer. */
  /** 「我的帖子」自带的媒体令牌，因为它没有查看者。 */
  mediaToken?: string;
}

function unique(ids: readonly string[]): string[] {
  return [...new Set(ids)];
}

/** Page 1 starts loading: a spinner when there is nothing to show, else a quiet refresh over the content. */
/** 第一页开始加载：没有内容时显示转圈，否则在已有内容上安静地刷新。 */
export function listStarted<S extends WallState>(state: S, key: WallListKey): S {
  return withList(state, key, (list) => {
    const shown = list.ids.length > 0 || list.pinned.length > 0 || list.status === 'ready';
    return shown ? { ...list, refreshing: true } : { ...list, status: 'loading', error: null };
  });
}

/**
 * Page 1 arrived: it replaces the list, and the posts and the viewer are written in. Posts deleted here meanwhile
 * stay out. A post this device has touched since the request left keeps its confirmed counts.
 * 第一页已到达：替换整个列表，并写入帖子和查看者。期间在本设备删除的帖子不会回来。请求发出后本设备操作过的帖子保留已确认的计数。
 */
export function applyFirstPage<S extends WallState>(state: S, key: WallListKey, page: WallPage, now: number, keepActivity: ReadonlySet<string> = new Set()): S {
  const gone = (id: string) => !!state.deletedPosts[id];
  const all = [...(page.pinned ?? []), ...page.posts].filter((post) => !gone(post.id));
  const incoming = all.map((post) => (keepActivity.has(post.id) ? keepConfirmedActivity(post, state.posts[post.id]) : post));
  const next: S = withMediaToken(withViewer({ ...state, posts: upsertPosts(state.posts, incoming) }, page.viewer), page.mediaToken);
  const pinned = unique((page.pinned ?? []).map((post) => post.id).filter((id) => !gone(id)));
  const ids = unique(page.posts.map((post) => post.id).filter((id) => !gone(id) && !pinned.includes(id)));
  return withList(next, key, (list) => ({ ...list, ids, pinned, nextCursor: page.nextCursor, status: 'ready', refreshing: false, more: 'idle', error: null, loadedAt: now }));
}

/** Page 1 failed: over content an error the banner shows; with nothing shown, the error state. */
/** 第一页加载失败：已有内容时显示横幅错误；没有内容时显示错误状态。 */
export function listFailed<S extends WallState>(state: S, key: WallListKey, message: string): S {
  return withList(state, key, (list) =>
    list.status === 'ready' ? { ...list, refreshing: false, error: message } : { ...list, status: 'error', refreshing: false, error: message },
  );
}

export function moreStarted<S extends WallState>(state: S, key: WallListKey): S {
  return withList(state, key, (list) => (list.more === 'loading' ? list : { ...list, more: 'loading' }));
}

export function moreFailed<S extends WallState>(state: S, key: WallListKey): S {
  return withList(state, key, (list) => ({ ...list, more: 'failed' }));
}

/** A next page: its posts go after the ones shown, each id once. */
/** 下一页：其中的帖子排在已显示的之后，每个 id 只出现一次。 */
export function appendPage<S extends WallState>(state: S, key: WallListKey, page: WallPage, keepActivity: ReadonlySet<string> = new Set()): S {
  const posts = page.posts.filter((post) => !state.deletedPosts[post.id]);
  const incoming = posts.map((post) => (keepActivity.has(post.id) ? keepConfirmedActivity(post, state.posts[post.id]) : post));
  const next: S = withMediaToken(withViewer({ ...state, posts: upsertPosts(state.posts, incoming) }, page.viewer), page.mediaToken);
  return withList(next, key, (list) => ({
    ...list,
    ids: unique([...list.ids, ...posts.map((post) => post.id).filter((id) => !list.pinned.includes(id))]),
    nextCursor: page.nextCursor,
    more: 'idle',
  }));
}

/**
 * A post just published: on 我的帖子, and when it is on the wall also on every loaded 最新 whose category and
 * switch it fits (全部, its own chip). It waits for review on 我的帖子 only. 热门, the search and lists not loaded yet
 * are left alone; they bring it with page 1.
 * 刚发布的帖子：加入「我的帖子」；已上墙时还加入所有已加载、分类和开关都相符的「最新」（全部、它自己的分类）。等待审核时只加入
 * 「我的帖子」。「热门」、搜索结果和尚未加载的列表不动，它们的第一页会带上它。
 */
export function insertPublished<S extends WallState>(state: S, post: WallPost): S {
  let next: S = { ...state, posts: upsertPosts(state.posts, [post]) };
  const onWall = post.status !== 'pending' && post.status !== 'rejected';
  const keys: WallListKey[] = [];
  if (next.lists.mine) keys.push('mine');
  if (onWall) for (const { key, query } of feedKeys(next)) if (query.sort === 'latest' && feedHolds(query, post)) keys.push(key);
  for (const key of keys) {
    next = withList(next, key, (list) => (list.ids.includes(post.id) ? list : { ...list, ids: [post.id, ...list.ids] }));
  }
  if (next.viewer && next.viewer.postsLeft > 0) next = { ...next, viewer: { ...next.viewer, postsLeft: next.viewer.postsLeft - 1 } };
  return next;
}

/* Resolve and 擦亮 */
/* 标记完成与擦亮 */

/** What resolving or 擦亮 changes on a post; laid again over a late answer, only these move. */
/** 标记完成或擦亮会改变的帖子字段；重新应用到迟到的回复上时，只改这些字段。 */
const UPDATE_FIELDS = ['state', 'resolvedAt', 'bumpedAt', 'expiresAt', 'canResolve', 'canBump', 'bumpAvailableAt', 'canLike'] as const;

function mergeUpdate(stored: WallPost, post: WallPost): WallPost {
  const merged: WallPost = { ...stored };
  const target = merged as unknown as Record<string, unknown>;
  const source = post as unknown as Record<string, unknown>;
  for (const field of UPDATE_FIELDS) {
    if (field in source) target[field] = source[field];
    else delete target[field];
  }
  return sameData(merged, stored) ? stored : merged;
}

/**
 * The author resolved, reopened or bumped a post, and `post` is the server's copy after it. The post is written in;
 * it leaves every feed it no longer fits (只看进行中 and 热门 once resolved); 擦亮 moves it to the top of every 最新 it
 * fits, as the server now orders it; a reopened post goes back into 只看进行中 at its place in time. 我的帖子 and the
 * search keep it where it is. `merge` lays only the changed fields over the stored post, for an answer that left
 * before the change and carries the post as it was.
 * 作者把帖子标记为完成、重新开放或擦亮了，`post` 是服务器在此之后的副本。写入帖子；它离开所有不再符合的信息流（标记完成后离开「只看进行中」
 * 和「热门」）；擦亮后移到所有符合的「最新」的顶部，与服务器现在的排序一致；重新开放的帖子按时间回到「只看进行中」中的位置。
 * 「我的帖子」和搜索结果中位置不变。`merge` 只把改变的字段叠加到已存的帖子上，用于在改变之前发出、带着旧帖子的回复。
 */
export function applyPostUpdate<S extends WallState>(state: S, post: WallPost, change: 'resolve' | 'bump', options: { merge?: boolean } = {}): S {
  const stored = state.posts[post.id];
  if (options.merge && !stored) return state;
  const fresh = options.merge && stored ? mergeUpdate(stored, post) : post;
  let next: S = fresh === stored ? state : { ...state, posts: upsertPosts(state.posts, [fresh]) };
  const current = next.posts[post.id] ?? fresh;
  for (const { key, query } of feedKeys(next)) {
    next = withList(next, key, (list) => {
      const present = list.ids.includes(post.id) || list.pinned.includes(post.id);
      if (!feedHolds(query, current)) {
        return present ? { ...list, ids: list.ids.filter((id) => id !== post.id), pinned: list.pinned.filter((id) => id !== post.id) } : list;
      }
      if (query.sort !== 'latest' || list.pinned.includes(post.id)) return list;
      if (change === 'bump') return list.ids[0] === post.id ? list : { ...list, ids: [post.id, ...list.ids.filter((id) => id !== post.id)] };
      return present ? list : placeByTime(list, current, next.posts);
    });
  }
  return next;
}

/* Likes */
/* 心动 */

/** What a card shows: the server's count with this device's last tap laid over it. Never who liked. */
/** 卡片显示的内容：服务器的计数，叠加本设备最后一次点击。从不显示谁心动了。 */
export function effectiveLike(post: Pick<WallPost, 'likedByMe' | 'likeCount'>, intent: LikeIntent | undefined): { liked: boolean; likeCount: number } {
  if (!intent || intent.desired === post.likedByMe) return { liked: post.likedByMe, likeCount: post.likeCount };
  return intent.desired ? { liked: true, likeCount: post.likeCount + 1 } : { liked: false, likeCount: Math.max(0, post.likeCount - 1) };
}

function withIntent<S extends WallState>(state: S, postId: string, intent: LikeIntent | null): S {
  const likes = { ...state.likes };
  if (intent) likes[postId] = intent;
  else delete likes[postId];
  return { ...state, likes };
}

/**
 * One tap on 心动: flips the wish. `send` is true when a request should go out now: none is in flight, the wish
 * differs from what the server said, and the device is online. Offline, the wish waits for online.
 * 点击一次「心动」：翻转意愿。`send` 为 true 表示现在应发出请求：没有进行中的请求、意愿与服务器不同，且设备在线。离线时意愿等待联网。
 */
export function tapLike<S extends WallState>(state: S, postId: string): { state: S; send: boolean } {
  const post = state.posts[postId];
  if (!post) return { state, send: false };
  const current: LikeIntent = state.likes[postId] ?? { desired: post.likedByMe, confirmed: post.likedByMe, inFlight: false, failures: 0, waiting: false };
  const desired = !current.desired;
  if (!current.inFlight && desired === current.confirmed) return { state: withIntent(state, postId, null), send: false };
  const intent: LikeIntent = { ...current, desired, failures: 0, waiting: !current.inFlight && !state.online };
  return { state: withIntent(state, postId, intent), send: !current.inFlight && state.online };
}

/** The request for the current wish went out. */
/** 针对当前意愿的请求已发出。 */
export function likeStarted<S extends WallState>(state: S, postId: string): S {
  const intent = state.likes[postId];
  if (!intent) return state;
  return withIntent(state, postId, { ...intent, inFlight: true, waiting: false });
}

/**
 * The server answered: its state and count go into the post. When the last tap still differs, `resend` asks for
 * one more request; otherwise the wish is done.
 * 服务器已回复：它的状态和计数写入帖子。如果最后一次点击仍与之不同，`resend` 要求再发一次；否则意愿完成。
 */
export function likeSettled<S extends WallState>(state: S, postId: string, res: WallLikeResponse): { state: S; resend: boolean } {
  let next = withPost(state, postId, (post) => (post.likedByMe === res.likedByMe && post.likeCount === res.likeCount ? post : { ...post, likedByMe: res.likedByMe, likeCount: res.likeCount }));
  const intent = next.likes[postId];
  if (!intent) return { state: next, resend: false };
  if (intent.desired === res.likedByMe) return { state: withIntent(next, postId, null), resend: false };
  next = withIntent(next, postId, { ...intent, confirmed: res.likedByMe, inFlight: false, failures: 0, waiting: !next.online });
  return { state: next, resend: next.online };
}

/**
 * The request failed. Offline it waits for online. Otherwise it is retried LIKE_RETRIES times (`retry`), then goes
 * back to what the server said (`reverted`, with a toast from the caller). `final` drops it at once, for refusals
 * that a retry cannot change (muted, not published).
 * 请求失败了。离线时等待联网。否则重试 LIKE_RETRIES 次（`retry`），之后恢复为服务器的状态（`reverted`，由调用方提示）。
 * `final` 立即放弃，用于重试也改变不了的拒绝（被禁言、帖子未上墙）。
 */
export function likeFailed<S extends WallState>(state: S, postId: string, offline: boolean, final = false): { state: S; retry: boolean; reverted: boolean } {
  const intent = state.likes[postId];
  if (!intent) return { state, retry: false, reverted: false };
  if (offline && !final) return { state: withIntent(state, postId, { ...intent, inFlight: false, waiting: true }), retry: false, reverted: false };
  const failures = intent.failures + 1;
  if (!final && failures <= LIKE_RETRIES) return { state: withIntent(state, postId, { ...intent, inFlight: false, failures }), retry: true, reverted: false };
  return { state: withIntent(state, postId, null), retry: false, reverted: true };
}

/** Back online: the waiting wishes that should go out now, each marked as no longer waiting. */
/** 恢复联网：现在应发出的等待中的意愿，每个都标为不再等待。 */
export function wakeLikes<S extends WallState>(state: S): { state: S; send: string[] } {
  const send: string[] = [];
  let likes = state.likes;
  for (const [postId, intent] of Object.entries(state.likes)) {
    if (!intent.waiting) continue;
    if (likes === state.likes) likes = { ...state.likes };
    if (intent.desired === intent.confirmed) {
      delete likes[postId];
      continue;
    }
    likes[postId] = { ...intent, waiting: false };
    if (!intent.inFlight) send.push(postId);
  }
  return { state: likes === state.likes ? state : { ...state, likes }, send };
}

/* Detail */
/* 详情 */

export function detailStarted<S extends WallState>(state: S, postId: string): S {
  return withDetail(state, postId, (detail) => (detail.status === 'ready' ? { ...detail, refreshing: true } : { ...detail, status: 'loading', error: null }));
}

/** Comments merged in time order, each id once; an id already present keeps its object. */
/** 按时间顺序合并评论，每个 id 只出现一次；已有的 id 保留原来的对象。 */
export function mergeComments(existing: readonly WallComment[], added: readonly WallComment[]): WallComment[] {
  const byId = new Map(existing.map((comment) => [comment.id, comment] as const));
  const merged = [...existing];
  for (const comment of added) {
    if (byId.has(comment.id)) continue;
    byId.set(comment.id, comment);
    merged.push(comment);
  }
  return merged.sort((a, b) => (a.createdAt === b.createdAt ? (a.id < b.id ? -1 : a.id > b.id ? 1 : 0) : a.createdAt < b.createdAt ? -1 : 1));
}

/**
 * The detail answered: the post and the viewer are written in and its comments replace the shown ones, except
 * comments deleted here meanwhile (`removed`). A comment this device sent while the request was out may be
 * missing from the answer, so confirmed comments it lacks are kept. A comment of this device that is still
 * pending here but already in the answer (its own answer was lost) leaves the pending list: the server has it.
 * 详情已返回：写入帖子和查看者，评论替换已显示的评论，但期间在本设备删除的评论（`removed`）除外。请求在途时本设备发出的评论可能
 * 不在回复中，所以保留回复里缺少的已确认评论。本设备仍在等待、但已出现在回复中的评论（它自己的回复丢失了）离开等待列表：服务器已经有它了。
 */
export function applyDetail<S extends WallState>(
  state: S,
  postId: string,
  res: { post: WallPost; comments: readonly WallComment[]; viewer?: WallViewer },
  now: number,
  options: { keepActivity?: boolean; removed?: ReadonlySet<string>; sentMeanwhile?: ReadonlySet<string> } = {},
): S {
  const removed = options.removed ?? new Set<string>();
  const post = options.keepActivity ? keepConfirmedActivity(res.post, state.posts[postId]) : res.post;
  let next: S = withViewer({ ...state, posts: upsertPosts(state.posts, [post]) }, res.viewer);
  const fetched = res.comments.filter((comment) => !removed.has(comment.id) && !state.deletedComments[comment.id]);
  const kept = (state.details[postId]?.comments ?? []).filter((comment) => options.sentMeanwhile?.has(comment.id) && !fetched.some((item) => item.id === comment.id));
  const comments = mergeComments(fetched, kept);
  const stored = new Set(comments.map((comment) => comment.clientId).filter((clientId): clientId is string => !!clientId));
  for (const local of state.pendingComments[postId] ?? []) {
    if (stored.has(local.clientId)) next = removePendingComment(next, postId, local.clientId);
  }
  return withDetail(next, postId, (detail) => ({
    ...detail,
    status: 'ready',
    comments: sameData(detail.comments, comments) ? detail.comments : comments,
    refreshing: false,
    error: null,
    loadedAt: now,
  }));
}

export function detailFailed<S extends WallState>(state: S, postId: string, message: string): S {
  return withDetail(state, postId, (detail) => (detail.status === 'ready' ? { ...detail, refreshing: false, error: message } : { ...detail, status: 'error', refreshing: false, error: message }));
}

/**
 * The post is gone for this viewer (the one 404 every unseen post gets, or deleted here): off every list, and
 * its detail says so.
 * 这条帖子对查看者已不存在（所有不可见帖子都会得到的 404，或已在本设备删除）：从所有列表中拿掉，详情显示它已不存在。
 */
export function removePost<S extends WallState>(state: S, postId: string): S {
  let next: S = state;
  for (const key of Object.keys(state.lists) as WallListKey[]) {
    next = withList(next, key, (list) =>
      list.ids.includes(postId) || list.pinned.includes(postId) ? { ...list, ids: list.ids.filter((id) => id !== postId), pinned: list.pinned.filter((id) => id !== postId) } : list,
    );
  }
  if (next.deleting[postId]) {
    const deleting = { ...next.deleting };
    delete deleting[postId];
    next = { ...next, deleting };
  }
  if (next.deletedPosts[postId]) {
    const deletedPosts = { ...next.deletedPosts };
    delete deletedPosts[postId];
    next = { ...next, deletedPosts };
  }
  if (next.details[postId]) next = withDetail(next, postId, (detail) => ({ ...detail, status: 'unavailable', comments: [], refreshing: false }));
  return next;
}

/* Comments */
/* 评论 */

/**
 * How the viewer's next comment on `post` renders before the server has it. On their own anonymous post it is
 * always 楼主; on their own signed post it is them, marked 楼主. Anonymous elsewhere, it takes the alias the viewer's
 * earlier anonymous comments there already show (the server marks them isMine), or none yet. Signed, it is the
 * viewer. Never the viewer's name for an anonymous comment.
 * 查看者在 `post` 下的下一条评论在服务器收到之前如何显示。在自己的匿名帖下永远是「楼主」；在自己的实名帖下是本人，并标为「楼主」。
 * 在别处匿名时，使用查看者之前在那里的匿名评论已显示的称呼（服务器把它们标为 isMine），没有时暂无称呼。实名时显示查看者本人。
 * 匿名评论绝不显示查看者的名字。
 */
export function localVoiceFor(
  post: Pick<WallPost, 'isMine'> & Partial<Pick<WallPost, 'anonymous' | 'author'>>,
  comments: readonly WallComment[],
  anonymous: boolean,
  me: WallPerson | null,
): LocalVoice {
  if (post.isMine) {
    const person = post.anonymous === false ? (post.author ?? me) : null;
    return person ? { kind: 'signed', person, op: true } : { kind: 'anonymous', alias: 0 };
  }
  if (!anonymous && me) return { kind: 'signed', person: me };
  for (const comment of comments) {
    if (comment.isMine && comment.voice.kind === 'anonymous') return { kind: 'anonymous', alias: comment.voice.alias };
  }
  return { kind: 'anonymous', alias: null };
}

export function addPendingComment<S extends WallState>(state: S, comment: LocalWallComment): S {
  const list = state.pendingComments[comment.postId] ?? [];
  return { ...state, pendingComments: { ...state.pendingComments, [comment.postId]: [...list, comment] } };
}

export function findPendingComment(state: WallState, postId: string, clientId: string): LocalWallComment | null {
  return state.pendingComments[postId]?.find((comment) => comment.clientId === clientId) ?? null;
}

export function updatePendingComment<S extends WallState>(state: S, postId: string, clientId: string, patch: Partial<LocalWallComment>): S {
  const list = state.pendingComments[postId];
  if (!list?.some((comment) => comment.clientId === clientId)) return state;
  return { ...state, pendingComments: { ...state.pendingComments, [postId]: list.map((comment) => (comment.clientId === clientId ? { ...comment, ...patch } : comment)) } };
}

export function removePendingComment<S extends WallState>(state: S, postId: string, clientId: string): S {
  const list = state.pendingComments[postId];
  if (!list?.some((comment) => comment.clientId === clientId)) return state;
  const pendingComments = { ...state.pendingComments };
  const rest = list.filter((comment) => comment.clientId !== clientId);
  if (rest.length > 0) pendingComments[postId] = rest;
  else delete pendingComments[postId];
  return { ...state, pendingComments };
}

/**
 * The server stored the comment: the local copy gives way to the server's, which carries the alias it assigned,
 * and the post takes the server's comment count.
 * 服务器已保存这条评论：本地副本让位给服务器的那条（带有服务器分配的称呼），帖子采用服务器的评论数。
 */
export function confirmComment<S extends WallState>(state: S, postId: string, clientId: string, res: CreateWallCommentResponse): S {
  let next = removePendingComment(state, postId, clientId);
  next = withPost(next, postId, (post) => (post.commentCount === res.commentCount ? post : { ...post, commentCount: res.commentCount }));
  if (next.details[postId]) next = withDetail(next, postId, (detail) => ({ ...detail, comments: mergeComments(detail.comments, [{ ...res.comment, clientId: res.comment.clientId ?? clientId }]) }));
  return next;
}

/** 删除 on a comment, before the server agrees: it leaves the detail and the count, and is kept to put back. */
/** 在服务器确认之前删除一条评论：它离开详情和计数，并保留下来以便放回。 */
export function hideComment<S extends WallState>(state: S, postId: string, commentId: string): S {
  const detail = state.details[postId];
  const index = detail?.comments.findIndex((comment) => comment.id === commentId) ?? -1;
  const comment = index >= 0 ? detail?.comments[index] : undefined;
  if (!detail || !comment) return state;
  const post = state.posts[postId];
  const commentCount = post?.commentCount ?? 0;
  let next: S = { ...state, deletedComments: { ...state.deletedComments, [commentId]: { postId, comment, index, commentCount } } };
  next = withDetail(next, postId, (current) => ({ ...current, comments: current.comments.filter((item) => item.id !== commentId) }));
  return withPost(next, postId, (current) => ({ ...current, commentCount: Math.max(0, current.commentCount - 1) }));
}

/** The server refused the deletion: the comment goes back where it was, with the count. */
/** 服务器拒绝了删除：评论放回原处，计数也恢复。 */
export function restoreHiddenComment<S extends WallState>(state: S, commentId: string): S {
  const deleted = state.deletedComments[commentId];
  if (!deleted) return state;
  const deletedComments = { ...state.deletedComments };
  delete deletedComments[commentId];
  let next: S = { ...state, deletedComments };
  next = withDetail(next, deleted.postId, (detail) => {
    if (detail.comments.some((comment) => comment.id === commentId)) return detail;
    const comments = [...detail.comments];
    comments.splice(Math.min(deleted.index, comments.length), 0, deleted.comment);
    return { ...detail, comments };
  });
  return withPost(next, deleted.postId, (post) => ({ ...post, commentCount: post.commentCount + 1 }));
}

/** The server agreed: the snapshot is dropped, and its count, when it sent one, is the truth. */
/** 服务器已确认：丢弃快照；服务器给出计数时以它为准。 */
export function forgetHiddenComment<S extends WallState>(state: S, commentId: string, commentCount?: number): S {
  const deleted = state.deletedComments[commentId];
  if (!deleted) return state;
  const deletedComments = { ...state.deletedComments };
  delete deletedComments[commentId];
  const next: S = { ...state, deletedComments };
  if (commentCount === undefined) return next;
  return withPost(next, deleted.postId, (post) => (post.commentCount === commentCount ? post : { ...post, commentCount }));
}

/**
 * A moderator hid (`hidden`) or restored (null) a comment from here. It stays in place with its mark, as the server
 * sends it to moderators and to its author. `count` moves the post's comment count, which leaves hidden comments
 * out; a mark laid again over a late answer leaves the count alone, since that count was kept already.
 * 管理员在这里隐藏（`hidden`）或恢复（null）了一条评论。它带着标记留在原处，与服务器发给管理员和作者的一样。`count` 调整帖子的评论数
 * （评论数不含被隐藏的评论）；在迟到的回复上重新标记时不调整计数，因为那时计数已经保留过了。
 */
export function markCommentHidden<S extends WallState>(state: S, postId: string, commentId: string, hidden: WallModeration | null, options: { count?: boolean } = {}): S {
  const current = state.details[postId]?.comments.find((comment) => comment.id === commentId);
  if (!current) return state;
  let marked: WallComment = current;
  if (hidden && !sameData(current.hidden, hidden)) {
    marked = { ...current, hidden };
  } else if (!hidden && current.hidden) {
    marked = { ...current };
    delete marked.hidden;
  }
  if (marked === current) return state;
  let next = withDetail(state, postId, (detail) => ({ ...detail, comments: detail.comments.map((comment) => (comment.id === commentId ? marked : comment)) }));
  if (options.count && !!current.hidden !== !!hidden) {
    next = withPost(next, postId, (post) => ({ ...post, commentCount: Math.max(0, post.commentCount + (hidden ? -1 : 1)) }));
  }
  return next;
}

/**
 * The rows of the detail page: the server's comments oldest first, then this device's pending ones. A confirmed
 * comment keeps the key its local copy had, so the row does not remount when the server's copy replaces it. A
 * pending copy of a comment the server already lists is left out, so it never shows twice under one key.
 * 详情页的各行：服务器的评论（最早的在前），然后是本设备尚未完成的评论。已确认的评论沿用其本地副本的 key，服务器的那条替换它时这一行不会重新挂载。
 * 服务器已列出的评论，其本地副本不再显示，因此同一条评论不会以同一个 key 出现两次。
 */
export function commentViews(comments: readonly WallComment[], pending: readonly LocalWallComment[] | undefined): WallCommentView[] {
  const sent = new Set<string>();
  const views: WallCommentView[] = comments.map((comment) => {
    if (comment.clientId) sent.add(comment.clientId);
    return { type: 'server', key: comment.clientId ? `local:${comment.clientId}` : comment.id, comment };
  });
  for (const local of pending ?? []) {
    if (!sent.has(local.clientId)) views.push({ type: 'local', key: `local:${local.clientId}`, local });
  }
  return views;
}

/* Deleting posts */
/* 删除帖子 */

export function setDeleting<S extends WallState>(state: S, postId: string, deleting: boolean): S {
  if (!!state.deleting[postId] === deleting) return state;
  const next = { ...state.deleting };
  if (deleting) next[postId] = true;
  else delete next[postId];
  return { ...state, deleting: next };
}

/** 删除 on a post, before the server agrees: it leaves every list, and where it was is kept to put it back. */
/** 在服务器确认之前删除帖子：它离开所有列表，原来的位置保留下来以便放回。 */
export function hidePost<S extends WallState>(state: S, postId: string): S {
  const post = state.posts[postId];
  if (!post || state.deletedPosts[postId]) return state;
  const positions: DeletedWallPost['positions'] = {};
  let next: S = state;
  for (const key of Object.keys(state.lists) as WallListKey[]) {
    const list = listOf(state, key);
    const pinnedIndex = list.pinned.indexOf(postId);
    const index = list.ids.indexOf(postId);
    if (pinnedIndex >= 0) positions[key] = { pinned: true, index: pinnedIndex };
    else if (index >= 0) positions[key] = { pinned: false, index };
    else continue;
    next = withList(next, key, (current) => ({ ...current, ids: current.ids.filter((id) => id !== postId), pinned: current.pinned.filter((id) => id !== postId) }));
  }
  next = setDeleting(next, postId, false);
  return { ...next, deletedPosts: { ...next.deletedPosts, [postId]: { post, positions } } };
}

/** The server refused: the post goes back to every list at the place it had. */
/** 服务器拒绝了：帖子放回所有列表中原来的位置。 */
export function restoreHiddenPost<S extends WallState>(state: S, postId: string): S {
  const deleted = state.deletedPosts[postId];
  if (!deleted) return setDeleting(state, postId, false);
  const deletedPosts = { ...state.deletedPosts };
  delete deletedPosts[postId];
  let next: S = { ...state, deletedPosts, posts: upsertPosts(state.posts, [state.posts[postId] ?? deleted.post]) };
  for (const [key, place] of Object.entries(deleted.positions) as [WallListKey, { pinned: boolean; index: number }][]) {
    next = withList(next, key, (list) => {
      const field = place.pinned ? 'pinned' : 'ids';
      if (list[field].includes(postId)) return list;
      const ids = [...list[field]];
      ids.splice(Math.min(place.index, ids.length), 0, postId);
      return { ...list, [field]: ids };
    });
  }
  return setDeleting(next, postId, false);
}

/** The server agreed: the snapshot goes and the post is gone for good. */
/** 服务器已确认：丢弃快照，帖子彻底消失。 */
export function forgetHiddenPost<S extends WallState>(state: S, postId: string): S {
  return removePost(state, postId);
}

/* Pinning */
/* 置顶 */

/** The time 最新 orders by: publishing, moved forward by 擦亮. */
/** 「最新」排序所依据的时间：发布时间，擦亮后前移。 */
export function feedTime(post: Pick<WallPost, 'createdAt' | 'bumpedAt'>): string {
  return post.bumpedAt ?? post.createdAt;
}

/** Newest first, as 最新 orders its pages: by feed time, then by id. */
/** 与「最新」的分页顺序一致，新的在前：先比排序时间，再比 id。 */
function newerThan(a: Pick<WallPost, 'createdAt' | 'bumpedAt' | 'id'>, b: Pick<WallPost, 'createdAt' | 'bumpedAt' | 'id'>): boolean {
  const left = feedTime(a);
  const right = feedTime(b);
  return left === right ? a.id > b.id : left > right;
}

/**
 * The post put into a 最新 stream at its place in time, or left out when that place is past what is loaded and a
 * later page will bring it.
 * 把帖子按时间放进「最新」普通列表中的位置；如果那个位置超出了已加载的范围，就不放，等后面的分页带上它。
 */
function placeByTime(list: WallList, post: WallPost, posts: Readonly<Record<string, WallPost>>): WallList {
  if (list.ids.includes(post.id)) return list;
  const at = list.ids.findIndex((id) => {
    const other = posts[id];
    return !!other && newerThan(post, other);
  });
  if (at < 0 && list.nextCursor !== null) return list;
  const ids = [...list.ids];
  ids.splice(at < 0 ? ids.length : at, 0, post.id);
  return { ...list, ids };
}

/**
 * A moderator pinned or unpinned a post. Pinned, it leads the pinned posts (newest pin first) of every 最新 it fits
 * (全部 and its own chip, as the server filters them) and leaves their stream; unpinned, it goes back into each
 * stream at its place in time, or waits for a later page when that place is past what is loaded. Laid again over a
 * late answer, it changes nothing that already agrees.
 * 管理员置顶或取消置顶了一条帖子。置顶后它排在所有符合的「最新」（全部和它自己的分类，与服务器的筛选一致）置顶帖子的最前面（最近置顶的在前），
 * 并离开普通列表；取消置顶后它按时间回到各个普通列表中的位置，如果那个位置超出了已加载的范围，就等后面的分页带上它。
 * 在迟到的回复上再次应用时，已经一致的部分不会改变。
 */
export function setPinned<S extends WallState>(state: S, postId: string, pinned: boolean): S {
  const post = state.posts[postId];
  if (!post) return state;
  let next = withPost(state, postId, (current) => (current.pinned === pinned ? current : { ...current, pinned }));
  const flagged = next.posts[postId] ?? post;
  for (const { key, query } of feedKeys(next)) {
    if (query.sort !== 'latest') continue;
    next = withList(next, key, (list) => {
      if (pinned) {
        if (!feedHolds(query, flagged)) return list;
        if (list.pinned.includes(postId) && !list.ids.includes(postId)) return list;
        return { ...list, pinned: list.pinned.includes(postId) ? list.pinned : [postId, ...list.pinned], ids: list.ids.filter((id) => id !== postId) };
      }
      if (!list.pinned.includes(postId)) return list;
      const unpinned = { ...list, pinned: list.pinned.filter((id) => id !== postId) };
      return placeByTime(unpinned, flagged, next.posts);
    });
  }
  return next;
}

/* Voice of the next comment */
/* 下一条评论的身份 */

/** 实名 (true) or 匿名 (false) for the next comment on the post, or back to the category's default (null). */
/** 帖子下的下一条评论设为「实名」（true）或「匿名」（false），或恢复为分类的默认身份（null）。 */
export function setSigned<S extends WallState>(state: S, postId: string, signed: boolean | null): S {
  if (signed === null ? !(postId in state.signed) : state.signed[postId] === signed) return state;
  const next = { ...state.signed };
  if (signed === null) delete next[postId];
  else next[postId] = signed;
  return { ...state, signed: next };
}

/** The voice the comment bar starts with on a post: WALL_CATEGORY_SPECS[category].commentVoice. */
/** 评论栏在一条帖子下默认的身份：WALL_CATEGORY_SPECS[category].commentVoice。 */
export function defaultCommentSigned(post: Pick<WallPost, 'category'>): boolean {
  return WALL_CATEGORY_SPECS[post.category].commentVoice === 'signed';
}

/**
 * Whether a comment on this post would go out as 实名: the member's choice, else the category's default. On the
 * viewer's own post it is fixed by the post: signed on a signed post, 楼主 on an anonymous one.
 * 这条帖子下的评论是否会以「实名」发出：成员的选择，没有时按分类的默认身份。在查看者自己的帖子下由帖子决定：实名帖为实名，匿名帖为「楼主」。
 */
export function commentsSigned(state: WallState, postId: string): boolean {
  const post = state.posts[postId];
  if (post?.isMine) return !post.anonymous;
  const chosen = state.signed[postId];
  if (chosen !== undefined) return chosen;
  return post ? defaultCommentSigned(post) : false;
}
