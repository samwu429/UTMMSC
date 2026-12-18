/** One comment or reply notice to write; both also push when the recipient allows wall pushes. */
/** 要写入的一条评论或回复消息；收件人允许表白墙推送时两者都会推送。 */
export interface PlannedWallNotice {
  recipientId: string;
  kind: 'comment' | 'reply';
}

export interface WallCommentEvent {
  /** Who wrote the new comment. */
  /** 新评论的作者。 */
  actorId: string;
  postAuthorId: string;
  /** The author of the comment answered, from the stored row; null for a plain comment. */
  /** 被回复评论的作者，取自已保存的记录；普通评论为 null。 */
  replyToAuthorId: string | null;
}

/**
 * Who hears about a new comment: the author of the comment answered gets reply, the post's author gets comment, and
 * nobody is told about their own comment or told twice. The recipients are member ids for the D1 batch and the push
 * fan-out only; no response ever carries them.
 * 新评论通知谁：被回复评论的作者收到 reply，帖子作者收到 comment；不会因为自己的评论收到通知，也不会收到两次。
 * 收件人是只供 D1 批次和推送使用的成员 id，任何响应都不会带上它们。
 */
export function planWallCommentNotices(event: WallCommentEvent): PlannedWallNotice[] {
  const notices: PlannedWallNotice[] = [];
  if (event.replyToAuthorId && event.replyToAuthorId !== event.actorId) {
    notices.push({ recipientId: event.replyToAuthorId, kind: 'reply' });
  }
  if (event.postAuthorId !== event.actorId && event.postAuthorId !== event.replyToAuthorId) {
    notices.push({ recipientId: event.postAuthorId, kind: 'comment' });
  }
  return notices;
}
