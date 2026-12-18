import type {
  WallDismissReportsBody,
  WallActionsResponse,
  WallModerationBody,
  WallMuteBody,
  WallMutesResponse,
  WallQueueResponse,
  WallQueueTab,
  WallRevealBody,
  WallRevealResponse,
  WallSettings,
} from '@utmmsc/shared';
import { api } from '../../../shared/api/client';

/**
 * The moderation routes of 表白墙 (/wall/moderation/*). The server checks the viewed role on every one: wall.moderate
 * for the queue and its actions, wall.reveal for 查看作者, wall.audit or wall.moderate for 操作记录, wall.manage to
 * change the settings. Every write is idempotent and state-guarded there, so a double tap answers ok without a second
 * log row. Errors come back as { error: { code, message } } with a Chinese message (see shared/api/errors).
 * 表白墙的管理接口（/wall/moderation/*）。服务器对每一个都按当前视角的身份检查：队列及其操作需要 wall.moderate，「查看作者」需要
 * wall.reveal，「操作记录」需要 wall.audit 或 wall.moderate，修改设置需要 wall.manage。每个写操作在服务器上都是幂等的并受状态约束，
 * 因此连点两次也只会回答 ok，不会多出一行记录。错误以 { error: { code, message } } 返回，消息为中文（见 shared/api/errors）。
 */

const enc = encodeURIComponent;
const BASE = '/wall/moderation';

/** `path` with the parameters that have a value; null, undefined and '' are left out. */
/** 带上有值参数的 `path`；null、undefined 和空字符串不加入。 */
function withQuery(path: string, params: Record<string, string | null | undefined>): string {
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(params)) if (value) query.set(name, value);
  const text = query.toString();
  return text ? `${path}?${text}` : path;
}

function postPath(postId: string, action: string): string {
  return `${BASE}/posts/${enc(postId)}/${action}`;
}

function commentPath(commentId: string, action: string): string {
  return `${BASE}/comments/${enc(commentId)}/${action}`;
}

type Ok = { ok: true };

export const wallAdminApi = {
  /**
   * One page of a queue tab, WALL_ADMIN_PAGE items. pending: oldest first; reports: most recent report first;
   * hidden: newest first. Content the viewer wrote is left out of every tab and of the counts.
   * 某个队列标签的一页，WALL_ADMIN_PAGE 条。pending：最早的在前；reports：最近被投诉的在前；hidden：最新的在前。
   * 查看者自己写的内容不出现在任何标签和计数中。
   */
  queue: (tab: WallQueueTab, cursor?: string | null) => api<WallQueueResponse>(withQuery(`${BASE}/queue`, { tab, cursor })),
  /** pending to published; the author is told. A post another moderator decided first is left alone. */
  /** 待审核变为已上墙；作者会收到通知。已被其他管理员先处理的帖子保持不变。 */
  approve: (postId: string) => api<Ok>(postPath(postId, 'approve'), { method: 'POST' }),
  /** pending to rejected; the author reads the reason. */
  /** 待审核变为未通过；作者会看到理由。 */
  reject: (postId: string, body: WallModerationBody) => api<Ok>(postPath(postId, 'reject'), { method: 'POST', body }),
  /** published to hidden; settles its open reports and takes it off the pins. */
  /** 已上墙变为已隐藏；处理其上未处理的投诉，并取消置顶。 */
  hidePost: (postId: string, body: WallModerationBody) => api<Ok>(postPath(postId, 'hide'), { method: 'POST', body }),
  /** hidden to published; reports are not reopened. */
  /** 已隐藏变为已上墙；不会重新打开投诉。 */
  restorePost: (postId: string) => api<Ok>(postPath(postId, 'restore'), { method: 'POST' }),
  /** 409 wall_pin_limit beyond WALL_PIN_MAX pinned posts. */
  /** 置顶超过 WALL_PIN_MAX 条时返回 409 wall_pin_limit。 */
  pin: (postId: string) => api<Ok>(postPath(postId, 'pin'), { method: 'POST' }),
  unpin: (postId: string) => api<Ok>(postPath(postId, 'unpin'), { method: 'POST' }),
  /** A signed comment follows the tier rule (403 wall_moderation_outranked); anonymous ones never do. */
  /** 实名评论遵循职位规则（403 wall_moderation_outranked）；匿名评论从不适用。 */
  hideComment: (commentId: string, body: WallModerationBody) => api<Ok>(commentPath(commentId, 'hide'), { method: 'POST', body }),
  restoreComment: (commentId: string) => api<Ok>(commentPath(commentId, 'restore'), { method: 'POST', body: {} }),
  /** Dismisses every open report on the content; content the reports hid comes back. */
  /** 驳回该内容上的所有未处理投诉；因投诉自动隐藏的内容随之恢复。 */
  dismissReports: (body: WallDismissReportsBody) => api<Ok>(`${BASE}/reports/dismiss`, { method: 'POST', body }),
  /** Active mutes, without who is muted. */
  /** 生效中的禁言，不包括被禁言的是谁。 */
  mutes: () => api<WallMutesResponse>(`${BASE}/mutes`),
  /** Mutes whoever wrote the item; never fails because they are muted already. */
  /** 禁言这条内容的作者；不会因为对方已被禁言而失败。 */
  mute: (body: WallMuteBody) => api<Ok>(`${BASE}/mutes`, { method: 'POST', body }),
  liftMute: (muteId: string) => api<Ok>(`${BASE}/mutes/${enc(muteId)}/lift`, { method: 'POST' }),
  /**
   * The one route that names the author of anonymous content: wall.reveal only, a reason of WALL_REVEAL_REASON_MIN
   * code points or more, at most WALL_DAILY_REVEALS a day, logged as reveal_author before the member is returned.
   * A signed comment is refused with wall_reveal_signed, since its author is already shown. The answer is shown in
   * the sheet that asked for it and kept nowhere else.
   * 唯一会说出匿名内容作者的接口：只限 wall.reveal，理由至少 WALL_REVEAL_REASON_MIN 个字，每天最多 WALL_DAILY_REVEALS 次，
   * 在返回成员之前先记录为 reveal_author。实名评论的作者已经显示，因此以 wall_reveal_signed 拒绝。结果只显示在发起查看的弹出层中，
   * 不保存在任何其他地方。
   */
  reveal: (body: WallRevealBody) => api<WallRevealResponse>(`${BASE}/reveal`, { method: 'POST', body }),
  /** 操作记录, newest first. */
  /** 「操作记录」，最新的在前。 */
  actions: (cursor?: string | null) => api<WallActionsResponse>(withQuery(`${BASE}/actions`, { cursor })),
  settings: () => api<WallSettings>(`${BASE}/settings`),
  /** wall.manage only; logged as set_review_mode. */
  /** 只限 wall.manage；记录为 set_review_mode。 */
  setSettings: (body: WallSettings) => api<WallSettings>(`${BASE}/settings`, { method: 'POST', body }),
};

export type WallAdminApi = typeof wallAdminApi;
