import { useRef, useState } from 'react';
import { WALL_QUEUE_TABS, type WallMute, type WallMuteDays, type WallQueueItem, type WallQueueTab, type WallSettings } from '@utmmsc/shared';
import { ApiClientError, errorMessage } from '../../../shared/api/errors';
import { useTr } from '../../../shared/i18n/locale';
import { snackbar } from '../../../shared/ui/snackbar';
import { toast } from '../../../shared/ui/toast';
import { adminCache, useAdminQuery, type AdminQuery } from '../state/adminCache';
import { refreshAdminSummary, useAdminSummary } from '../state/summaryStore';
import { wallAdminApi } from './api';
import { wallCategoryTag } from './wallCard';
import type { WallMoveTarget } from './wallMove';
import {
  appendLogPage,
  appendQueuePage,
  countChanges,
  decideItem,
  dropItem,
  hideUndoable,
  itemKey,
  itemTarget,
  replaceItem,
  syncPost,
  type WallDecision,
  type WallLogPage,
  type WallQueuePage,
} from './wallQueue';

/**
 * The data of the 表白墙 section in the admin cache: one entry per queue tab (every page loaded so far), the active
 * mutes, 操作记录 and the settings. A 查看作者 answer is never put here: it lives only in the sheet that asked.
 * 表白墙板块在管理后台缓存中的数据：每个队列标签一项（保存目前已加载的所有分页）、生效中的禁言、「操作记录」和设置。
 * 「查看作者」的结果永远不放在这里：它只存在于发起查看的弹出层中。
 */

export function wallQueueKey(tab: WallQueueTab): string {
  return `wall:${tab}`;
}

export const WALL_MUTES_KEY = 'wall:mutes';
export const WALL_LOG_KEY = 'wall:log';
export const WALL_SETTINGS_KEY = 'wall:settings';

export function useWallQueue(tab: WallQueueTab): AdminQuery<WallQueuePage> {
  return useAdminQuery(wallQueueKey(tab), () => wallAdminApi.queue(tab));
}

/** Loads the page after `cursor` and adds it to the cached list. */
/** 加载 `cursor` 之后的一页，并接到缓存的列表后面。 */
export async function loadMoreWallQueue(tab: WallQueueTab, cursor: string): Promise<void> {
  const next = await wallAdminApi.queue(tab, cursor);
  adminCache.mutate<WallQueuePage>(wallQueueKey(tab), (page) => (page ? appendQueuePage(page, next) : page));
}

/** Changes every cached queue list that holds the item; lists not loaded yet are left alone. */
/** 修改所有含有这一条的已缓存队列列表；尚未加载的列表保持不变。 */
function changeEverywhere(change: (page: WallQueuePage, tab: WallQueueTab) => WallQueuePage): void {
  for (const tab of WALL_QUEUE_TABS) {
    const key = wallQueueKey(tab);
    if (adminCache.read<WallQueuePage>(key).data === undefined) continue;
    adminCache.mutate<WallQueuePage>(key, (page) => (page ? change(page, tab) : page));
  }
}

/**
 * Puts `after` in place of `before` in every cached list (or takes it out of the ones it left), and brings every
 * other item that shows the same post up to date, so a pin, an unpin, a hidden or a moved post shows on each of them.
 * 在每个已缓存的列表中用 `after` 替换 `before`（或将其移出不再属于的列表），并让显示同一帖子的其他条目随之更新，因此置顶、取消置顶、隐藏或
 * 移动帖子会显示在每一条上。
 */
function applyEverywhere(before: WallQueueItem, after: WallQueueItem): void {
  const key = itemKey(before);
  changeEverywhere((page, listTab) => replaceItem(page, listTab, key, after));
  if (after.post !== before.post) {
    changeEverywhere((page) => syncPost(page, after.post));
  }
}

/**
 * Everything else in the section now holds an older picture (the item moved between tabs, a log row was added), so
 * it loads again when next opened. The list on screen was changed in place and the settings did not move.
 * 板块中的其他内容现在已经过时（条目在标签之间移动、新增了一行记录），因此下次打开时重新加载。屏幕上的列表已就地修改，设置没有变化。
 */
function invalidateOthers(tab: WallQueueTab): void {
  adminCache.invalidate((key) => key.startsWith('wall:') && key !== wallQueueKey(tab) && key !== WALL_SETTINGS_KEY);
}

/** Gone since the queue loaded: the author deleted it. */
/** 队列加载之后内容已不存在：作者已删除。 */
function isGone(error: unknown): boolean {
  return error instanceof ApiClientError && (error.code === 'wall_post_not_found' || error.code === 'wall_comment_not_found');
}

/** Refused because the item changed under the moderator (someone else decided first); the list reloads. */
/** 因为条目在管理员处理时已被改变（其他人先处理了）而被拒绝；列表重新加载。 */
function isStale(error: unknown): boolean {
  return error instanceof ApiClientError && error.status === 409 && error.code !== 'wall_pin_limit';
}

/**
 * Every decision of a queue tab, with the decision on its way per item (every button on that item waits for it).
 * On success the item changes in every cached list (or leaves the ones it no longer belongs to), the waiting counts
 * drop at once, and the summary is asked again. A hide is undone from the snackbar by restoring the content, but only
 * when that restore puts it back exactly as it was (hideUndoable): restoring does not reopen settled reports, redo a
 * hide that reports made or pin a post again. Every other hide, and the decisions with no inverse route, only confirm
 * with a toast.
 * 某个队列标签中的所有决定，并按条目记录正在进行的决定（该条目上的所有按钮都等它完成）。成功后，这一条在每个已缓存的列表中都随之改变
 * （或离开它不再属于的列表），待处理计数立即减少，并重新查询摘要。隐藏可以在提示条中通过恢复来撤销，但只限于恢复能让它完全回到原来样子的
 * 情况（hideUndoable）：恢复不会重新打开已处理的投诉，不会还原因投诉造成的隐藏，也不会重新置顶帖子。其他隐藏以及没有相反接口的决定只用
 * toast 确认。
 */
export function useWallActions(tab: WallQueueTab) {
  const tr = useTr();
  const [busy, setBusy] = useState<Readonly<Record<string, WallDecision>>>({});
  // A second tap before the buttons re-render must not send a second request.
  // 按钮重新渲染之前的第二次点按不能再发出一个请求。
  const inFlight = useRef(new Set<string>());

  function settle(before: WallQueueItem, after: WallQueueItem): void {
    applyEverywhere(before, after);
    const moved = countChanges(before, after);
    const summary = useAdminSummary.getState();
    if (moved.pendingWallPosts !== 0) summary.adjust('pendingWallPosts', moved.pendingWallPosts);
    if (moved.openWallReports !== 0) summary.adjust('openWallReports', moved.openWallReports);
    invalidateOthers(tab);
    refreshAdminSummary();
  }

  async function run(
    item: WallQueueItem,
    decision: WallDecision,
    send: () => Promise<unknown>,
    reason: string | null = null,
    move: WallMoveTarget | null = null,
  ): Promise<WallQueueItem | null> {
    const key = itemKey(item);
    if (inFlight.current.has(key)) return null;
    inFlight.current.add(key);
    setBusy((current) => ({ ...current, [key]: decision }));
    try {
      await send();
      const after = decideItem(item, decision, reason, move);
      settle(item, after);
      return after;
    } catch (err) {
      if (isGone(err)) {
        changeEverywhere((page) => dropItem(page, key));
        refreshAdminSummary();
      } else if (isStale(err)) {
        adminCache.invalidate(wallQueueKey(tab));
        refreshAdminSummary();
      }
      toast(errorMessage(err));
      return null;
    } finally {
      inFlight.current.delete(key);
      setBusy((current) => {
        const next = { ...current };
        delete next[key];
        return next;
      });
    }
  }

  async function restoreContent(item: WallQueueItem): Promise<void> {
    const { targetType, targetId } = itemTarget(item);
    await (targetType === 'comment' ? wallAdminApi.restoreComment(targetId) : wallAdminApi.restorePost(targetId));
  }

  async function undoHide(hidden: WallQueueItem): Promise<void> {
    try {
      await restoreContent(hidden);
      applyEverywhere(hidden, decideItem(hidden, 'restore'));
      adminCache.invalidate((key) => key.startsWith('wall:') && key !== WALL_SETTINGS_KEY);
      refreshAdminSummary();
      toast(tr('已恢复', 'Restored'));
    } catch (err) {
      toast(errorMessage(err));
    }
  }

  async function approve(item: WallQueueItem): Promise<boolean> {
    const done = await run(item, 'approve', () => wallAdminApi.approve(item.post.id));
    if (done) toast(tr('已通过，帖子已上墙', 'Approved. It is on the wall now.'));
    return done !== null;
  }

  async function reject(item: WallQueueItem, reason: string | null): Promise<boolean> {
    const done = await run(item, 'reject', () => wallAdminApi.reject(item.post.id, { reason }), reason);
    if (done) toast(tr('已拒绝', 'Rejected'));
    return done !== null;
  }

  async function hide(item: WallQueueItem, reason: string | null): Promise<boolean> {
    const { targetType, targetId } = itemTarget(item);
    const done = await run(
      item,
      'hide',
      () => (targetType === 'comment' ? wallAdminApi.hideComment(targetId, { reason }) : wallAdminApi.hidePost(targetId, { reason })),
      reason,
    );
    if (done && hideUndoable(item)) snackbar({ text: tr('已隐藏', 'Hidden'), action: { label: tr('撤销', 'Undo'), onAction: () => void undoHide(done) } });
    else if (done) toast(item.status === 'hidden' ? tr('已确认隐藏', 'Kept hidden') : tr('已隐藏', 'Hidden'));
    return done !== null;
  }

  async function restore(item: WallQueueItem): Promise<boolean> {
    const done = await run(item, 'restore', () => restoreContent(item));
    if (done) toast(tr('已恢复', 'Restored'));
    return done !== null;
  }

  async function dismiss(item: WallQueueItem): Promise<boolean> {
    const { targetType, targetId } = itemTarget(item);
    const done = await run(item, 'dismiss', () => wallAdminApi.dismissReports({ targetType, targetId }));
    if (done) toast(item.autoHidden && item.status === 'hidden' ? tr('已驳回投诉，内容已恢复', 'Reports dismissed. The content is back.') : tr('已驳回投诉', 'Reports dismissed'));
    return done !== null;
  }

  async function setPinned(item: WallQueueItem, pinned: boolean): Promise<boolean> {
    const done = await run(item, pinned ? 'pin' : 'unpin', () => (pinned ? wallAdminApi.pin(item.post.id) : wallAdminApi.unpin(item.post.id)));
    if (done) toast(pinned ? tr('已置顶', 'Pinned') : tr('已取消置顶', 'Unpinned'));
    return done !== null;
  }

  async function mute(item: WallQueueItem, days: WallMuteDays, reason: string): Promise<boolean> {
    const { targetType, targetId } = itemTarget(item);
    const done = await run(item, 'mute', () => wallAdminApi.mute({ targetType, targetId, days, reason }));
    if (done) toast(tr('已禁言作者', 'The author is muted'));
    return done !== null;
  }

  /**
   * Files the post under another category and kind. The reason, if any, goes into 操作记录 with the move. Fields the
   * new category does not take are dropped on the server, and here at once (movedPost). The server may also work out
   * the post's holds again for the new category, which nothing here can know, so every queue list, the one on screen
   * included, loads again in the background instead of keeping holds that may be out of date.
   * 把帖子归到另一个分类和小类。填写的理由会随这次移动写入「操作记录」。新分类不接受的字段在服务器上被丢弃，这里也立即丢弃（movedPost）。
   * 服务器还可能按新分类重新判断帖子的审核原因，这里无从得知，因此所有队列列表（包括屏幕上的这一个）都在后台重新加载，而不是保留可能过时的审核原因。
   */
  async function move(item: WallQueueItem, target: WallMoveTarget, reason: string | null): Promise<boolean> {
    const done = await run(item, 'move', () => wallAdminApi.move(item.post.id, { category: target.category, kind: target.kind, reason }), reason, target);
    if (done) {
      adminCache.invalidate((key) => WALL_QUEUE_TABS.some((tab) => key === wallQueueKey(tab)));
      const [zh, en] = wallCategoryTag(target.category, target.kind);
      toast(tr(`已移到「${zh}」`, `Moved to ${en}`));
    }
    return done !== null;
  }

  return { busy, approve, reject, hide, restore, dismiss, setPinned, mute, move };
}

export function useWallMutes(): AdminQuery<WallMute[]> {
  return useAdminQuery(WALL_MUTES_KEY, () => wallAdminApi.mutes().then((res) => res.mutes));
}

/** Lifts one mute; the author stays muted if another active mute still covers them. */
/** 解除一条禁言；如果还有其他生效中的禁言，作者仍处于禁言状态。 */
export async function liftWallMute(id: string): Promise<void> {
  await wallAdminApi.liftMute(id);
  adminCache.mutate<WallMute[]>(WALL_MUTES_KEY, (list) => list?.filter((mute) => mute.id !== id));
  adminCache.invalidate(WALL_LOG_KEY);
}

export function useWallLog(): AdminQuery<WallLogPage> {
  return useAdminQuery(WALL_LOG_KEY, () => wallAdminApi.actions());
}

export async function loadMoreWallLog(cursor: string): Promise<void> {
  const next = await wallAdminApi.actions(cursor);
  adminCache.mutate<WallLogPage>(WALL_LOG_KEY, (page) => (page ? appendLogPage(page, next) : page));
}

export function useWallSettings(): AdminQuery<WallSettings> {
  return useAdminQuery(WALL_SETTINGS_KEY, () => wallAdminApi.settings());
}

/** Saves 发布前审核 and keeps the server's answer; the change is a new line of 操作记录. */
/** 保存「发布前审核」并采用服务器的结果；这次修改是「操作记录」中新的一行。 */
export async function saveWallSettings(next: WallSettings): Promise<WallSettings> {
  const saved = await wallAdminApi.setSettings(next);
  adminCache.mutate<WallSettings>(WALL_SETTINGS_KEY, () => saved);
  adminCache.invalidate(WALL_LOG_KEY);
  return saved;
}

/**
 * After a reveal: 操作记录 has a new reveal_author line, so it loads again. Only the log is touched; the member
 * revealed is never written to the cache.
 * 查看作者之后：「操作记录」多了一行 reveal_author，因此重新加载。只涉及操作记录；被查看的成员永远不会写入缓存。
 */
export function noteRevealLogged(): void {
  adminCache.invalidate(WALL_LOG_KEY);
}
