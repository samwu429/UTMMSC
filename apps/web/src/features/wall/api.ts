import type {
  WallCommentRemovedResponse,
  CreateWallCommentBody,
  CreateWallCommentResponse,
  CreateWallPostBody,
  CreateWallPostResponse,
  CreateWallReportBody,
  SetWallLikeBody,
  WallActionsResponse,
  WallBadgeResponse,
  WallCategory,
  WallFeedResponse,
  WallLikeResponse,
  WallMineResponse,
  WallModerationBody,
  WallMuteBody,
  WallMutesResponse,
  WallNoticesResponse,
  WallPostResponse,
  WallPostUpdatedResponse,
  WallQueueResponse,
  WallQueueTab,
  WallRevealBody,
  WallRevealResponse,
  WallSearchResponse,
  WallSettings,
  WallSort,
  WallTargetType,
  WallUploadResponse,
} from '@utmmsc/shared';
import { api } from '../../shared/api/client';
import { uploadWallMedia, type WallUploadOptions } from './upload';

const enc = encodeURIComponent;

/** `path` with the parameters that have a value; null, undefined and '' are left out. */
/** 带上有值参数的 `path`；null、undefined 和空字符串不加入。 */
function withQuery(path: string, params: Record<string, string | null | undefined>): string {
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(params)) if (value) query.set(name, value);
  const text = query.toString();
  return text ? `${path}?${text}` : path;
}

function postPath(postId: string, rest = ''): string {
  return `/wall/posts/${enc(postId)}${rest}`;
}

function moderationPath(kind: 'posts' | 'comments', id: string, action: string): string {
  return `/wall/moderation/${kind}/${enc(id)}/${action}`;
}

/**
 * Every /wall call, through the shared api() client, so errors arrive as ApiClientError with the server's Chinese
 * message (errorMessage() adds the English, see shared/api/errors/wall.ts). A cursor of null or undefined asks for
 * page 1. There is no PUT: 心动 sends the state wanted with POST, which CORS allows.
 * 所有 /wall 接口调用，经由共用的 api() 客户端，错误以 ApiClientError 的形式带着服务器的中文提示到达（errorMessage() 补上英文，
 * 见 shared/api/errors/wall.ts）。cursor 为 null 或 undefined 时请求第一页。这里没有 PUT：心动用 POST 发送想要的状态，CORS 允许。
 */
export const wallApi = {
  /**
   * 最新 (keyset, with pinned posts on page 1, filtered like the page) or 热门 (offset, a few pages at most, no pinned),
   * of one category or all (null). `open` (只看进行中) is only sent for a listing category; 热门 of a listing is a 400
   * wall_invalid_query, so callers ask through wallFeedQuery(), which never builds one.
   * 「最新」（键集分页，第一页带置顶帖子，置顶也按同样条件筛选）或「热门」（偏移分页，最多几页，没有置顶），某个分类或全部（null）。
   * `open`（只看进行中）只对信息类分类发送；信息类的「热门」会得到 400 wall_invalid_query，因此调用方通过 wallFeedQuery() 请求，
   * 它不会构造这样的查询。
   */
  feed: (
    sort: WallSort,
    cursor?: string | null,
    filter: { category?: WallCategory | null; open?: boolean } = {},
  ): Promise<WallFeedResponse> =>
    api<WallFeedResponse>(withQuery('/wall/posts', { sort, category: filter.category, open: filter.open ? '1' : null, cursor })),
  /**
   * Search of published posts by title, body, 致, course, place and where a found item was handed in, newest first, in one category or all. `q` is already trimmed
   * and between WALL_SEARCH_MIN and WALL_SEARCH_MAX code points; otherwise 400 wall_search_query.
   * 按标题、正文、「致」、课程、地点和失物交到哪里搜索已发布的帖子，最新的在前，可限定分类。`q` 已去掉首尾空白，长度在 WALL_SEARCH_MIN 到 WALL_SEARCH_MAX 个
   * 字之间；否则返回 400 wall_search_query。
   */
  search: (q: string, category?: WallCategory | null, cursor?: string | null): Promise<WallSearchResponse> =>
    api<WallSearchResponse>(withQuery('/wall/search', { q, category, cursor })),
  /**
   * 201 for a new post, the existing post again when the clientId was already used. 403 wall_muted, 429
   * wall_daily_limit or wall_listing_limit, 409 wall_duplicate, 400 for a field the shared rules refuse.
   * 新帖子返回 201；clientId 已用过时再次返回已有的帖子。禁言时 403 wall_muted；超过上限时 429 wall_daily_limit 或
   * wall_listing_limit；重复时 409 wall_duplicate；共享规则不接受的字段返回 400。
   */
  create: (body: CreateWallPostBody): Promise<CreateWallPostResponse> => api<CreateWallPostResponse>('/wall/posts', { method: 'POST', body }),
  /** 我的帖子: the viewer's own posts in every status, with status, holds and moderation. */
  /** 「我的帖子」：查看者自己的所有状态的帖子，带 status、holds 和 moderation。 */
  mine: (cursor?: string | null): Promise<WallMineResponse> => api<WallMineResponse>(withQuery('/wall/posts/mine', { cursor })),
  /** The author marks a listing done or open again; the post as it is now. 400 wall_not_resolvable. */
  /** 作者把信息类帖子标记为已完成或重新开放；返回帖子当前的样子。400 wall_not_resolvable。 */
  resolve: (postId: string, resolved: boolean): Promise<WallPostUpdatedResponse> =>
    api<WallPostUpdatedResponse>(postPath(postId, '/resolve'), { method: 'POST', body: { resolved } }),
  /** 擦亮: back to the top of 最新 and a fresh expiry. 400 wall_not_bumpable, 429 wall_bump_early. */
  /** 「擦亮」：回到「最新」顶部并重新计算过期时间。400 wall_not_bumpable，429 wall_bump_early。 */
  bump: (postId: string): Promise<WallPostUpdatedResponse> => api<WallPostUpdatedResponse>(postPath(postId, '/bump'), { method: 'POST' }),
  /** One JPEG (photo or preview) to POST /wall/media, with progress; see uploadWallMedia. */
  /** 把一张 JPEG（照片或预览图）上传到 POST /wall/media，带进度；见 uploadWallMedia。 */
  upload: (file: Blob, options?: WallUploadOptions): Promise<WallUploadResponse> => uploadWallMedia(file, options),
  /** The post with its comments, oldest first; the same 404 wall_post_not_found for anything the viewer may not see. */
  /** 帖子及其评论（最早的在前）；查看者不能看的任何情况都返回同样的 404 wall_post_not_found。 */
  post: (postId: string): Promise<WallPostResponse> => api<WallPostResponse>(postPath(postId)),
  /** The author's own delete. */
  /** 作者本人删除。 */
  remove: (postId: string): Promise<{ ok: true }> => api<{ ok: true }>(postPath(postId), { method: 'DELETE' }),
  /** The state wanted, so the latest tap wins; idempotent. 409 wall_not_published, 403 wall_muted. */
  /** 想要的状态，以最后一次点击为准；幂等。409 wall_not_published，403 wall_muted。 */
  like: (postId: string, body: SetWallLikeBody): Promise<WallLikeResponse> => api<WallLikeResponse>(postPath(postId, '/like'), { method: 'POST', body }),
  /** 201 for a new comment, the same comment again for a used clientId. 400 wall_comment_contact, wall_reply_invalid. */
  /** 新评论返回 201；clientId 已用过时再次返回同一条评论。400 wall_comment_contact、wall_reply_invalid。 */
  comment: (postId: string, body: CreateWallCommentBody): Promise<CreateWallCommentResponse> =>
    api<CreateWallCommentResponse>(postPath(postId, '/comments'), { method: 'POST', body }),
  /** The comment's author or the post's author. */
  /** 评论作者或帖子作者。 */
  removeComment: (commentId: string): Promise<WallCommentRemovedResponse> => api<WallCommentRemovedResponse>(`/wall/comments/${enc(commentId)}`, { method: 'DELETE' }),
  /** A repeat of an open report also answers ok. 400 wall_report_own, 429 wall_report_limit. */
  /** 重复提交未处理的投诉也返回 ok。400 wall_report_own，429 wall_report_limit。 */
  report: (body: CreateWallReportBody): Promise<{ ok: true }> => api<{ ok: true }>('/wall/reports', { method: 'POST', body }),
  notices: (cursor?: string | null): Promise<WallNoticesResponse> => api<WallNoticesResponse>(withQuery('/wall/notices', { cursor })),
  /** Marks every notice read. */
  /** 把所有消息标为已读。 */
  markNoticesRead: (): Promise<{ ok: true }> => api<{ ok: true }>('/wall/notices/read', { method: 'POST' }),
  badge: (): Promise<WallBadgeResponse> => api<WallBadgeResponse>('/wall/badge'),

  /* Moderation (wall.moderate unless noted); responses never name the author of anonymous content. */
  /* 管理（除注明外需要 wall.moderate）；回复从不包含匿名内容的作者。 */

  queue: (tab: WallQueueTab, cursor?: string | null): Promise<WallQueueResponse> => api<WallQueueResponse>(withQuery('/wall/moderation/queue', { tab, cursor })),
  approvePost: (postId: string): Promise<{ ok: true }> => api<{ ok: true }>(moderationPath('posts', postId, 'approve'), { method: 'POST' }),
  rejectPost: (postId: string, body: WallModerationBody): Promise<{ ok: true }> => api<{ ok: true }>(moderationPath('posts', postId, 'reject'), { method: 'POST', body }),
  hidePost: (postId: string, body: WallModerationBody): Promise<{ ok: true }> => api<{ ok: true }>(moderationPath('posts', postId, 'hide'), { method: 'POST', body }),
  restorePost: (postId: string): Promise<{ ok: true }> => api<{ ok: true }>(moderationPath('posts', postId, 'restore'), { method: 'POST' }),
  /** 409 wall_pin_limit past WALL_PIN_MAX. */
  /** 超过 WALL_PIN_MAX 时返回 409 wall_pin_limit。 */
  pinPost: (postId: string): Promise<{ ok: true }> => api<{ ok: true }>(moderationPath('posts', postId, 'pin'), { method: 'POST' }),
  unpinPost: (postId: string): Promise<{ ok: true }> => api<{ ok: true }>(moderationPath('posts', postId, 'unpin'), { method: 'POST' }),
  hideComment: (commentId: string, body: WallModerationBody): Promise<{ ok: true }> =>
    api<{ ok: true }>(moderationPath('comments', commentId, 'hide'), { method: 'POST', body }),
  restoreComment: (commentId: string, body: WallModerationBody = {}): Promise<{ ok: true }> =>
    api<{ ok: true }>(moderationPath('comments', commentId, 'restore'), { method: 'POST', body }),
  dismissReports: (body: { targetType: WallTargetType; targetId: string }): Promise<{ ok: true }> =>
    api<{ ok: true }>('/wall/moderation/reports/dismiss', { method: 'POST', body }),
  mutes: (): Promise<WallMutesResponse> => api<WallMutesResponse>('/wall/moderation/mutes'),
  /** Placed on whoever wrote the item; never fails because that author is already muted. */
  /** 施加在内容的作者身上；不会因为作者已被禁言而失败。 */
  mute: (body: WallMuteBody): Promise<{ ok: true }> => api<{ ok: true }>('/wall/moderation/mutes', { method: 'POST', body }),
  liftMute: (muteId: string): Promise<{ ok: true }> => api<{ ok: true }>(`/wall/moderation/mutes/${enc(muteId)}/lift`, { method: 'POST' }),
  /** wall.reveal only: logged before it answers. 400 wall_reveal_reason, 429 wall_reveal_limit; wall_reveal_signed for a signed post or comment. */
  /** 仅限 wall.reveal：先记录再返回。400 wall_reveal_reason，429 wall_reveal_limit；实名帖子或实名评论返回 wall_reveal_signed。 */
  reveal: (body: WallRevealBody): Promise<WallRevealResponse> => api<WallRevealResponse>('/wall/moderation/reveal', { method: 'POST', body }),
  /** wall.audit or wall.moderate. */
  /** 需要 wall.audit 或 wall.moderate。 */
  actions: (cursor?: string | null): Promise<WallActionsResponse> => api<WallActionsResponse>(withQuery('/wall/moderation/actions', { cursor })),
  /** wall.moderate or wall.manage. */
  /** 需要 wall.moderate 或 wall.manage。 */
  settings: (): Promise<WallSettings> => api<WallSettings>('/wall/moderation/settings'),
  /** wall.manage only; logged as set_review_mode. */
  /** 仅限 wall.manage；记录为 set_review_mode。 */
  updateSettings: (body: WallSettings): Promise<WallSettings> => api<WallSettings>('/wall/moderation/settings', { method: 'POST', body }),
};

export type WallApi = typeof wallApi;
