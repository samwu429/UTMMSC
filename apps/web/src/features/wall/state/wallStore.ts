import {
  WALL_CATEGORY_SPECS,
  WALL_SEARCH_MAX,
  WALL_SEARCH_MIN,
  defaultWallKind,
  findWallContacts,
  isWallKindOf,
  normalizeWallText,
  roleTitle,
  wallDefaultAnonymous,
  wallLine,
  wallResolvedLabel,
  wallTextLength,
  type CreateWallReportBody,
  type MemberSelf,
  type WallCategory,
  type WallComment,
  type WallModeration,
  type WallMuteBody,
  type WallPerson,
  type WallPost,
  type WallPostUpdatedResponse,
  type WallSort,
  type WallUploadResponse,
  type WallViewer,
} from '@utmmsc/shared';
import { useMemo } from 'react';
import { create } from 'zustand';
import { holdAppUpdate } from '../../../app/pwa';
import { ApiClientError, localizedMessage } from '../../../shared/api/errors';
import { WALL_ERROR_TEXT, wallFieldErrorText } from '../../../shared/api/errors/wall';
import { tr } from '../../../shared/i18n/locale';
import { MEDIA_REFRESH_LEAD_MS, MEDIA_REFRESH_MIN_MS, mediaTokenExpiry } from '../../../shared/media/mediaToken';
import { useSessionStore } from '../../../shared/session/store';
import { toast } from '../../../shared/ui/toast';
import { announce } from '../../moments/announce';
import { useCommentBarState } from '../../moments/comment/useCommentBar';
import { wallApi, type WallApi } from '../api';
import { isFinalWallError, wallErrorMessage } from '../errors';
import {
  emptyWallList,
  initialWallState,
  newWallClientId,
  newWallDraft,
  wallFeedQueryOf,
  wallDraftDetails,
  wallListKey,
  wallPostBody,
  type LocalWallComment,
  type WallCommentView,
  type WallDraft,
  type WallDraftMedia,
  type WallDraftProblem,
  type WallList,
  type WallListKey,
  type WallState,
} from '../model';
import type { WallUploadOptions } from '../upload';
import { useWallBadge } from './badgeStore';
import {
  addPendingComment,
  appendPage,
  applyDetail,
  applyFirstPage,
  applyPostUpdate,
  commentViews,
  commentsSigned,
  confirmComment,
  detailFailed,
  detailStarted,
  effectiveLike,
  findPendingComment,
  forgetHiddenComment,
  hideComment,
  hidePost,
  insertPublished,
  likeFailed,
  likeSettled,
  likeStarted,
  listFailed,
  listOf,
  listStarted,
  localVoiceFor,
  markCommentHidden,
  moreFailed,
  moreStarted,
  removePendingComment,
  removePost,
  restoreHiddenComment,
  restoreHiddenPost,
  setDeleting,
  setPinned,
  setSigned,
  tapLike,
  updatePendingComment,
  wakeLikes,
  withRenewedMedia,
  type WallPage,
} from './wallModel';

/** A list or a detail opened again within this long is shown as it is; after it, it is fetched again quietly. */
/** 在这段时间内再次打开的列表或详情直接显示；超过后在后台重新获取。 */
export const WALL_REOPEN_REFRESH_MS = 30_000;
/** A deleted post fades for this long before it leaves the list. */
/** 删除的帖子先淡出这么久，再离开列表。 */
export const WALL_DELETE_FADE_MS = 200;
/** A failed 心动 is retried after this, doubling each time. */
/** 心动失败后等待这么久再重试，每次加倍。 */
export const WALL_LIKE_RETRY_BASE_MS = 1_000;

/** Calls the store needs; tests pass a fake. */
/** store 需要的接口调用；测试时传入替身。 */
export type WallStoreApi = Pick<
  WallApi,
  | 'feed'
  | 'search'
  | 'mine'
  | 'post'
  | 'create'
  | 'resolve'
  | 'bump'
  | 'upload'
  | 'remove'
  | 'like'
  | 'comment'
  | 'removeComment'
  | 'report'
  | 'notices'
  | 'markNoticesRead'
  | 'hidePost'
  | 'hideComment'
  | 'restoreComment'
  | 'pinPost'
  | 'unpinPost'
  | 'mute'
>;

/** Everything outside the store, so it can be tested in Node. */
/** store 之外的一切依赖，以便在 Node 中测试。 */
export interface WallStoreDeps {
  api: WallStoreApi;
  /**
   * The signed-in member as a 实名 comment shows them; null when signed out. Read only for a comment the member
   * chose to sign, never for an anonymous one.
   * 实名评论中显示的当前成员；未登录时为 null。只在成员选择实名的评论中读取，匿名评论从不读取。
   */
  me(): WallPerson | null;
  badge: { refresh(options?: { force?: boolean }): Promise<void>; setUnread(unread: number): void };
  /** False while the device is known to be offline. */
  /** 设备已知离线时为 false。 */
  isOnline(): boolean;
  makeClientId(): string;
  now(): number;
  /** Keeps a waiting app update from reloading the page (pwa.ts) and returns the release. */
  /** 阻止等待中的应用更新重新加载页面（pwa.ts），并返回释放函数。 */
  holdUpdate(): () => void;
  toast(text: string): void;
  announce(text: string): void;
  /**
   * Lets go of a draft photo's local thumbnail (URL.revokeObjectURL); called when the photo leaves the draft, the
   * draft is cleared or published, or the member signs out. Optional, for tests.
   * 释放草稿照片的本地缩略图（URL.revokeObjectURL）；照片离开草稿、草稿被清除或发布、成员退出登录时调用。可选，便于测试。
   */
  revokeUrl?(url: string): void;
}

/** What 发布 led to: on the wall (open the post), waiting for review (open 我的帖子), or refused. */
/** 「发布」的结果：已上墙（打开帖子）、等待审核（打开「我的帖子」），或被拒绝。 */
export type WallPublishOutcome =
  | { status: 'published'; post: WallPost }
  | { status: 'pending'; post: WallPost }
  | { status: 'failed'; message: string; code: string | null };

export interface SendWallCommentInput {
  postId: string;
  text: string;
  /** The comment answered, by id; its voice is read from the detail. */
  /** 所回复的评论 id；其称呼从详情中读取。 */
  replyToCommentId: string | null;
}

export interface WallActions {
  /** auto: only when never loaded or older than WALL_REOPEN_REFRESH_MS; refresh: always (pull to refresh, 重试). */
  /** auto：只在从未加载或超过 WALL_REOPEN_REFRESH_MS 时加载；refresh：总是加载（下拉刷新、重试）。 */
  loadList(key: WallListKey | WallSort, mode?: 'auto' | 'refresh'): Promise<void>;
  loadMore(key: WallListKey | WallSort): Promise<void>;
  /**
   * Shows the search results for `q` (put through wallLine and cut at WALL_SEARCH_MAX) in one category or all, in
   * the 'search' list. Below WALL_SEARCH_MIN code points nothing is asked and the results are cleared. The same
   * search again is answered from what is shown unless `mode` is refresh.
   * 在 'search' 列表中显示 `q`（经 wallLine 处理，并截断到 WALL_SEARCH_MAX）在某个分类或全部分类中的搜索结果。少于 WALL_SEARCH_MIN 个字时
   * 不发请求，并清除结果。再次进行同样的搜索时直接使用已显示的结果，除非 `mode` 为 refresh。
   */
  search(q: string, category: WallCategory | null, mode?: 'auto' | 'refresh'): Promise<void>;
  loadDetail(postId: string, mode?: 'auto' | 'refresh'): Promise<void>;
  /**
   * A fresh draft in the category, replacing any other (its photos are let go): the category's first kind, its
   * default identity, nothing written.
   * 在该分类中新建草稿并替换原有草稿（原有的照片会被释放）：分类的第一个小类、默认身份、尚未填写任何内容。
   */
  startDraft(category: WallCategory): void;
  /**
   * Writes into the draft, starting one in 表白 when there is none. A new category without a kind takes its first
   * kind; a kind the category does not have becomes its first. A new category without an identity keeps the draft's
   * where it can (wallSwitchedIdentity): a switch never signs an anonymous draft except into a signed-only category,
   * and 实名 carries into an anonymous-by-default category only once the member confirmed it in this draft. Choosing
   * 实名 (`anonymous: false`) in an anonymous-by-default category records that confirmation (`signedConfirmed`); the
   * composer asks before it calls this.
   * 写入草稿；没有草稿时在「表白」中新建一份。换了分类而没有给出小类时，使用新分类的第一个小类；分类没有的小类改为它的第一个。换了分类而
   * 没有给出身份时，尽量保留草稿的身份（wallSwitchedIdentity）：切换本身不会把匿名草稿变成实名，切到只能实名的分类除外；「实名」只有在
   * 成员已在这份草稿中确认过时，才会带到默认匿名的分类。在默认匿名的分类中选择「实名」（`anonymous: false`）会记下这次确认
   * （`signedConfirmed`）；发帖页在调用之前已经询问过。
   */
  updateDraft(patch: Partial<Omit<WallDraft, 'clientId' | 'media'>>): void;
  /** Adds a photo tile to the draft (a no-op without a draft or with the id already there). */
  /** 在草稿中加入一张照片（没有草稿或该 id 已存在时不做任何事）。 */
  addDraftMedia(media: WallDraftMedia): void;
  /** Updates a photo tile: its upload status, progress, the stored WallMedia, or why it failed. */
  /** 更新一张照片：上传状态、进度、保存后的 WallMedia 或失败原因。 */
  updateDraftMedia(id: string, patch: Partial<Omit<WallDraftMedia, 'id'>>): void;
  /** Takes a photo out of the draft and lets go of its thumbnail. */
  /** 把一张照片移出草稿并释放其缩略图。 */
  removeDraftMedia(id: string): void;
  /**
   * Uploads one JPEG (a photo or its preview) to POST /wall/media; the composer's upload queue calls it twice per
   * photo and puts the two keys into a WallMedia. Rejects as wallApi.upload does.
   * 把一张 JPEG（照片或其预览图）上传到 POST /wall/media；发帖页的上传队列为每张照片调用两次，再把两个 key 组合成 WallMedia。
   * 拒绝的方式与 wallApi.upload 相同。
   */
  uploadImage(file: Blob, options?: WallUploadOptions): Promise<WallUploadResponse>;
  clearDraft(): void;
  /**
   * Sends the draft as a CreateWallPostBody (wallPostBody); the draft is cleared once the server has the post. A
   * draft the shared rules refuse, or with photos still uploading, fails before sending, with the API's code
   * (wall_text_empty, wall_title_required, wall_signed_only, wall_details_invalid, wall_media_too_many) or
   * wall_uploads_pending.
   * 把草稿作为 CreateWallPostBody（wallPostBody）发送；服务器收到帖子后清除草稿。共享规则不接受的草稿，或仍有照片在上传时，在发送前就失败，
   * 并带上与接口相同的代码（wall_text_empty、wall_title_required、wall_signed_only、wall_details_invalid、wall_media_too_many）或
   * wall_uploads_pending。
   */
  publish(): Promise<WallPublishOutcome>;
  toggleLike(postId: string): void;
  /**
   * 实名 (true) or 匿名 (false) for the next comment on the post, or back to the category's default (null); ignored
   * on the viewer's own post.
   * 设置帖子下一条评论为「实名」（true）或「匿名」（false），或恢复为分类的默认身份（null）；在查看者自己的帖子下无效。
   */
  setSigned(postId: string, signed: boolean | null): void;
  /** The author marks a listing done (true) or open again (false). */
  /** 作者把信息类帖子标记为完成（true）或重新开放（false）。 */
  resolvePost(postId: string, resolved: boolean): Promise<boolean>;
  /** 擦亮: the author brings a listing back to the top of 最新. */
  /** 「擦亮」：作者把信息类帖子重新顶到「最新」的最上面。 */
  bumpPost(postId: string): Promise<boolean>;
  /** The clientId of the comment shown at once, or '' when it was refused before sending (empty, contact details, muted). */
  /** 立即显示的评论的 clientId；在发送前被拒绝时（为空、含联系方式、被禁言）为 ''。 */
  sendComment(input: SendWallCommentInput): string;
  resendComment(postId: string, clientId: string): void;
  discardComment(postId: string, clientId: string): void;
  deletePost(postId: string): Promise<boolean>;
  deleteComment(postId: string, commentId: string): Promise<boolean>;
  report(body: CreateWallReportBody): Promise<boolean>;
  /** A moderator's 隐藏 from the member pages. */
  /** 管理员在成员页面上的「隐藏」。 */
  moderatePost(postId: string, reason: string): Promise<boolean>;
  /** A moderator's 隐藏: the comment stays here marked 已隐藏, as the server keeps sending it to moderators. */
  /** 管理员的「隐藏」：评论带着「已隐藏」标记留在这里，因为服务器仍会把它发给管理员。 */
  moderateComment(postId: string, commentId: string, reason: string): Promise<boolean>;
  /** A moderator's 恢复 of a hidden comment from the member pages. */
  /** 管理员在成员页面上「恢复」被隐藏的评论。 */
  restoreComment(postId: string, commentId: string): Promise<boolean>;
  /** A moderator's 置顶 / 取消置顶 of a published post; 409 wall_pin_limit past WALL_PIN_MAX says so in a toast. */
  /** 管理员对已上墙帖子的「置顶 / 取消置顶」；超过 WALL_PIN_MAX 时 409 wall_pin_limit 以提示说明。 */
  pinPost(postId: string, pinned: boolean): Promise<boolean>;
  /** 禁言作者: placed on whoever wrote the item; the answer never says who. */
  /** 「禁言作者」：施加在内容的作者身上；回复从不透露是谁。 */
  muteAuthor(body: WallMuteBody): Promise<boolean>;
  loadNotices(mode?: 'auto' | 'refresh'): Promise<void>;
  loadMoreNotices(): Promise<void>;
  setOnline(online: boolean): void;
  /**
   * Renews the wall's image links (the media token and the per-image tokens of the viewer's own posts not on the
   * wall) from 我的帖子's first page. Without `force` only when they are needed: the token runs out within
   * MEDIA_REFRESH_LEAD_MS, or posts are shown with no token and nothing on its way would bring one. `force` (an image
   * failed to load) asks at most once every MEDIA_REFRESH_MIN_MS, so an image that is really gone cannot loop. One
   * request at a time; its answer is dropped after a sign-out or a role change.
   * 从「我的帖子」的第一页更新表白墙的图片链接（媒体令牌，以及查看者自己尚未上墙的帖子上每张图片的令牌）。不带 `force` 时只在需要时更新：
   * 令牌在 MEDIA_REFRESH_LEAD_MS 内过期，或已显示帖子却没有令牌、也没有正在进行的请求会带来令牌。`force`（有图片加载失败）每
   * MEDIA_REFRESH_MIN_MS 最多请求一次，真正不存在的图片因此不会造成循环请求。同一时间只有一个请求；退出登录或身份改变后，它的回复会被丢弃。
   */
  renewMediaToken(options?: { force?: boolean }): Promise<void>;
  /** Sign-out or another member: everything goes, the draft and unsent comments included. */
  /** 退出登录或换了成员：全部清空，包括草稿和未发出的评论。 */
  reset(): void;
  /**
   * The viewed role changed: only what the server answered for the last role goes (posts, lists, details and the
   * viewer's capabilities). The member's own work stays: the draft with its clientId, a 发布 on its way, likes and
   * comments not yet confirmed. Their requests still land; every load that left before is dropped.
   * 查看身份改变：只清除服务器按上一个身份返回的数据（帖子、列表、详情和查看者的权限）。成员自己的操作保留：草稿及其 clientId、
   * 正在进行的「发布」、尚未确认的心动和评论。这些请求仍会正常落地；在此之前发出的加载全部丢弃。
   */
  resetView(): void;
}

export type WallStore = WallState & WallActions;

function isNotFound(error: unknown, code: string): boolean {
  return error instanceof ApiClientError && error.status === 404 && error.code === code;
}

/** The post itself is gone for this viewer: the one 404 every unseen post gets. */
/** 帖子本身对查看者已不存在：所有不可见帖子都会得到的同一个 404。 */
function isPostGone(error: unknown): boolean {
  return isNotFound(error, 'wall_post_not_found') || (error instanceof ApiClientError && error.status === 404 && error.code !== 'wall_comment_not_found');
}

/** The viewer may not post, comment or like now. */
/** 查看者现在不能发帖、评论或心动。 */
export function isMuted(viewer: WallViewer | null, now: number): boolean {
  if (!viewer?.mutedUntil) return false;
  if (viewer.mutedUntil === 'forever') return true;
  const until = Date.parse(viewer.mutedUntil);
  return Number.isNaN(until) || until > now;
}

/**
 * The identity a draft takes into another category when the switch does not say: 实名 in a signed-only category;
 * otherwise 匿名 stays 匿名, so a switch never signs a post by itself; 实名 stays only where it was confirmed in this
 * draft, and else becomes the new category's default (实名 in 失物, 匿名 elsewhere).
 * 切换分类而没有指定身份时，草稿在新分类中的身份：只能实名的分类为「实名」；否则「匿名」保持「匿名」，切换本身因此不会把帖子变成实名；
 * 「实名」只有在这份草稿中确认过才保留，否则使用新分类的默认身份（失物为「实名」，其他为「匿名」）。
 */
export function wallSwitchedIdentity(draft: Pick<WallDraft, 'anonymous' | 'signedConfirmed'>, category: WallCategory): boolean {
  if (WALL_CATEGORY_SPECS[category].identity === 'signed_only') return false;
  if (draft.anonymous) return true;
  return draft.signedConfirmed ? false : wallDefaultAnonymous(category);
}

function mutedMessage(): string {
  return localizedMessage(WALL_ERROR_TEXT.wall_muted.zh);
}

/**
 * The data of 表白墙 with the optimistic model of 好友动态: lists hold ids into one record of posts, so a 心动
 * shows everywhere at once; this device's pending likes and comments are laid over the server's data, and every
 * async answer is ignored after a sign-out (generation) or when a newer request for the same thing left (tokens).
 * A load's answer is also ignored once the viewed role changed (view), while the member's own sends still land.
 * 表白墙的数据，采用与好友动态相同的乐观更新模型：列表只保存 id，指向同一份帖子记录，因此一次心动会同时显示在所有地方；本设备尚未完成
 * 的心动和评论叠加在服务器数据之上；退出登录后（generation），或同一内容有更新的请求发出后（token），所有异步返回都会被忽略。
 * 查看身份改变后（view），加载的回复也会被忽略，而成员自己发出的内容仍会正常落地。
 */
export function createWallStore(deps: WallStoreDeps) {
  let generation = 0;
  /**
   * Bumped by reset and resetView: a load (list, page, detail) that left before answers for a role no longer viewed.
   * reset 和 resetView 都会递增：在此之前发出的加载（列表、分页、详情）回答的是已不再查看的身份。
   */
  let view = 0;
  /** Orders fetches against deletions and confirmations. */
  /** 给请求与删除、确认排序。 */
  let seq = 0;
  let token = 0;
  const firstLoads = new Map<WallListKey, { token: number; promise: Promise<void> }>();
  const detailLoads = new Map<string, { token: number; promise: Promise<void> }>();
  let noticeLoad: { token: number; promise: Promise<void> } | null = null;
  /** Bumped when a list is replaced by page 1, so a next page asked for before cannot land on it. */
  /** 列表被第一页替换时递增，替换之前请求的下一页不会落到新列表上。 */
  const epochs = new Map<WallListKey, number>();
  let noticeEpoch = 0;
  /** Posts and comments deleted or hidden here, by id, with the seq of the deletion. */
  /** 在本设备删除或隐藏的帖子和评论，按 id 记录删除时的 seq。 */
  const tombstones = new Map<string, number>();
  /** Posts whose 心动 or comment from here the server confirmed, by id, with the seq of the latest confirmation. */
  /** 本设备的心动或评论已被服务器确认的帖子，按 id 记录最近一次确认时的 seq。 */
  const touched = new Map<string, number>();
  /** Comments from here the server stored, by id, with the seq of the confirmation. */
  /** 本设备发出、服务器已保存的评论，按 id 记录确认时的 seq。 */
  const confirmed = new Map<string, number>();
  /** Comments a moderator hid (a mark) or restored (null) here, with the seq, laid again over answers that left before. */
  /** 管理员在这里隐藏（标记）或恢复（null）的评论及其 seq，会重新应用到在此之前发出的请求的回复上。 */
  const marks = new Map<string, { seq: number; postId: string; hidden: WallModeration | null }>();
  /** Posts a moderator pinned or unpinned here, with the seq, laid again over answers that left before. */
  /** 管理员在这里置顶或取消置顶的帖子及其 seq，会重新应用到在此之前发出的请求的回复上。 */
  const pins = new Map<string, { seq: number; pinned: boolean }>();
  /** Posts the author resolved, reopened or bumped here, with the seq and the server's copy after it. */
  /** 作者在这里标记完成、重新开放或擦亮的帖子，以及 seq 和服务器在此之后的副本。 */
  const edits = new Map<string, { seq: number; post: WallPost; change: 'resolve' | 'bump' }>();
  /** Bumped by every new search, so a next page of the one before cannot land on the new results. */
  /** 每次新的搜索都会递增，上一次搜索的下一页因此不会落到新的结果上。 */
  let searchEpoch = 0;
  /** Posts with a resolve or 擦亮 on its way. */
  /** 正在标记完成或擦亮的帖子。 */
  const changing = new Set<string>();
  const timers = new Set<ReturnType<typeof setTimeout>>();
  let publishing: Promise<WallPublishOutcome> | null = null;
  let listening = false;
  /** The media token renewal on its way, and when a forced one last left (deps.now()). */
  /** 正在进行的媒体令牌更新，以及上一次强制更新发出的时间（deps.now()）。 */
  let renewing: Promise<void> | null = null;
  let lastForcedRenewal = -Infinity;

  const store = create<WallStore>()((set, get) => {
    const update = (change: (state: WallStore) => WallStore) => {
      const current = get();
      const next = change(current);
      if (next !== current) set(next);
    };
    const alive = (startGeneration: number) => startGeneration === generation;
    /** Still the role the load was asked as; false after a reset or a role change. */
    /** 仍是发出加载时的身份；reset 或身份改变之后为 false。 */
    const sameView = (startView: number) => startView === view;
    const later = (run: () => void, ms: number) => {
      const timer = setTimeout(() => {
        timers.delete(timer);
        run();
      }, ms);
      timers.add(timer);
      return timer;
    };
    const cancel = (timer: ReturnType<typeof setTimeout>) => {
      clearTimeout(timer);
      timers.delete(timer);
    };
    const nowIso = () => new Date(deps.now()).toISOString();
    const offlineFailure = (error: unknown) => error instanceof TypeError && (!deps.isOnline() || !get().online);
    const epochOf = (key: WallListKey) => epochs.get(key) ?? 0;
    const after = (map: Map<string, number>, id: string, startSeq: number) => {
      const at = map.get(id);
      return at !== undefined && at > startSeq;
    };
    const since = (map: Map<string, number>, startSeq: number) => {
      const ids = new Set<string>();
      for (const [id, at] of map) if (at > startSeq) ids.add(id);
      return ids;
    };
    const touch = (postId: string) => {
      seq += 1;
      touched.set(postId, seq);
    };
    const bury = (id: string) => {
      seq += 1;
      tombstones.set(id, seq);
    };
    const filterPage = (page: WallPage, startSeq: number): WallPage => ({
      ...page,
      posts: page.posts.filter((post) => !after(tombstones, post.id, startSeq)),
      pinned: page.pinned?.filter((post) => !after(tombstones, post.id, startSeq)),
    });
    const muted = () => isMuted(get().viewer, deps.now());
    /** Moderation done here since `startSeq`, laid over an answer to a request that left before it. */
    /** 把 `startSeq` 之后在这里做的管理操作，重新应用到在那之前发出的请求的回复上。 */
    const reapply = <S extends WallState>(state: S, startSeq: number): S => {
      let next = state;
      for (const [postId, pin] of pins) if (pin.seq > startSeq) next = setPinned(next, postId, pin.pinned);
      for (const edit of edits.values()) if (edit.seq > startSeq) next = applyPostUpdate(next, edit.post, edit.change, { merge: true });
      for (const [commentId, mark] of marks) if (mark.seq > startSeq) next = markCommentHidden(next, mark.postId, commentId, mark.hidden);
      return next;
    };

    /** The post is gone for this viewer: off every list, its detail says so. */
    /** 帖子对查看者已不存在：从所有列表中拿掉，详情显示它已不存在。 */
    function gone(postId: string) {
      bury(postId);
      update((state) => {
        let next = removePost(state, postId);
        if (next.pendingComments[postId]) {
          const pendingComments = { ...next.pendingComments };
          delete pendingComments[postId];
          next = { ...next, pendingComments };
        }
        if (next.likes[postId]) {
          const likes = { ...next.likes };
          delete likes[postId];
          next = { ...next, likes };
        }
        return next;
      });
    }

    /**
     * A moderator's 隐藏 or 恢复 of a comment answered after the viewed role changed. Whether the comment is shown,
     * and with what mark, is the new role's to say, so instead of a mark the detail is asked for again, after the
     * server has applied it.
     * 管理员对评论的「隐藏」或「恢复」在查看身份改变之后才返回。评论是否显示、带什么标记，由新身份决定，所以不在本地标记，而是在服务器
     * 已生效之后重新请求详情。
     */
    function refreshAfterRoleChange(postId: string) {
      if (get().details[postId]) void get().loadDetail(postId, 'refresh');
    }

    /**
     * 标记完成, 重新开放 or 擦亮 by the author: the server's copy of the post goes in and the lists follow it
     * (applyPostUpdate); the change is kept to lay over answers to loads that left before it. One at a time per post.
     * After a role change only a post already shown again takes the change, field by field.
     * 作者的「标记完成」「重新开放」或「擦亮」：写入服务器的帖子副本，列表随之调整（applyPostUpdate）；这次改变会保留下来，叠加到在它之前
     * 发出的加载的回复上。每条帖子同一时间只进行一个。身份改变之后，只有已经重新显示的帖子逐字段接受这次改变。
     */
    async function changePost(postId: string, change: 'resolve' | 'bump', send: () => Promise<WallPostUpdatedResponse>): Promise<boolean> {
      if (changing.has(postId)) return false;
      changing.add(postId);
      const startGeneration = generation;
      const startView = view;
      try {
        const res = await send();
        if (!alive(startGeneration)) return false;
        seq += 1;
        edits.set(postId, { seq, post: res.post, change });
        update((state) => applyPostUpdate(state, res.post, change, { merge: !sameView(startView) }));
        if (change === 'bump') deps.toast(tr('已擦亮', 'Bumped'));
        else if (res.post.state === 'resolved') {
          const done = wallResolvedLabel(res.post.category, res.post.kind)?.done;
          // The label as it is, since English labels are phrases (Got it, Found a place) that read wrong lowercased.
          // 标签原样显示，因为英文标签是短语（Got it、Found a place），改成小写读起来不对。
          deps.toast(done ? tr(`已标记为${done.zh}`, `Marked: ${done.en}`) : tr('已标记', 'Marked'));
        } else deps.toast(tr('已重新开放', 'Reopened'));
        return true;
      } catch (error) {
        if (!alive(startGeneration)) return false;
        if (isNotFound(error, 'wall_post_not_found')) gone(postId);
        deps.toast(wallErrorMessage(error));
        return false;
      } finally {
        if (alive(startGeneration)) changing.delete(postId);
      }
    }

    function listen() {
      if (listening || typeof window === 'undefined') return;
      listening = true;
      window.addEventListener('online', () => get().setOnline(true));
      window.addEventListener('offline', () => get().setOnline(false));
    }

    async function fetchPage(key: WallListKey, cursor: string | null): Promise<WallPage> {
      if (key === 'mine') {
        const res = await deps.api.mine(cursor);
        return { posts: res.posts, nextCursor: res.nextCursor, mediaToken: res.mediaToken };
      }
      if (key === 'search') {
        const search = get().searchQuery;
        if (!search) return { posts: [], nextCursor: null };
        const res = await deps.api.search(search.q, search.category, cursor);
        return { posts: res.posts, nextCursor: res.nextCursor, viewer: res.viewer };
      }
      const query = wallFeedQueryOf(key) ?? { sort: 'latest', category: null, open: false };
      const res = await deps.api.feed(query.sort, cursor, { category: query.category, open: query.open });
      // Pinned posts come with page 1 of 最新 only.
      // 置顶帖子只随「最新」的第一页一起到达。
      const pinned = cursor === null && query.sort === 'latest' ? res.pinned : [];
      return { posts: res.posts, pinned, nextCursor: res.nextCursor, viewer: res.viewer };
    }

    /** Why the draft cannot go yet, naming a field as its composer row does, as the API would. */
    /** 草稿暂时不能发出的原因；字段名与发帖页那一行一致，与接口的说法相同。 */
    function problemMessage(problem: WallDraftProblem, draft: WallDraft): string {
      if (problem.code === 'wall_details_invalid') {
        const at = { category: draft.category, kind: draft.kind, details: wallDraftDetails(draft.details) };
        return localizedMessage(wallFieldErrorText(problem.field, problem.missing, at).zh);
      }
      if (problem.code === 'wall_uploads_pending') return tr('图片还在上传，请稍候', 'Photos are still uploading. Wait a moment.');
      return localizedMessage(WALL_ERROR_TEXT[problem.code].zh);
    }

    /** Lets go of the thumbnails of photos leaving the draft. */
    /** 释放离开草稿的照片的缩略图。 */
    function revoke(media: readonly WallDraftMedia[]) {
      if (!deps.revokeUrl) return;
      for (const item of media) if (item.localUrl) deps.revokeUrl(item.localUrl);
    }

    /** The draft, or a fresh one in 表白, so the v1 composer keeps working without choosing a category. */
    /** 当前草稿；没有时在「表白」中新建一份，v1 的发帖页因此无需选择分类也能使用。 */
    function draftOrNew(state: WallState): WallDraft {
      return state.draft ?? newWallDraft(deps.makeClientId());
    }

    function sendLike(postId: string) {
      const intent = get().likes[postId];
      if (!intent || intent.inFlight) return;
      if (!get().online) {
        update((state) => likeFailed(state, postId, true).state);
        return;
      }
      const startGeneration = generation;
      update((state) => likeStarted(state, postId));
      deps.api
        .like(postId, { liked: intent.desired })
        .then((res) => {
          if (!alive(startGeneration)) return;
          touch(postId);
          const result = likeSettled(get(), postId, res);
          set(result.state);
          if (result.resend) sendLike(postId);
        })
        .catch((error: unknown) => {
          if (!alive(startGeneration)) return;
          if (isPostGone(error)) {
            gone(postId);
            deps.toast(wallErrorMessage(error));
            return;
          }
          const final = isFinalWallError(error);
          const result = likeFailed(get(), postId, offlineFailure(error), final);
          set(result.state);
          if (result.retry) {
            const failures = result.state.likes[postId]?.failures ?? 1;
            later(() => sendLike(postId), WALL_LIKE_RETRY_BASE_MS * 2 ** (failures - 1));
          }
          if (result.reverted) deps.toast(final ? wallErrorMessage(error) : tr('操作失败，请重试', "That didn't work. Try again."));
        });
    }

    function deliverComment(postId: string, clientId: string) {
      const pending = findPendingComment(get(), postId, clientId);
      if (!pending) return;
      if (!get().online) {
        update((state) => updatePendingComment(state, postId, clientId, { status: 'waiting', failure: null }));
        return;
      }
      const startGeneration = generation;
      update((state) => updatePendingComment(state, postId, clientId, { status: 'sending', failure: null }));
      deps.api
        .comment(postId, { clientId, body: pending.body, anonymous: pending.anonymous, replyToCommentId: pending.replyTo?.commentId ?? null })
        .then((res) => {
          if (!alive(startGeneration)) return;
          touch(postId);
          seq += 1;
          confirmed.set(res.comment.id, seq);
          update((state) => confirmComment(state, postId, clientId, res));
        })
        .catch((error: unknown) => {
          if (!alive(startGeneration) || !findPendingComment(get(), postId, clientId)) return;
          if (isNotFound(error, 'wall_post_not_found')) {
            gone(postId);
            deps.toast(wallErrorMessage(error));
            return;
          }
          if (offlineFailure(error)) {
            update((state) => updatePendingComment(state, postId, clientId, { status: 'waiting', failure: null }));
            return;
          }
          update((state) => updatePendingComment(state, postId, clientId, { status: 'failed', failure: wallErrorMessage(error), retryable: !isFinalWallError(error) }));
          deps.announce(tr('评论发送失败', "Couldn't send the comment"));
        });
    }

    async function runPublish(): Promise<WallPublishOutcome> {
      const draft = get().draft;
      if (!draft) return { status: 'failed', message: localizedMessage(WALL_ERROR_TEXT.wall_text_empty.zh), code: 'wall_text_empty' };
      const request = wallPostBody(draft, new Date(deps.now()));
      if (!request.ok) return { status: 'failed', message: problemMessage(request.problem, draft), code: request.problem.code };
      if (muted()) return { status: 'failed', message: mutedMessage(), code: 'wall_muted' };
      const startGeneration = generation;
      try {
        const res = await deps.api.create(request.body);
        if (!alive(startGeneration)) return { status: 'failed', message: '', code: null };
        const post = res.post;
        update((state) => {
          const next = insertPublished(state, post);
          // Only the draft this answer was for is cleared; an edit made meanwhile stays.
          // 只清除这次回复所对应的草稿；期间做的修改保留。
          if (next.draft?.clientId !== draft.clientId) return next;
          revoke(next.draft.media);
          return { ...next, draft: null };
        });
        const pending = post.status === 'pending' || post.status === 'rejected';
        deps.announce(pending ? tr('已提交审核', 'Sent for review') : tr('已发布', 'Posted'));
        return pending ? { status: 'pending', post } : { status: 'published', post };
      } catch (error) {
        if (error instanceof ApiClientError && error.code === 'wall_daily_limit') {
          update((state) => (state.viewer && state.viewer.postsLeft !== 0 ? { ...state, viewer: { ...state.viewer, postsLeft: 0 } } : state));
        }
        return { status: 'failed', message: wallErrorMessage(error), code: error instanceof ApiClientError ? error.code : null };
      }
    }

    return {
      ...initialWallState(deps.isOnline()),

      loadList: (asked, mode = 'auto') => {
        listen();
        const key = wallListKey(asked);
        const list = listOf(get(), key);
        const fresh = list.status === 'ready' && list.loadedAt !== null && deps.now() - list.loadedAt < WALL_REOPEN_REFRESH_MS;
        const running = firstLoads.get(key);
        if (mode === 'auto' && (fresh || running)) return running?.promise ?? Promise.resolve();
        const startView = view;
        const startSeq = seq;
        token += 1;
        const mine = token;
        update((state) => listStarted(state, key));
        const promise = fetchPage(key, null)
          .then((page) => {
            if (!sameView(startView) || firstLoads.get(key)?.token !== mine) return;
            epochs.set(key, epochOf(key) + 1);
            update((state) => reapply(applyFirstPage(state, key, filterPage(page, startSeq), deps.now(), since(touched, startSeq)), startSeq));
          })
          .catch((error: unknown) => {
            if (!sameView(startView) || firstLoads.get(key)?.token !== mine) return;
            update((state) => listFailed(state, key, wallErrorMessage(error)));
          })
          .finally(() => {
            if (firstLoads.get(key)?.token === mine) firstLoads.delete(key);
          });
        firstLoads.set(key, { token: mine, promise });
        return promise;
      },

      loadMore: async (asked) => {
        const key = wallListKey(asked);
        const list = listOf(get(), key);
        const cursor = list.nextCursor;
        if (!cursor || list.status !== 'ready' || list.more === 'loading' || firstLoads.has(key)) return;
        const startView = view;
        const epoch = epochOf(key);
        const startSearch = searchEpoch;
        const startSeq = seq;
        update((state) => moreStarted(state, key));
        try {
          const page = await fetchPage(key, cursor);
          if (!sameView(startView) || epochOf(key) !== epoch || listOf(get(), key).nextCursor !== cursor) return;
          if (key === 'search' && searchEpoch !== startSearch) return;
          update((state) => reapply(appendPage(state, key, filterPage(page, startSeq), since(touched, startSeq)), startSeq));
        } catch {
          if (!sameView(startView) || epochOf(key) !== epoch) return;
          update((state) => moreFailed(state, key));
        }
      },

      search: (q, category, mode = 'auto') => {
        const line = [...wallLine(q)].slice(0, WALL_SEARCH_MAX).join('');
        const current = get().searchQuery;
        if (wallTextLength(line) < WALL_SEARCH_MIN) {
          if (!current && !get().lists.search) return Promise.resolve();
          searchEpoch += 1;
          firstLoads.delete('search');
          update((state) => {
            const lists = { ...state.lists };
            delete lists.search;
            return { ...state, searchQuery: null, lists };
          });
          return Promise.resolve();
        }
        const same = current?.q === line && current.category === category;
        if (!same) {
          searchEpoch += 1;
          // A new search starts from nothing, so the old results never show under the new words.
          // 新的搜索从空白开始，旧的结果因此不会显示在新的搜索词下面。
          firstLoads.delete('search');
          epochs.set('search', epochOf('search') + 1);
          update((state) => ({ ...state, searchQuery: { q: line, category }, lists: { ...state.lists, search: emptyWallList('search') } }));
        }
        return get().loadList('search', same ? mode : 'refresh');
      },

      loadDetail: (postId, mode = 'auto') => {
        listen();
        const detail = get().details[postId];
        const fresh = detail?.status === 'ready' && detail.loadedAt !== null && deps.now() - detail.loadedAt < WALL_REOPEN_REFRESH_MS;
        const running = detailLoads.get(postId);
        if (mode === 'auto' && (fresh || running)) return running?.promise ?? Promise.resolve();
        const startView = view;
        const startSeq = seq;
        token += 1;
        const mine = token;
        update((state) => detailStarted(state, postId));
        const promise = deps.api
          .post(postId)
          .then((res) => {
            if (!sameView(startView) || detailLoads.get(postId)?.token !== mine) return;
            if (after(tombstones, postId, startSeq) || get().deletedPosts[postId]) return;
            update((state) =>
              reapply(
                applyDetail(state, postId, res, deps.now(), {
                  keepActivity: after(touched, postId, startSeq),
                  removed: since(tombstones, startSeq),
                  sentMeanwhile: since(confirmed, startSeq),
                }),
                startSeq,
              ),
            );
          })
          .catch((error: unknown) => {
            if (!sameView(startView) || detailLoads.get(postId)?.token !== mine) return;
            if (isNotFound(error, 'wall_post_not_found') || (error instanceof ApiClientError && error.status === 404)) {
              gone(postId);
              return;
            }
            update((state) => detailFailed(state, postId, wallErrorMessage(error)));
          })
          .finally(() => {
            if (detailLoads.get(postId)?.token === mine) detailLoads.delete(postId);
          });
        detailLoads.set(postId, { token: mine, promise });
        return promise;
      },

      startDraft: (category) =>
        update((state) => {
          if (state.draft) revoke(state.draft.media);
          return { ...state, draft: newWallDraft(deps.makeClientId(), category) };
        }),

      updateDraft: (patch) =>
        update((state) => {
          const draft = draftOrNew(state);
          const next: WallDraft = { ...draft, ...patch };
          if (patch.category && patch.category !== draft.category) {
            if (patch.kind === undefined) next.kind = defaultWallKind(patch.category);
            if (patch.anonymous === undefined) next.anonymous = wallSwitchedIdentity(draft, patch.category);
          }
          // 实名 picked in an anonymous-by-default category: the composer confirmed it first, so it holds for this draft.
          // 在默认匿名的分类中选择了「实名」：发帖页已先确认过，因此对这份草稿一直有效。
          if (patch.anonymous === false && WALL_CATEGORY_SPECS[next.category].identity === 'anonymous_default') next.signedConfirmed = true;
          if (!isWallKindOf(next.category, next.kind)) next.kind = defaultWallKind(next.category);
          const changed = (Object.keys(next) as (keyof WallDraft)[]).some((key) => next[key] !== draft[key]);
          if (!changed && state.draft) return state;
          return { ...state, draft: next };
        }),

      addDraftMedia: (media) =>
        update((state) => {
          if (!state.draft || state.draft.media.some((item) => item.id === media.id)) return state;
          return { ...state, draft: { ...state.draft, media: [...state.draft.media, media] } };
        }),

      updateDraftMedia: (id, patch) =>
        update((state) => {
          const draft = state.draft;
          if (!draft?.media.some((item) => item.id === id)) return state;
          return { ...state, draft: { ...draft, media: draft.media.map((item) => (item.id === id ? { ...item, ...patch } : item)) } };
        }),

      removeDraftMedia: (id) =>
        update((state) => {
          const draft = state.draft;
          const removed = draft?.media.filter((item) => item.id === id) ?? [];
          if (!draft || removed.length === 0) return state;
          revoke(removed);
          return { ...state, draft: { ...draft, media: draft.media.filter((item) => item.id !== id) } };
        }),

      uploadImage: (file, options) => deps.api.upload(file, options),

      clearDraft: () =>
        update((state) => {
          if (!state.draft) return state;
          revoke(state.draft.media);
          return { ...state, draft: null };
        }),

      publish: () => {
        if (publishing) return publishing;
        const run = runPublish().finally(() => {
          if (publishing === run) publishing = null;
        });
        publishing = run;
        return run;
      },

      toggleLike: (postId) => {
        const post = get().posts[postId];
        if (!post || !post.canInteract) return;
        if (muted()) {
          deps.toast(mutedMessage());
          return;
        }
        const result = tapLike(get(), postId);
        set(result.state);
        const liked = result.state.likes[postId]?.desired ?? result.state.posts[postId]?.likedByMe ?? false;
        deps.announce(liked ? tr('已心动', 'Liked') : tr('已取消心动', 'Like removed'));
        if (result.send) sendLike(postId);
      },

      setSigned: (postId, signed) => update((state) => (state.posts[postId]?.isMine ? state : setSigned(state, postId, signed))),

      resolvePost: (postId, resolved) => changePost(postId, 'resolve', () => deps.api.resolve(postId, resolved)),

      bumpPost: (postId) => changePost(postId, 'bump', () => deps.api.bump(postId)),

      sendComment: (input) => {
        const body = normalizeWallText(input.text);
        const state = get();
        const post = state.posts[input.postId];
        if (!body || !post) return '';
        if (muted()) {
          deps.toast(mutedMessage());
          return '';
        }
        if (findWallContacts(body).length > 0) {
          deps.toast(localizedMessage(WALL_ERROR_TEXT.wall_comment_contact.zh));
          return '';
        }
        const comments = state.details[input.postId]?.comments ?? [];
        const anonymous = !commentsSigned(state, input.postId);
        const replied: WallComment | undefined = input.replyToCommentId ? comments.find((comment) => comment.id === input.replyToCommentId) : undefined;
        const clientId = deps.makeClientId();
        const local: LocalWallComment = {
          clientId,
          postId: input.postId,
          body,
          anonymous,
          voice: localVoiceFor(post, comments, anonymous, anonymous ? null : deps.me()),
          replyTo: replied ? { commentId: replied.id, voice: replied.voice } : null,
          createdAt: nowIso(),
          status: state.online ? 'sending' : 'waiting',
          failure: null,
          retryable: true,
          autoRetried: false,
        };
        // A voice is chosen for one comment at a time: the next one starts from the category's default again.
        // 身份每次只对一条评论有效：下一条评论重新从分类的默认身份开始。
        update((current) => setSigned(addPendingComment(current, local), input.postId, null));
        deps.announce(tr('评论已发送', 'Comment sent'));
        deliverComment(input.postId, clientId);
        return clientId;
      },

      resendComment: (postId, clientId) => {
        const pending = findPendingComment(get(), postId, clientId);
        if (!pending || pending.status === 'sending' || !pending.retryable) return;
        deliverComment(postId, clientId);
      },

      discardComment: (postId, clientId) => update((state) => removePendingComment(state, postId, clientId)),

      deletePost: async (postId) => {
        const state = get();
        if (!state.posts[postId] || state.deleting[postId] || state.deletedPosts[postId]) return false;
        const startGeneration = generation;
        let hidden = false;
        let done = false;
        const finish = () => gone(postId);
        update((current) => setDeleting(current, postId, true));
        const fade = later(() => {
          hidden = true;
          if (done) finish();
          else update((current) => hidePost(current, postId));
        }, WALL_DELETE_FADE_MS);
        try {
          await deps.api.remove(postId);
        } catch (error) {
          if (!alive(startGeneration)) return false;
          // A 404 means it is already gone, which is what was asked.
          // 404 表示它已经不在了，正是想要的结果。
          if (!(error instanceof ApiClientError && error.status === 404)) {
            cancel(fade);
            update((current) => (hidden ? restoreHiddenPost(current, postId) : setDeleting(current, postId, false)));
            deps.toast(wallErrorMessage(error));
            return false;
          }
        }
        if (!alive(startGeneration)) return false;
        done = true;
        if (hidden) finish();
        deps.announce(tr('已删除', 'Deleted'));
        return true;
      },

      deleteComment: async (postId, commentId) => {
        const state = get();
        if (!state.details[postId]?.comments.some((comment) => comment.id === commentId) || state.deletedComments[commentId]) return false;
        const startGeneration = generation;
        update((current) => hideComment(current, postId, commentId));
        let commentCount: number | undefined;
        try {
          commentCount = (await deps.api.removeComment(commentId)).commentCount;
        } catch (error) {
          if (!alive(startGeneration)) return false;
          if (isNotFound(error, 'wall_post_not_found')) {
            gone(postId);
            return false;
          }
          // wall_comment_not_found: it is already gone, which is what was asked.
          // wall_comment_not_found：评论已经不在了，正是想要的结果。
          if (!isNotFound(error, 'wall_comment_not_found')) {
            update((current) => restoreHiddenComment(current, commentId));
            deps.toast(wallErrorMessage(error));
            return false;
          }
        }
        if (!alive(startGeneration)) return false;
        bury(commentId);
        // A detail loaded again after a role change may hold the comment once more; it leaves that one too.
        // 身份改变后重新加载的详情可能又带上了这条评论；它也从那里离开。
        update((current) => forgetHiddenComment(hideComment(current, postId, commentId), commentId, commentCount));
        deps.announce(tr('已删除', 'Deleted'));
        return true;
      },

      report: async (body) => {
        const startGeneration = generation;
        try {
          await deps.api.report(body);
          if (!alive(startGeneration)) return false;
          deps.toast(tr('已投诉，管理员会尽快处理', 'Reported. A moderator will look at it soon.'));
          return true;
        } catch (error) {
          if (alive(startGeneration)) deps.toast(wallErrorMessage(error));
          return false;
        }
      },

      moderatePost: async (postId, reason) => {
        const startGeneration = generation;
        try {
          await deps.api.hidePost(postId, reason.trim() ? { reason: reason.trim() } : {});
        } catch (error) {
          if (alive(startGeneration)) deps.toast(wallErrorMessage(error));
          return false;
        }
        if (!alive(startGeneration)) return false;
        gone(postId);
        deps.toast(tr('已隐藏', 'Hidden'));
        return true;
      },

      moderateComment: async (postId, commentId, reason) => {
        const startGeneration = generation;
        const startView = view;
        try {
          await deps.api.hideComment(commentId, reason.trim() ? { reason: reason.trim() } : {});
        } catch (error) {
          if (alive(startGeneration)) deps.toast(wallErrorMessage(error));
          return false;
        }
        if (!alive(startGeneration)) return false;
        if (!sameView(startView)) {
          deps.toast(tr('已隐藏', 'Hidden'));
          refreshAfterRoleChange(postId);
          return true;
        }
        // The server keeps sending a hidden comment to moderators, marked, so it stays here with the same mark.
        // 服务器仍会把隐藏的评论连同标记发给管理员，所以它带着同样的标记留在这里。
        const hidden: WallModeration = { at: nowIso(), reason: reason.trim() || null };
        touch(postId);
        marks.set(commentId, { seq, postId, hidden });
        update((state) => markCommentHidden(state, postId, commentId, hidden, { count: true }));
        deps.toast(tr('已隐藏', 'Hidden'));
        return true;
      },

      restoreComment: async (postId, commentId) => {
        const startGeneration = generation;
        const startView = view;
        try {
          await deps.api.restoreComment(commentId);
        } catch (error) {
          if (alive(startGeneration)) deps.toast(wallErrorMessage(error));
          return false;
        }
        if (!alive(startGeneration)) return false;
        if (!sameView(startView)) {
          deps.toast(tr('已恢复', 'Restored'));
          refreshAfterRoleChange(postId);
          return true;
        }
        touch(postId);
        marks.set(commentId, { seq, postId, hidden: null });
        update((state) => markCommentHidden(state, postId, commentId, null, { count: true }));
        deps.toast(tr('已恢复', 'Restored'));
        return true;
      },

      pinPost: async (postId, pinned) => {
        const startGeneration = generation;
        try {
          await (pinned ? deps.api.pinPost(postId) : deps.api.unpinPost(postId));
        } catch (error) {
          if (!alive(startGeneration)) return false;
          if (isNotFound(error, 'wall_post_not_found')) gone(postId);
          deps.toast(wallErrorMessage(error));
          return false;
        }
        if (!alive(startGeneration)) return false;
        seq += 1;
        pins.set(postId, { seq, pinned });
        update((state) => setPinned(state, postId, pinned));
        deps.toast(pinned ? tr('已置顶', 'Pinned') : tr('已取消置顶', 'Unpinned'));
        return true;
      },

      muteAuthor: async (body) => {
        const startGeneration = generation;
        try {
          await deps.api.mute(body);
        } catch (error) {
          if (alive(startGeneration)) deps.toast(wallErrorMessage(error));
          return false;
        }
        if (!alive(startGeneration)) return false;
        deps.toast(tr('已禁言作者', 'The author is muted'));
        return true;
      },

      loadNotices: (mode = 'auto') => {
        const current = get().notices;
        if (mode === 'auto' && (noticeLoad || current.status === 'ready')) return noticeLoad?.promise ?? Promise.resolve();
        const startGeneration = generation;
        token += 1;
        const mine = token;
        update((state) => ({
          ...state,
          notices: state.notices.status === 'ready' ? { ...state.notices, refreshing: true } : { ...state.notices, status: 'loading', error: null },
        }));
        const promise = deps.api
          .notices(null)
          .then((res) => {
            if (!alive(startGeneration) || noticeLoad?.token !== mine) return;
            noticeEpoch += 1;
            update((state) => ({ ...state, notices: { items: res.notices, nextCursor: res.nextCursor, status: 'ready', refreshing: false, more: 'idle', error: null } }));
            // Opening 消息 reads them all; the rows keep their unread look for this visit.
            // 打开「消息」即全部已读；本次浏览中这些行仍保持未读的样式。
            if (!res.notices.some((notice) => !notice.read)) {
              deps.badge.setUnread(0);
              return;
            }
            deps.api
              .markNoticesRead()
              .then(() => {
                if (alive(startGeneration)) deps.badge.setUnread(0);
              })
              .catch(() => {
                // The badge stays; the next visit marks them again.
                // 角标保留；下次打开时再标记。
              });
          })
          .catch((error: unknown) => {
            if (!alive(startGeneration) || noticeLoad?.token !== mine) return;
            const message = wallErrorMessage(error);
            update((state) => ({
              ...state,
              notices: state.notices.status === 'ready' ? { ...state.notices, refreshing: false, error: message } : { ...state.notices, status: 'error', refreshing: false, error: message },
            }));
          })
          .finally(() => {
            if (noticeLoad?.token === mine) noticeLoad = null;
          });
        noticeLoad = { token: mine, promise };
        return promise;
      },

      loadMoreNotices: async () => {
        const current = get().notices;
        const cursor = current.nextCursor;
        if (!cursor || current.status !== 'ready' || current.more === 'loading' || noticeLoad) return;
        const startGeneration = generation;
        const epoch = noticeEpoch;
        update((state) => ({ ...state, notices: { ...state.notices, more: 'loading' } }));
        try {
          const res = await deps.api.notices(cursor);
          if (!alive(startGeneration) || noticeEpoch !== epoch || get().notices.nextCursor !== cursor) return;
          update((state) => {
            const known = new Set(state.notices.items.map((notice) => notice.id));
            return {
              ...state,
              notices: { ...state.notices, items: [...state.notices.items, ...res.notices.filter((notice) => !known.has(notice.id))], nextCursor: res.nextCursor, more: 'idle' },
            };
          });
        } catch {
          if (!alive(startGeneration) || noticeEpoch !== epoch) return;
          update((state) => ({ ...state, notices: { ...state.notices, more: 'failed' } }));
        }
      },

      setOnline: (online) => {
        if (get().online === online) return;
        set({ online });
        if (!online) return;
        const woken = wakeLikes(get());
        set(woken.state);
        for (const postId of woken.send) sendLike(postId);
        // A comment waiting for the network goes out on every return online; a failed one is tried once by itself,
        // then waits for 重新发送.
        // 等待网络的评论在每次恢复联网时都会发出；失败的评论自动重试一次，之后等成员点「重新发送」。
        for (const [postId, pending] of Object.entries(get().pendingComments)) {
          for (const comment of pending) {
            if (!comment.retryable) continue;
            if (comment.status === 'failed') {
              if (comment.autoRetried) continue;
              update((state) => updatePendingComment(state, postId, comment.clientId, { autoRetried: true }));
            } else if (comment.status !== 'waiting') {
              continue;
            }
            deliverComment(postId, comment.clientId);
          }
        }
        for (const [key, list] of Object.entries(get().lists) as [WallListKey, WallList | undefined][]) {
          if (list?.status === 'error' && !firstLoads.has(key)) void get().loadList(key, 'refresh');
        }
      },

      renewMediaToken: ({ force = false } = {}) => {
        if (renewing) return renewing;
        const state = get();
        const now = deps.now();
        if (force) {
          if (now - lastForcedRenewal < MEDIA_REFRESH_MIN_MS) return Promise.resolve();
          lastForcedRenewal = now;
        } else if (state.mediaToken) {
          const expiry = mediaTokenExpiry(state.mediaToken);
          if (expiry === null || expiry - now > MEDIA_REFRESH_LEAD_MS) return Promise.resolve();
        } else {
          // No token: a load on its way brings one; with nothing shown, the page's own load will.
          // 没有令牌：正在进行的加载会带来令牌；什么都没显示时，页面自己的加载会带来。
          const shown = Object.values(state.posts).some((post) => post.media.length > 0);
          if (!shown || firstLoads.size > 0 || detailLoads.size > 0) return Promise.resolve();
        }
        const startGeneration = generation;
        const startView = view;
        const promise = deps.api
          .mine(null)
          .then((res) => {
            if (!alive(startGeneration) || !sameView(startView)) return;
            update((current) => withRenewedMedia(current, res.posts, res.mediaToken));
          })
          .catch(() => {
            // Quiet: the images keep their tap-to-retry, and the next page show or visit tries again.
            // 不提示：图片仍可点击重试，下一次显示页面或访问时会再试。
          })
          .finally(() => {
            if (renewing === promise) renewing = null;
          });
        renewing = promise;
        return promise;
      },

      reset: () => {
        generation += 1;
        view += 1;
        for (const timer of timers) clearTimeout(timer);
        timers.clear();
        firstLoads.clear();
        detailLoads.clear();
        noticeLoad = null;
        epochs.clear();
        tombstones.clear();
        touched.clear();
        confirmed.clear();
        marks.clear();
        pins.clear();
        edits.clear();
        changing.clear();
        searchEpoch += 1;
        publishing = null;
        renewing = null;
        lastForcedRenewal = -Infinity;
        if (get().draft) revoke(get().draft?.media ?? []);
        set({ ...initialWallState(deps.isOnline()), resets: get().resets + 1 });
      },

      resetView: () => {
        // Loads that left before answer for the old role; the next ones start afresh instead of joining them.
        // 之前发出的加载回答的是旧身份；之后的加载重新开始，而不是加入它们。
        view += 1;
        firstLoads.clear();
        detailLoads.clear();
        renewing = null;
        // Timers (fades, like retries), publishing, generation and the seq maps stay: they serve the member's own
        // requests, which still land, and a map entry only touches answers to loads that left before it was made.
        // 计时器（淡出、心动重试）、publishing、generation 和各个 seq 记录都保留：它们服务于成员自己的请求，这些请求仍会落地；
        // 而记录只作用于在它之前发出的加载的回复。
        update((state) => ({
          ...state,
          posts: {},
          lists: {},
          details: {},
          viewer: null,
          // The token was issued for the old role (a moderator's opens posts that are not on the wall), so it goes too;
          // the next answer brings one for the new role.
          // 令牌是为旧身份签发的（管理员的令牌能打开不在墙上的帖子），因此也清除；下一次回复会带来新身份的令牌。
          mediaToken: null,
          // Snapshots for putting a deletion back hold the old role's copy, so they go too; the deletion still lands.
          // 用于撤回删除的快照保存的是旧身份的副本，因此也清除；删除本身仍会落地。
          deleting: {},
          deletedPosts: {},
          deletedComments: {},
          resets: state.resets + 1,
        }));
      },
    };
  });

  // A comment written here lives only in memory until the server has it, so from 发送 until it lands a waiting app
  // update must not reload the page. A failed one waits for the member; 删除 or a sign-out lets go.
  // 本设备发出的评论在服务器收到之前只保存在内存中，所以从「发送」到成功，等待中的应用更新都不能重新加载页面。失败的评论等成员处理；
  // 「删除」或退出登录时释放。
  let releaseUpdate: (() => void) | null = null;
  store.subscribe((state, prev) => {
    if (state.pendingComments === prev.pendingComments) return;
    const busy = Object.values(state.pendingComments).some((pending) => pending.some((comment) => comment.status !== 'failed'));
    if (busy && !releaseUpdate) {
      releaseUpdate = deps.holdUpdate();
    } else if (!busy && releaseUpdate) {
      const release = releaseUpdate;
      releaseUpdate = null;
      release();
    }
  });

  return store;
}

export type WallStoreHook = ReturnType<typeof createWallStore>;

/**
 * The member as their own 实名 comment shows them: name, avatar and title, never more. The role is the real one,
 * as the server signs with it, not a test identity being viewed.
 * 成员自己的实名评论中显示的样子：姓名、头像和头衔，不含其他信息。身份是真实身份，与服务器署名时一致，而不是正在查看的测试身份。
 */
export function wallPersonOf(member: MemberSelf | null): WallPerson | null {
  if (!member) return null;
  const role = member.realRole ?? member.role;
  return { id: member.id, displayName: member.displayName, avatarKey: member.avatarKey, role, title: roleTitle(role) };
}

/**
 * Clears the store when the member signs out or another member signs in. When the viewed role changes (a system
 * administrator starting or ending a test identity, or a new role picked up by refreshMember on focus), only what
 * was answered for the old role goes, from moderator menus to hidden comments; the member's draft, a 发布 on its way
 * and unsent comments stay (resetView). Returns the unsubscribe function.
 * 成员退出或换了一个成员登录时清空 store。查看身份改变时（系统管理员开始或结束测试身份，或回到前台时 refreshMember 取到了新身份），
 * 只清除按旧身份返回的内容，从管理菜单到被隐藏的评论；成员的草稿、正在进行的「发布」和未发出的评论保留（resetView）。返回取消订阅的函数。
 */
export function bindWallToSession(store: WallStoreHook): () => void {
  return useSessionStore.subscribe((state, prev) => {
    const signedOut = prev.token !== null && state.token === null;
    const switched = prev.member !== null && state.member !== null && prev.member.id !== state.member.id;
    const roleChanged = prev.member !== null && state.member !== null && prev.member.role !== state.member.role;
    if (signedOut || switched) store.getState().reset();
    else if (roleChanged) store.getState().resetView();
  });
}

/**
 * A chosen voice lasts while the comment bar stays open on the post: once the bar closes there (scrolled away,
 * tapped outside, Escape, back, the page left) or moves to another post, the post is back to its category's default,
 * so the next comment never goes out in a voice the member chose earlier and no longer sees. Returns the
 * unsubscribe function.
 * 选择的身份只在评论栏在这条帖子上保持打开时有效：评论栏在这里关闭（滚动、点击外面、Esc、返回、离开页面）或转到其他帖子后，这条帖子恢复为
 * 分类的默认身份，因此下一条评论绝不会以成员早先选择、现在已经看不到的身份发出。返回取消订阅的函数。
 */
export function bindWallSignedToCommentBar(store: WallStoreHook): () => void {
  return useCommentBarState.subscribe((state, prev) => {
    const left = prev.target?.postId;
    if (left !== undefined && state.target?.postId !== left) store.getState().setSigned(left, null);
  });
}

const defaultDeps: WallStoreDeps = {
  api: wallApi,
  me: () => wallPersonOf(useSessionStore.getState().member),
  badge: {
    refresh: (options) => useWallBadge.getState().refresh(options),
    setUnread: (unread) => useWallBadge.getState().setUnread(unread),
  },
  isOnline: () => typeof navigator === 'undefined' || navigator.onLine !== false,
  makeClientId: newWallClientId,
  now: () => Date.now(),
  holdUpdate: holdAppUpdate,
  toast: (text) => toast(text),
  announce,
  revokeUrl: (url) => {
    if (typeof URL !== 'undefined' && url.startsWith('blob:')) URL.revokeObjectURL(url);
  },
};

export const useWallStore = createWallStore(defaultDeps);
bindWallToSession(useWallStore);
bindWallSignedToCommentBar(useWallStore);

/** Empty lists by key, made once each, so a list that is not loaded yet still selects one stable object. */
/** 按 key 存放的空列表，每个只创建一次，尚未加载的列表也能选到同一个稳定的对象。 */
const EMPTY_LISTS = new Map<WallListKey, WallList>();

function emptyListFor(key: WallListKey): WallList {
  let list = EMPTY_LISTS.get(key);
  if (!list) {
    list = emptyWallList(key);
    EMPTY_LISTS.set(key, list);
  }
  return list;
}

export function useWallList(key: WallListKey): WallList {
  return useWallStore((state) => state.lists[key] ?? emptyListFor(key));
}

export function useWallPost(postId: string): WallPost | null {
  return useWallStore((state) => state.posts[postId] ?? null);
}

/** 心动 as the card shows it: the server's count with this device's last tap laid over it. */
/** 卡片上显示的心动：服务器的计数，叠加本设备最后一次点击。 */
export function useWallLike(postId: string): { liked: boolean; likeCount: number } {
  const post = useWallStore((state) => state.posts[postId]);
  const intent = useWallStore((state) => state.likes[postId]);
  const likedByMe = post?.likedByMe ?? false;
  const likeCount = post?.likeCount ?? 0;
  return useMemo(() => effectiveLike({ likedByMe, likeCount }, intent), [likedByMe, likeCount, intent]);
}

const NO_COMMENTS: readonly WallComment[] = [];

/** The rows of a detail page: the server's comments oldest first, then this device's pending ones. */
/** 详情页的各行：服务器的评论（最早的在前），然后是本设备尚未完成的评论。 */
export function useWallCommentViews(postId: string): WallCommentView[] {
  const comments = useWallStore((state) => state.details[postId]?.comments ?? NO_COMMENTS);
  const pending = useWallStore((state) => state.pendingComments[postId]);
  return useMemo(() => commentViews(comments, pending), [comments, pending]);
}
