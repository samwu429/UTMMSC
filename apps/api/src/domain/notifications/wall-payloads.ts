import type { PushPayload } from '@utmmsc/shared';

/**
 * 表白墙 push copy, in Chinese like the other server copy. An anonymous comment is always 有人; only a signed comment
 * names its writer, as the post itself does. A member who hides previews gets one generic line with no name and no text.
 * 表白墙推送文案，与其他服务端文案一样使用中文。匿名评论一律写作「有人」；只有实名评论才会写出评论者，与帖子中显示的一致。
 * 关闭了显示内容的成员只收到一句通用提示，不含姓名和内容。
 */
export const WALL_PUSH_COPY = {
  title: '表白墙',
  someone: '有人',
  commented: '评论了你的表白',
  replied: '回复了你',
  approved: '你的表白已通过审核，已经上墙',
  rejected: '你的表白未通过审核',
  hiddenPost: '你的表白有新动态',
  hiddenReply: '表白墙有新动态',
} as const;

const BODY_MAX = 160;

/** Cuts at max code units with an ellipsis, never inside a surrogate pair. */
/** 超过 max 个代码单元时截断并加省略号，不会从代理对中间截断。 */
function capped(text: string, max: number): string {
  if (text.length <= max) return text;
  let end = max - 1;
  const last = text.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end -= 1;
  return `${text.slice(0, end)}…`;
}

function withSlash(baseUrl: string): string {
  return baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
}

/** Every push about one post shares this tag, so a newer one replaces the older notice. Only the post id is in it. */
/** 同一帖子的所有推送共用这个 tag，较新的会替换较旧的通知。其中只有帖子 id。 */
export function wallTag(postId: string): string {
  return `wall:${postId}`;
}

/** The detail page of a confession; with a comment id the page scrolls to it. */
/** 表白详情页；带上评论 id 时页面会滚动到那条评论。 */
export function wallPostUrl(baseUrl: string, postId: string, commentId?: string | null): string {
  const url = `${withSlash(baseUrl)}discover/wall/${encodeURIComponent(postId)}`;
  return commentId ? `${url}?comment=${encodeURIComponent(commentId)}` : url;
}

export interface WallCommentPushInput {
  postId: string;
  commentId: string;
  /** comment: on the recipient's post. reply: answering the recipient's comment. */
  /** comment：评论了收件人的帖子。reply：回复了收件人的评论。 */
  kind: 'comment' | 'reply';
  /** The signer's name for a signed comment; null for an anonymous one, which is always 有人. */
  /** 实名评论为署名者的名字；匿名评论为 null，一律写作「有人」。 */
  signedName: string | null;
  text: string;
  /** The recipient's preview switch. */
  /** 收件人的「显示消息内容」开关。 */
  preview: boolean;
  baseUrl: string;
}

/**
 * 有人评论了你的表白：text, or 张三回复了你：text for a signed comment, under 表白墙. Opens the post at the comment.
 * 以「表白墙」为标题，正文为「有人评论了你的表白：内容」，实名评论为「张三回复了你：内容」。点开后打开帖子并定位到这条评论。
 */
export function wallCommentPushPayload(input: WallCommentPushInput): PushPayload {
  const base = { tag: wallTag(input.postId), url: wallPostUrl(input.baseUrl, input.postId, input.commentId), kind: 'wall' as const, postId: input.postId };
  if (!input.preview) {
    return { ...base, title: WALL_PUSH_COPY.title, body: input.kind === 'reply' ? WALL_PUSH_COPY.hiddenReply : WALL_PUSH_COPY.hiddenPost };
  }
  const actor = input.signedName?.trim() || WALL_PUSH_COPY.someone;
  const verb = input.kind === 'reply' ? WALL_PUSH_COPY.replied : WALL_PUSH_COPY.commented;
  const text = input.text.replace(/\s+/g, ' ').trim();
  return { ...base, title: WALL_PUSH_COPY.title, body: capped(text ? `${actor}${verb}：${text}` : `${actor}${verb}`, BODY_MAX) };
}

export interface WallDecisionPushInput {
  postId: string;
  decision: 'approved' | 'rejected';
  /** The moderator's reason for a rejection, shown when previews are on; never the moderator. */
  /** 拒绝时管理员填写的理由，开启显示内容时显示；从不包含管理员本人。 */
  reason: string | null;
  preview: boolean;
  baseUrl: string;
}

/** Tells the author a moderator decided on their pending confession, without saying which moderator. */
/** 告诉作者其待审核的表白已有结果，不透露是哪位管理员处理的。 */
export function wallDecisionPushPayload(input: WallDecisionPushInput): PushPayload {
  const base = { tag: wallTag(input.postId), url: wallPostUrl(input.baseUrl, input.postId), kind: 'wall' as const, postId: input.postId };
  if (!input.preview) return { ...base, title: WALL_PUSH_COPY.title, body: WALL_PUSH_COPY.hiddenPost };
  if (input.decision === 'approved') return { ...base, title: WALL_PUSH_COPY.title, body: WALL_PUSH_COPY.approved };
  const reason = input.reason?.replace(/\s+/g, ' ').trim();
  return { ...base, title: WALL_PUSH_COPY.title, body: capped(reason ? `${WALL_PUSH_COPY.rejected}：${reason}` : WALL_PUSH_COPY.rejected, BODY_MAX) };
}
