import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { WALL_PIN_MAX, type WallMuteDays, type WallQueueItem, type WallQueueTab, type WallTargetType } from '@utmmsc/shared';
import { useTr } from '../../../shared/i18n/locale';
import { useSessionStore } from '../../../shared/session/store';
import { Button } from '../../../shared/ui/Button';
import { AdminScreen, useAdminBack } from '../layout/AdminScreen';
import { useInsetGroups, useIsWide } from '../layout/media';
import { useHeldValue } from '../state/useHeldValue';
import { AdminCell, AdminGroup } from '../ui/AdminCell';
import { EmptyBlock, LoadFailed } from '../ui/Feedback';
import { ListSkeleton } from '../ui/ListSkeleton';
import { StickyActionBar } from '../ui/StickyActionBar';
import { wallCardCategory, wallCategoryTag } from './wallCard';
import { useWallActions, useWallQueue } from './wallData';
import { WALL_TAB_LABELS } from './wallLabels';
import { WallMoveSheet } from './WallMoveSheet';
import { AccessNote, WallItemCard } from './wallParts';
import { WallMuteSheet, WallReasonSheet, WallRevealSheet } from './WallSheets';
import {
  belongsIn,
  decideItem,
  isSignedItem,
  itemKey,
  itemTarget,
  nextItemAfter,
  queueMediaToken,
  targetKey,
  wallItemActions,
  wallItemPath,
  wallListPath,
  type WallDecision,
} from './wallQueue';

type Sheet = 'reject' | 'hide' | 'mute' | 'reveal' | 'move' | null;

/**
 * Runs `next` once the sheet that was just closed has taken its own history entry off. Navigating in the same task
 * would only remove that entry (going back) or leave it behind the new screen (replacing), so this waits for its
 * popstate; a sheet whose entry was never pushed pops nothing, which the timer covers.
 * 等刚关闭的弹出层撤掉它自己的历史记录之后再执行 `next`。在同一任务中跳转只会撤掉那条记录（返回），或把它留在新界面之后（替换），
 * 因此这里等待它的 popstate；从未压入记录的弹出层不会触发返回，由定时器兜底。
 */
function afterSheetCloses(next: () => void): void {
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    window.removeEventListener('popstate', onPop);
    clearTimeout(timer);
    next();
  };
  // The overlay history handles the same popstate first, so the next step waits one task.
  // 浮层历史记录先处理同一个 popstate，因此下一步等待一个任务。
  const onPop = () => {
    setTimeout(finish, 0);
  };
  window.addEventListener('popstate', onPop);
  const timer = setTimeout(finish, 600);
}

/**
 * One item of a queue at /admin/wall/:type/:id: the detail pane of the wide split view, or its own screen from a
 * link. The main decisions sit in the bottom bar; pin (of the post, or of the post a comment is on), 移到其他分类 (a
 * post), mute and (for wall.reveal, on anonymous content only: a signed post or comment already shows its author)
 * 查看作者 are below the card. Only what the server will accept is offered (wallItemActions, from the item's access):
 * the viewer's own content offers nothing and says another moderator will handle it, and content signed by a member
 * at or above the viewer's level offers only approve, restore and dismiss reports, with a note saying so. Images use
 * the media token of the queue. Once a decision takes the item out of its list, the split view moves on to the next
 * one and a single screen goes back to the list; a move keeps it where it is.
 * 位于 /admin/wall/:type/:id 的队列条目：宽屏分栏视图的详情栏，或从链接打开的独立界面。主要决定在底部操作栏中；置顶（帖子本身，或评论所在的
 * 帖子）、「移到其他分类」（帖子）、禁言以及（持有 wall.reveal 时、只针对匿名内容：实名帖子和实名评论已经显示了作者）「查看作者」在卡片下方。
 * 只提供服务器会接受的操作（wallItemActions，依据条目的 access）：查看者自己的内容不提供任何操作，并说明交给其他管理员处理；由职位不低于查看者的
 * 成员实名发表的内容只提供通过、恢复和驳回投诉，并附一段说明。图片使用队列的媒体令牌。某个决定使这一条离开所在列表后，分栏视图转到下一条，
 * 独立界面则返回列表；移动分类后仍停留在这一条。
 */
export function WallItemDetail({ tab, targetType, id }: { tab: WallQueueTab; targetType: WallTargetType; id: string }) {
  const tr = useTr();
  const navigate = useNavigate();
  const goBack = useAdminBack();
  const wide = useIsWide();
  const insetGroups = useInsetGroups();
  const role = useSessionStore((s) => s.member?.role ?? 'student');
  const query = useWallQueue(tab);
  const actions = useWallActions(tab);
  const [leaving, setLeaving] = useState(false);
  const [sheet, setSheet] = useState<Sheet>(null);
  const key = targetKey(targetType, id);
  const live = query.data?.items.find((item) => itemKey(item) === key);
  const busy = actions.busy[key] ?? null;
  const item = useHeldValue(live, leaving || busy !== null);
  const list = wallListPath(tab);
  const listLabel = tr(...WALL_TAB_LABELS[tab]);

  function moveOn(next: WallQueueItem | null, fromSheet: boolean) {
    const go = () => {
      if (wide && next) {
        const target = itemTarget(next);
        navigate(wallItemPath(tab, target.targetType, target.targetId), { replace: true });
      } else goBack(list);
    };
    if (fromSheet) afterSheetCloses(go);
    else go();
  }

  /**
   * Sends a decision. When it takes the item out of this list, the item stays on screen while it is on its way and
   * the screen moves on afterwards; a sheet closes first and the move waits for it.
   * 发出一个决定。若它会使这一条离开当前列表，发出期间这一条仍显示在屏幕上，之后界面再离开；若来自弹出层，先关闭弹出层，界面等它关闭后再离开。
   */
  async function decide(current: WallQueueItem, decision: WallDecision, send: () => Promise<boolean>, fromSheet = false): Promise<boolean> {
    const leaves = !belongsIn(tab, decideItem(current, decision));
    const next = leaves && query.data ? nextItemAfter(query.data.items, key) : null;
    if (leaves) setLeaving(true);
    const ok = await send();
    if (!ok) {
      setLeaving(false);
      return false;
    }
    if (fromSheet) setSheet(null);
    if (leaves) moveOn(next, fromSheet);
    return true;
  }

  let body;
  let footer = null;
  if (item) {
    const can = wallItemActions(item, role);
    const reportsHid = item.status === 'hidden' && item.autoHidden;
    const disabled = busy !== null;
    const isPost = item.targetType === 'post';
    const postOnWall = item.post.status === 'published';
    const buttons = [];
    if (can.reject) {
      buttons.push(
        <Button key="reject" variant="secondary" onClick={() => setSheet('reject')} disabled={disabled}>
          {tr('拒绝', 'Reject')}
        </Button>,
      );
    }
    if (can.approve) {
      buttons.push(
        <Button key="approve" loading={busy === 'approve'} disabled={disabled} onClick={() => void decide(item, 'approve', () => actions.approve(item))}>
          {tr('通过', 'Approve')}
        </Button>,
      );
    }
    if (can.dismiss) {
      buttons.push(
        <Button key="dismiss" variant="secondary" loading={busy === 'dismiss'} disabled={disabled} onClick={() => void decide(item, 'dismiss', () => actions.dismiss(item))}>
          {reportsHid ? tr('驳回投诉并恢复', 'Dismiss and restore') : tr('驳回投诉', 'Dismiss reports')}
        </Button>,
      );
    }
    if (can.hide) {
      buttons.push(
        <Button key="hide" variant="danger" onClick={() => setSheet('hide')} disabled={disabled}>
          {reportsHid ? tr('确认隐藏', 'Keep hidden') : tr('隐藏', 'Hide')}
        </Button>,
      );
    }
    if (can.restore) {
      buttons.push(
        <Button key="restore" loading={busy === 'restore'} disabled={disabled} onClick={() => void decide(item, 'restore', () => actions.restore(item))}>
          {tr('恢复', 'Restore')}
        </Button>,
      );
    }
    footer = buttons.length > 0 ? <StickyActionBar>{buttons}</StickyActionBar> : null;

    // On a comment the pin is its post's, so the cells say which post they act on.
    // 在评论上，置顶针对的是它所在的帖子，因此这些选项会说明作用于哪条帖子。
    const cells = [];
    if (can.pin || can.unpin) {
      const label = can.unpin
        ? isPost
          ? tr('取消置顶', 'Unpin')
          : tr('取消置顶评论所在的帖子', 'Unpin the post it is on')
        : isPost
          ? tr('置顶到表白墙顶部', 'Pin to the top of the wall')
          : tr('把评论所在的帖子置顶', 'Pin the post it is on');
      cells.push(
        <AdminCell
          key="pin"
          label={label}
          detail={can.pin ? tr(`最多同时置顶 ${WALL_PIN_MAX} 条`, `Up to ${WALL_PIN_MAX} at a time`) : undefined}
          onClick={() => void actions.setPinned(item, can.pin)}
          disabled={disabled}
          chevron={false}
        />,
      );
    }
    if (can.move) {
      const [zh, en] = wallCategoryTag(wallCardCategory(item.post.category), item.post.kind);
      cells.push(
        <AdminCell
          key="move"
          label={tr('移到其他分类', 'Move to another category')}
          detail={tr(`现在在「${zh}」`, `Now in ${en}`)}
          onClick={() => setSheet('move')}
          disabled={disabled}
        />,
      );
    }
    if (can.mute) {
      cells.push(
        <AdminCell
          key="mute"
          label={tr('禁言作者', 'Mute the author')}
          detail={
            item.muted
              ? tr('已因这条内容禁言过作者，可以再次禁言', 'Already muted for this; you can mute again')
              : isSignedItem(item)
                ? tr('作者会收到通知', 'The author is told')
                : tr('不会显示作者是谁', 'Never shows who the author is')
          }
          onClick={() => setSheet('mute')}
          disabled={disabled}
        />,
      );
    }
    if (can.reveal) {
      cells.push(
        <AdminCell
          key="reveal"
          label={<span className="text-red-700">{tr('查看作者', 'Reveal the author')}</span>}
          detail={tr('会写入操作记录，所有表白墙管理人员都能看到', 'Logged, and every wall officer can see it')}
          onClick={() => setSheet('reveal')}
          disabled={disabled}
        />,
      );
    }
    if (postOnWall) {
      cells.push(
        <AdminCell
          key="open"
          label={isPost ? tr('在表白墙中查看', 'Open on the wall') : tr('在表白墙中查看评论所在的帖子', 'Open its post on the wall')}
          to={`/discover/wall/${encodeURIComponent(item.post.id)}`}
        />,
      );
    }

    body = (
      <div className={insetGroups ? '' : 'px-3 pt-3'}>
        <WallItemCard item={item} mediaToken={queueMediaToken(query.data)} />
        {can.access !== 'all' ? (
          <div className="pt-3">
            <AccessNote access={can.access} />
          </div>
        ) : null}
        {cells.length > 0 ? <AdminGroup title={tr('更多操作', 'More')}>{cells}</AdminGroup> : null}
      </div>
    );
  } else if (!query.data) {
    body = query.error ? <LoadFailed error={query.error} onRetry={() => void query.refresh()} /> : <ListSkeleton rows={3} />;
  } else {
    body = (
      <EmptyBlock
        title={tr('这一条不在列表中', "This item isn't in the list")}
        hint={tr('可能已被处理，或在更早的分页里。', 'It may have been handled already, or be further down the list.')}
        action={
          <Link to={list} replace className="inline-flex min-h-11 items-center rounded-lg px-3 text-[15px] font-medium text-brand-800 active:bg-stone-100">
            {tr(`返回${listLabel}`, `Back to ${listLabel}`)}
          </Link>
        }
      />
    );
  }

  return (
    <AdminScreen
      title={targetType === 'comment' ? tr('评论', 'Comment') : tr('帖子', 'Post')}
      back={{ to: list, label: listLabel }}
      escapeTo={list}
      footer={footer}
    >
      {body}
      {item && sheet === 'reject' ? (
        <WallReasonSheet
          item={item}
          mode="reject"
          busy={busy === 'reject'}
          onClose={() => setSheet(null)}
          onConfirm={(reason) => decide(item, 'reject', () => actions.reject(item, reason), true)}
        />
      ) : null}
      {item && sheet === 'hide' ? (
        <WallReasonSheet
          item={item}
          mode="hide"
          busy={busy === 'hide'}
          onClose={() => setSheet(null)}
          onConfirm={(reason) => decide(item, 'hide', () => actions.hide(item, reason), true)}
        />
      ) : null}
      {item && sheet === 'mute' ? (
        <WallMuteSheet
          item={item}
          busy={busy === 'mute'}
          onClose={() => setSheet(null)}
          onConfirm={(days: WallMuteDays, reason: string) => decide(item, 'mute', () => actions.mute(item, days, reason), true)}
        />
      ) : null}
      {item && sheet === 'move' && wallItemActions(item, role).move ? (
        <WallMoveSheet
          item={item}
          busy={busy === 'move'}
          onClose={() => setSheet(null)}
          onConfirm={(target, reason) => decide(item, 'move', () => actions.move(item, target, reason), true)}
        />
      ) : null}
      {item && sheet === 'reveal' && wallItemActions(item, role).reveal ? <WallRevealSheet item={item} onClose={() => setSheet(null)} /> : null}
    </AdminScreen>
  );
}
