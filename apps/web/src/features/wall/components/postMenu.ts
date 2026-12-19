import { wallResolvedLabel, type WallPost } from '@utmmsc/shared';
import type { ActionSheetOption } from '../../../shared/ui/ActionSheet';
import { bumpDaysLeft, bumpLaterLabel } from '../cardText';
import type { WallTarget } from './WallSheets';

type Translate = (zh: string, en: string) => string;

/** What the ··· menu of a post can open or do; the page owns the sheets and the store calls. */
/** 帖子「···」菜单可以打开或执行的操作；面板和 store 调用由页面负责。 */
export interface WallPostMenuHandlers {
  resolve(post: WallPost, resolved: boolean): void;
  bump(post: WallPost): void;
  report(target: WallTarget): void;
  remove(post: WallPost): void;
  pin(post: WallPost, pinned: boolean): void;
  hide(target: WallTarget): void;
  mute(target: WallTarget): void;
}

export interface WallPostMenu {
  options: ActionSheetOption[];
  /**
   * {n} 天后可以擦亮 when the author's 擦亮 is not available yet. ActionSheet has no disabled rows, so the countdown
   * is the sheet's grey title instead.
   * 作者暂时不能擦亮时为「{n} 天后可以擦亮」。ActionSheet 没有禁用的行，所以倒计时显示为菜单的灰色标题。
   */
  title?: string;
}

export function wallPostTarget(post: WallPost): WallTarget {
  return { targetType: 'post', targetId: post.id, postId: post.id };
}

/**
 * The ··· menu of a post, in this order: the author's 标记为已出 / 重新开放 and 擦亮, 投诉, 删除, then a moderator's
 * 置顶, 隐藏 and 禁言作者. Each entry shows only when the server says the viewer may (canResolve, canBump, canReport,
 * canDelete, canModerate). Empty when there is nothing to offer, and the card then has no ··· button.
 * 帖子的「···」菜单，顺序为：作者的「标记为已出 / 重新开放」和「擦亮」、「投诉」、「删除」，然后是管理员的「置顶」「隐藏」和「禁言作者」。
 * 每一项只在服务器允许查看者操作时显示（canResolve、canBump、canReport、canDelete、canModerate）。没有可用操作时为空，卡片也就不显示「···」。
 */
export function wallPostMenu(post: WallPost, tr: Translate, now: number, handlers: WallPostMenuHandlers): WallPostMenu {
  const options: ActionSheetOption[] = [];
  let title: string | undefined;
  if (post.isMine && post.canResolve) {
    const label = wallResolvedLabel(post.category, post.kind);
    if (post.state === 'resolved') options.push({ label: tr('重新开放', 'Reopen'), onSelect: () => handlers.resolve(post, false) });
    else if (label) options.push({ label: tr(label.mark.zh, label.mark.en), onSelect: () => handlers.resolve(post, true) });
  }
  if (post.isMine && post.canBump) {
    options.push({ label: tr('擦亮', 'Bump'), onSelect: () => handlers.bump(post) });
  } else if (post.isMine) {
    const days = bumpDaysLeft(post.bumpAvailableAt, now);
    if (days !== null) {
      const later = bumpLaterLabel(days);
      title = tr(later.zh, later.en);
    }
  }
  if (post.canReport) options.push({ label: tr('投诉', 'Report'), onSelect: () => handlers.report(wallPostTarget(post)) });
  if (post.canDelete) options.push({ label: tr('删除', 'Delete'), danger: true, onSelect: () => handlers.remove(post) });
  if (post.canModerate) {
    // 置顶 / 取消置顶 for any post on the wall, not only one that reached the report queue.
    // 墙上的任何帖子都可以「置顶 / 取消置顶」，而不只是进入投诉队列的帖子。
    if (post.status === undefined || post.status === 'published') {
      options.push({ label: post.pinned ? tr('取消置顶', 'Unpin') : tr('置顶', 'Pin'), onSelect: () => handlers.pin(post, !post.pinned) });
    }
    options.push({ label: tr('隐藏（管理员）', 'Hide (moderator)'), danger: true, onSelect: () => handlers.hide(wallPostTarget(post)) });
    options.push({ label: tr('禁言作者', 'Mute the author'), danger: true, onSelect: () => handlers.mute(wallPostTarget(post)) });
  }
  return { options, title };
}
