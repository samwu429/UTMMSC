import {
  WALL_QUEUE_TABS,
  WALL_REPORT_REASONS,
  canRevealWall,
  type AdminCounts,
  type Role,
  type WallAction,
  type WallActionsResponse,
  type WallPost,
  type WallQueueItem,
  type WallQueueResponse,
  type WallQueueTab,
  type WallReportReason,
  type WallReportSummary,
  type WallTargetType,
} from '@utmmsc/shared';
import { sectionPath } from '../sections';
import type { WallTab } from './wallAccess';

/**
 * The 表白墙 queue without the screens: addresses, item keys, pages, how one decision changes an item, which lists it
 * still belongs to, how far the waiting counts drop, which item opens next, and what can still be done. Nothing here
 * knows or carries who wrote anonymous content: the server never sends it, and the queue is keyed by the post or
 * comment itself. Pure, so it is tested without a browser.
 * 不含界面的表白墙队列：地址、条目的键、分页、一个决定如何改变条目、条目还属于哪些列表、待处理计数减少多少、接下来打开哪一条，以及还能做什么。
 * 这里没有、也不携带匿名内容的作者：服务器从不发送它，队列以帖子或评论本身为键。纯函数，无需浏览器即可测试。
 */

export type WallQueuePage = WallQueueResponse;
export type WallLogPage = WallActionsResponse;

export function isQueueTab(tab: WallTab): tab is WallQueueTab {
  return (WALL_QUEUE_TABS as readonly string[]).includes(tab);
}

export function isWallTarget(value: string | undefined): value is WallTargetType {
  return value === 'post' || value === 'comment';
}

/** A tab's own address; 待审核 is the plain section address. */
/** 某个标签自己的地址；「待审核」就是板块本身的地址。 */
export function wallListPath(tab: WallTab): string {
  const base = sectionPath('wall');
  return tab === 'pending' ? base : `${base}?tab=${tab}`;
}

/** An item's own address. ?tab= rides along, so the list beside or under it keeps its tab. */
/** 某一条的地址。附带 ?tab=，旁边或下方的列表因此保持所在的标签。 */
export function wallItemPath(tab: WallQueueTab, targetType: WallTargetType, id: string): string {
  const base = `${sectionPath('wall')}/${targetType}/${encodeURIComponent(id)}`;
  return tab === 'pending' ? base : `${base}?tab=${tab}`;
}

/** The post or comment an item is about. */
/** 某一条针对的帖子或评论。 */
export function itemTarget(item: Pick<WallQueueItem, 'targetType' | 'post' | 'comment'>): { targetType: WallTargetType; targetId: string } {
  const targetId = item.targetType === 'comment' && item.comment ? item.comment.id : item.post.id;
  return { targetType: item.targetType, targetId };
}

export function targetKey(targetType: WallTargetType, id: string): string {
  return `${targetType}:${id}`;
}

/** One key per post or comment, the same in every list, so one decision updates every copy. */
/** 每条帖子或评论一个键，在每个列表中都相同，因此一个决定会更新所有副本。 */
export function itemKey(item: Pick<WallQueueItem, 'targetType' | 'post' | 'comment'>): string {
  const { targetType, targetId } = itemTarget(item);
  return targetKey(targetType, targetId);
}

export function openReportCount(item: Pick<WallQueueItem, 'reports'>): number {
  return item.reports?.count ?? 0;
}

/**
 * Whether an item still belongs in a tab's list: 待审核 holds posts waiting for review, 投诉 anything with open
 * reports, 已隐藏 anything taken down. An auto-hidden item with open reports sits in both of the last two.
 * 某一条是否仍属于某个标签的列表：「待审核」是等待审核的帖子，「投诉」是有未处理投诉的内容，「已隐藏」是被撤下的内容。
 * 因投诉自动隐藏且仍有未处理投诉的内容同时出现在后两个列表中。
 */
export function belongsIn(tab: WallQueueTab, item: WallQueueItem): boolean {
  if (tab === 'pending') return item.targetType === 'post' && item.status === 'pending';
  if (tab === 'reports') return openReportCount(item) > 0;
  return item.status === 'hidden';
}

export type WallDecision = 'approve' | 'reject' | 'hide' | 'restore' | 'dismiss' | 'pin' | 'unpin' | 'mute';

function restored(item: WallQueueItem): WallQueueItem {
  const isPost = item.targetType === 'post';
  return {
    ...item,
    status: isPost ? 'published' : 'visible',
    autoHidden: false,
    hiddenReason: null,
    post: isPost ? { ...item.post, status: 'published' } : item.post,
  };
}

/**
 * The item as the server leaves it after a decision. Hiding settles every open report on it, takes a post off the
 * pins and stores the reason given, or none (a hide that reports made has no reason, and confirming it turns it into
 * an officer's hide with the reason sent); restoring does not reopen reports; dismissing the reports of an item that
 * reports hid also brings it back; pinning changes the post, which for a comment is the post it is on; a mute marks
 * the item, never anything else, since nobody may learn that two items share an author.
 * 做出决定之后服务器上这一条的样子。隐藏会处理其上所有未处理的投诉，取消帖子的置顶，并保存所填的理由，没有填写时就没有理由（因投诉自动隐藏
 * 的内容没有理由，确认隐藏后变为管理员的隐藏，理由按发送的内容保存）；恢复不会重新打开投诉；驳回因投诉而自动隐藏的内容的投诉也会恢复它；
 * 置顶改变的是帖子，对评论而言就是它所在的帖子；禁言只标记这一条，不涉及其他任何内容，因为任何人都不能得知两条内容出自同一作者。
 */
export function decideItem(item: WallQueueItem, decision: WallDecision, reason: string | null = null): WallQueueItem {
  const isPost = item.targetType === 'post';
  switch (decision) {
    case 'approve':
      return { ...item, status: 'published', holdReason: null, post: { ...item.post, status: 'published' } };
    case 'reject':
      return { ...item, status: 'rejected', holdReason: null, post: { ...item.post, status: 'rejected' } };
    case 'hide':
      return {
        ...item,
        status: 'hidden',
        autoHidden: false,
        hiddenReason: reason,
        reports: null,
        post: isPost ? { ...item.post, status: 'hidden', pinned: false } : item.post,
      };
    case 'restore':
      return restored(item);
    case 'dismiss': {
      const cleared: WallQueueItem = { ...item, reports: null };
      return item.autoHidden && item.status === 'hidden' ? restored(cleared) : cleared;
    }
    case 'pin':
    case 'unpin':
      return { ...item, post: { ...item.post, pinned: decision === 'pin' } };
    case 'mute':
      return { ...item, muted: true };
  }
}

/**
 * Puts the decided item in place of every copy of it in a tab's list, or takes it out when it no longer belongs
 * there. Returns the same page when the item is not in it.
 * 用做出决定后的条目替换某个标签列表中它的每个副本；不再属于该列表时将其移出。列表中没有这一条时返回原来的分页。
 */
export function replaceItem(page: WallQueuePage, tab: WallQueueTab, key: string, next: WallQueueItem): WallQueuePage {
  let touched = false;
  const keep = belongsIn(tab, next);
  const items = page.items.flatMap((item) => {
    if (itemKey(item) !== key) return [item];
    touched = true;
    return keep ? [next] : [];
  });
  return touched ? { ...page, items } : page;
}

/**
 * Brings every item that shows `post` up to date with its state and pin: the post's own item and the items of its
 * comments. A pin or a hide on one of them therefore shows on all, and a post that left this list can still be
 * unpinned from a comment of it that stayed. Returns the same page when nothing changed.
 * 让所有显示 `post` 的条目（帖子本身的条目及其评论的条目）都跟上它的状态和置顶。在其中一条上置顶或隐藏，所有条目都会随之显示；已离开当前
 * 列表的帖子，仍可以从留在列表中的、它下面的评论上取消置顶。没有变化时返回原来的分页。
 */
export function syncPost(page: WallQueuePage, post: Pick<WallPost, 'id' | 'status' | 'pinned'>): WallQueuePage {
  let touched = false;
  const items = page.items.map((item) => {
    if (item.post.id !== post.id || (item.post.status === post.status && item.post.pinned === post.pinned)) return item;
    touched = true;
    return { ...item, post: { ...item.post, status: post.status, pinned: post.pinned } };
  });
  return touched ? { ...page, items } : page;
}

/** Takes an item out of a list, for content that is gone. */
/** 把某一条移出列表，用于已不存在的内容。 */
export function dropItem(page: WallQueuePage, key: string): WallQueuePage {
  const items = page.items.filter((item) => itemKey(item) !== key);
  return items.length === page.items.length ? page : { ...page, items };
}

export interface WallCountChanges {
  pendingWallPosts: number;
  openWallReports: number;
}

/**
 * How far the waiting counts move when `before` becomes `after`: one post less to review, one item less with open
 * reports (the server counts items, not reports).
 * `before` 变为 `after` 时待处理计数的变化：少一条待审核的帖子，少一条有未处理投诉的内容（服务器按内容计数，而不是按投诉计数）。
 */
export function countChanges(before: WallQueueItem, after: WallQueueItem): WallCountChanges {
  const change = (tab: WallQueueTab) => (belongsIn(tab, after) ? 1 : 0) - (belongsIn(tab, before) ? 1 : 0);
  return { pendingWallPosts: change('pending'), openWallReports: change('reports') };
}

/**
 * The item to open once the one at `key` leaves the list: the next one, or the one before it when it was last, or
 * null when it was alone (or is not in the list any more).
 * `key` 对应的条目离开列表之后要打开的一条：下一条；若它是最后一条则取前一条；若它是唯一的一条（或已不在列表中）则为 null。
 */
export function nextItemAfter(items: readonly WallQueueItem[], key: string): WallQueueItem | null {
  const index = items.findIndex((item) => itemKey(item) === key);
  if (index === -1) return null;
  return items[index + 1] ?? items[index - 1] ?? null;
}

/** The next page added after the ones loaded, skipping items already shown. */
/** 把下一页接在已加载的内容之后，跳过已经显示的条目。 */
export function appendQueuePage(page: WallQueuePage, next: WallQueuePage): WallQueuePage {
  const seen = new Set(page.items.map(itemKey));
  return { items: [...page.items, ...next.items.filter((item) => !seen.has(itemKey(item)))], nextCursor: next.nextCursor };
}

export interface WallItemActions {
  approve: boolean;
  reject: boolean;
  hide: boolean;
  dismiss: boolean;
  restore: boolean;
  /** 禁言作者. */
  /** 「禁言作者」。 */
  mute: boolean;
  /** Pin or unpin the post: the item itself, or the post a comment is on. */
  /** 置顶或取消置顶帖子：条目本身，或评论所在的帖子。 */
  pin: boolean;
  unpin: boolean;
  /** 查看作者: only for anonymous content, since a signed comment already shows who wrote it. */
  /** 「查看作者」：只用于匿名内容，因为实名评论已经显示了作者。 */
  reveal: boolean;
  /** A comment signed by a member at or above the viewer's level: the server refuses every decision on it. */
  /** 由职位不低于查看者的成员实名发表的评论：服务器拒绝对它做任何处理。 */
  outranked: boolean;
}

/** A comment its author chose to sign: 查看作者 has nothing to reveal there, and the tier rule applies to it. */
/** 作者选择实名发表的评论：「查看作者」在这里没有可查看的，而且它适用职位规则。 */
export function isSignedComment(item: Pick<WallQueueItem, 'targetType' | 'comment'>): boolean {
  return item.targetType === 'comment' && item.comment?.voice.kind === 'signed';
}

/**
 * What can still be done with an item. The server's word comes first: canModerate on the comment (for a comment) or
 * on the post says whether the viewer may act on it at all, so a signed comment by a member at or above the viewer's
 * level offers nothing the server would refuse. Then its state: a post waiting for review is approved or rejected;
 * reported content is hidden (for content reports already hid, that confirms it) or its reports dismissed; hidden
 * content without open reports is restored; the author can be muted. A published post, the item's own or the one a
 * comment is on, is pinned or unpinned. 查看作者 is for holders of wall.reveal, on anonymous content they may act on
 * (the server refuses it on the viewer's own content).
 * 一条内容还能做什么。先看服务器的判断：评论（对评论条目）或帖子上的 canModerate 说明查看者能否处理它，因此由职位不低于查看者的成员实名发表的
 * 评论不会提供任何会被服务器拒绝的操作。然后看状态：等待审核的帖子可以通过或拒绝；被投诉的内容可以隐藏（对已因投诉自动隐藏的内容即确认隐藏）
 * 或驳回投诉；没有未处理投诉的隐藏内容可以恢复；可以禁言作者。已上墙的帖子（条目本身，或评论所在的帖子）可以置顶或取消置顶。「查看作者」
 * 只提供给持有 wall.reveal 的人，并且只用于其可以处理的匿名内容（服务器拒绝对查看者自己的内容使用）。
 */
export function wallItemActions(item: WallQueueItem, role: Role): WallItemActions {
  const isPost = item.targetType === 'post';
  const allowed = !isPost && item.comment ? item.comment.canModerate : item.post.canModerate;
  const pending = isPost && item.status === 'pending';
  const hidden = item.status === 'hidden';
  const live = item.status === 'published' || item.status === 'visible';
  const reported = openReportCount(item) > 0;
  const signed = isSignedComment(item);
  // A pin belongs to the post. It has no author tier, so a comment the viewer may not touch still lets them pin its post.
  // 置顶属于帖子。帖子不适用职位规则，因此即使查看者不能处理某条评论，仍可以置顶它所在的帖子。
  const postStatus = isPost ? item.status : item.post.status;
  return {
    approve: allowed && pending,
    reject: allowed && pending,
    hide: allowed && (live || (hidden && reported)),
    dismiss: allowed && reported,
    restore: allowed && hidden && !(reported && item.autoHidden),
    mute: allowed,
    pin: item.post.canModerate && postStatus === 'published' && !item.post.pinned,
    unpin: item.post.canModerate && item.post.pinned,
    reveal: canRevealWall(role) && allowed && !signed,
    outranked: signed && !allowed,
  };
}

/**
 * Whether 撤销 after a hide puts the item back exactly as it was. The only way back is the restore route, which just
 * puts the content live again: it does not reopen the reports the hide settled, does not bring back a hide that
 * reports made (so content they took down would go straight back on the wall), and does not pin the post again. Undo
 * is therefore offered only for live content with no open reports that is not pinned; every other hide just confirms.
 * 隐藏后的「撤销」能否让这一条完全回到原来的样子。唯一的回退方式是恢复接口，它只会让内容重新显示：不会重新打开隐藏时处理掉的投诉，不会还原
 * 因投诉造成的自动隐藏（被投诉撤下的内容会直接回到墙上），也不会重新置顶帖子。因此只有没有未处理投诉、也没有置顶的显示中内容才提供撤销；
 * 其他隐藏只做确认。
 */
export function hideUndoable(before: WallQueueItem): boolean {
  const live = before.status === 'published' || before.status === 'visible';
  const pinned = before.targetType === 'post' && before.post.pinned;
  return live && !before.autoHidden && openReportCount(before) === 0 && !pinned;
}

/**
 * The reason to show beside a hidden item: the one a moderator gave. A hide that reports made is not a person's
 * decision: the server sends it with autoHidden and no reason, and the screen says so in its own words, so a reason
 * is never shown beside it, even one that arrived anyway.
 * 显示在已隐藏内容旁边的理由：管理员填写的理由。因投诉造成的自动隐藏不是某个人的决定：服务器以 autoHidden 标明且不带理由，界面会用自己的话说明，
 * 因此它旁边从不显示理由，即使收到了也不显示。
 */
export function shownHiddenReason(item: Pick<WallQueueItem, 'status' | 'autoHidden' | 'hiddenReason'>): string | null {
  return item.status === 'hidden' && !item.autoHidden ? item.hiddenReason : null;
}

/** The text a row shows: the comment for a comment, otherwise the post. */
/** 一行显示的文字：评论条目显示评论，其他显示帖子。 */
export function itemText(item: Pick<WallQueueItem, 'targetType' | 'post' | 'comment'>): string {
  return item.targetType === 'comment' && item.comment ? item.comment.body : item.post.body;
}

/** Reasons with their counts, most reported first; ties keep the report sheet's order. */
/** 各原因及其次数，次数多的在前；次数相同时保持投诉弹出层中的顺序。 */
export function reasonEntries(summary: Pick<WallReportSummary, 'reasons'>): [WallReportReason, number][] {
  return WALL_REPORT_REASONS.map((reason): [WallReportReason, number] => [reason, summary.reasons[reason] ?? 0])
    .filter(([, count]) => count > 0)
    .sort((a, b) => b[1] - a[1]);
}

/** The red number beside a tab: what waits in 待审核 and 投诉, from the summary; none when nothing waits. */
/** 标签旁边的数字：「待审核」和「投诉」中等待处理的数量，取自摘要；没有待处理时不显示。 */
export function wallTabCount(tab: WallTab, counts: AdminCounts | null): number | null {
  const value = tab === 'pending' ? counts?.pendingWallPosts : tab === 'reports' ? counts?.openWallReports : undefined;
  return value !== undefined && value > 0 ? value : null;
}

/** The next page of 操作记录 added after the ones loaded, skipping rows already shown. */
/** 把「操作记录」的下一页接在已加载的内容之后，跳过已经显示的行。 */
export function appendLogPage(page: WallLogPage, next: WallLogPage): WallLogPage {
  const seen = new Set(page.actions.map((action) => action.id));
  return { actions: [...page.actions, ...next.actions.filter((action) => !seen.has(action.id))], nextCursor: next.nextCursor };
}

/** Reveals stand out in 操作记录, so nobody can miss one. */
/** 「查看作者」在操作记录中醒目显示，任何人都不会漏看。 */
export function isRevealAction(action: Pick<WallAction, 'action'>): boolean {
  return action.action === 'reveal_author';
}

/**
 * The reason a line of 操作记录 shows. An automatic hide has no person behind it and its label already says why it
 * happened; the server logs it without a reason, and any reason that arrived anyway is left out. Every other line
 * shows the officer's reason.
 * 「操作记录」中一行显示的理由。自动隐藏背后没有具体的人，其标签已经说明了原因；服务器记录它时不带理由，即使收到了理由也不显示。其他每一行
 * 显示管理人员填写的理由。
 */
export function shownActionReason(action: Pick<WallAction, 'action' | 'reason'>): string | null {
  return action.action === 'auto_hide' ? null : action.reason;
}
