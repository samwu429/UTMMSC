import { useCallback, useEffect, useRef } from 'react';
import { useTr } from '../../../shared/i18n/locale';
import { useStatusBarColor } from '../../../shared/ui/useStatusBarColor';
import { ListFooter, PullIndicator } from '../../moments/components/FeedStates';
import { usePullToRefresh } from '../../moments/hooks/usePullToRefresh';
import { WALL_ROOT, WallMessage, WallSkeleton, WallTopBar } from '../components/WallChrome';
import { WallNoticeRow } from '../components/WallNoticeRow';
import { WALL_HOME_PATH } from '../model';
import { useWallBack } from '../navigation';
import { onWallPush } from '../pushEvents';
import { useWallStore } from '../state/wallStore';
import { WALL_PAPER } from '../theme';

/**
 * 消息 of 表白墙: 心动, comments, replies and moderators' decisions, newest first. Opening it marks everything read
 * and clears the badge; a push while it is open brings the new notice in.
 * 表白墙的「消息」：心动、评论、回复和管理员的处理，最新的在前。打开即全部标为已读并清除角标；打开期间收到推送会把新消息加进来。
 */
export function WallNoticesPage() {
  const tr = useTr();
  const goBack = useWallBack(WALL_HOME_PATH);
  const notices = useWallStore((s) => s.notices);
  const resets = useWallStore((s) => s.resets);
  const rootRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLElement>(null);
  useStatusBarColor(WALL_PAPER);

  useEffect(() => {
    // Every visit reads the list again, so the badge it clears matches what is shown; so does every store reset.
    // 每次进入都重新读取列表，清除的角标与显示的内容一致；store 每次重置之后也是如此。
    void useWallStore.getState().loadNotices('refresh');
    return onWallPush(() => {
      void useWallStore.getState().loadNotices('refresh');
    });
  }, [resets]);

  const refresh = useCallback(() => useWallStore.getState().loadNotices('refresh'), []);
  const { refreshing } = usePullToRefresh({ rootRef, contentRef, enabled: true, onRefresh: refresh });

  let body;
  if (notices.items.length > 0) {
    body = (
      <>
        <ul className="divide-y-[0.5px] divide-black/[0.06] overflow-hidden rounded-[14px] bg-white shadow-[0_1px_2px_rgba(42,16,68,0.05)]">
          {notices.items.map((notice) => (
            <li key={notice.id}>
              <WallNoticeRow notice={notice} />
            </li>
          ))}
        </ul>
        <ListFooter more={notices.more} hasMore={!!notices.nextCursor} hasItems onLoadMore={() => void useWallStore.getState().loadMoreNotices()} />
      </>
    );
  } else if (notices.status === 'error') {
    body = <WallMessage title={tr('加载失败', "Couldn't load")} hint={notices.error} action={tr('重试', 'Retry')} onAction={() => void refresh()} />;
  } else if (notices.status === 'ready') {
    body = <WallMessage title={tr('还没有消息', 'No notifications yet')} hint={tr('有人为你心动、评论或回复你时，会在这里告诉你', "When someone likes, comments or replies, you'll see it here")} />;
  } else {
    body = <WallSkeleton />;
  }

  return (
    <div ref={rootRef} className="min-h-[100dvh]" style={WALL_ROOT}>
      <WallTopBar title={tr('消息', 'Notifications')} backLabel={tr('表白墙', 'Wall')} onBack={goBack} />
      <PullIndicator refreshing={refreshing} />
      <main ref={contentRef} className="mx-auto max-w-[640px] px-3 pt-3" style={{ paddingBottom: 'calc(32px + var(--safe-bottom))' }}>
        {notices.error && notices.items.length > 0 ? (
          <button type="button" onClick={() => void refresh()} className="mb-3 block w-full rounded-xl bg-white px-4 py-3 text-left text-[14px] text-stone-700 active:bg-stone-50">
            {notices.error} <span className="text-wx-link">{tr('重试', 'Retry')}</span>
          </button>
        ) : null}
        {body}
      </main>
    </div>
  );
}
