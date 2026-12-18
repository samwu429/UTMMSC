import type { WallComment } from '@utmmsc/shared';

/** One entry of the ··· menu on a stored comment. */
/** 已保存评论「···」菜单中的一项。 */
export type WallCommentAction = 'reply' | 'report' | 'delete' | 'restore' | 'hide' | 'mute';

/**
 * What ··· on a stored comment offers, in menu order: 回复 while the viewer may comment here, 投诉 and 删除 as the
 * server allows, and for a moderator 隐藏 (恢复 once hidden) and 禁言作者. A hidden comment (only its author and
 * moderators get one) offers no 回复 or 投诉, as the server refuses both. Empty means the row draws no ··· at all,
 * so a member never opens a menu with nothing in it.
 * 已保存评论的「···」提供的操作，按菜单顺序：查看者可以在这里评论时有「回复」，服务器允许时有「投诉」和「删除」，管理员另有「隐藏」
 * （已隐藏时为「恢复」）和「禁言作者」。被隐藏的评论（只有作者和管理员会收到）不提供「回复」或「投诉」，因为服务器会拒绝两者。
 * 为空时这一行完全不显示「···」，成员因此不会打开一个空菜单。
 */
export function wallCommentActions(comment: Pick<WallComment, 'hidden' | 'canReport' | 'canDelete' | 'canModerate'>, canReply: boolean): WallCommentAction[] {
  const hidden = !!comment.hidden;
  const actions: WallCommentAction[] = [];
  if (canReply && !hidden) actions.push('reply');
  if (comment.canReport && !hidden) actions.push('report');
  if (comment.canDelete) actions.push('delete');
  if (comment.canModerate) {
    actions.push(hidden ? 'restore' : 'hide');
    actions.push('mute');
  }
  return actions;
}
