import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { WallPost } from '@utmmsc/shared';
import { useTr } from '../../../shared/i18n/locale';
import { ActionSheet } from '../../../shared/ui/ActionSheet';
import { useStatusBarColor } from '../../../shared/ui/useStatusBarColor';
import { MomentsLiveRegion } from '../../moments/announce';
import { ListFooter, OfflineBanner, PullIndicator } from '../../moments/components/FeedStates';
import { usePullToRefresh } from '../../moments/hooks/usePullToRefresh';
import { WALL_ROOT, WallMessage, WallSkeleton, WallTopBar } from '../components/WallChrome';
import { WallCard } from '../components/WallCard';
import { LockIcon } from '../components/icons';
import { WALL_HOME_PATH, WALL_NEW_PATH } from '../model';
import { useWallBack, useWallScroll } from '../navigation';
import { useWallList, useWallStore } from '../state/wallStore';
import { WALL_PAPER } from '../theme';

/**
 * 我的表白: the viewer's own confessions in every state, each with its chip (审核中, 未通过 with the reason, 已隐藏 with
 * the reason, 已上墙) and 删除. Only the viewer sees this page; nothing on it is shown to anyone else.
 * 我的表白：查看者自己的所有表白，每条带有状态标签（审核中、未通过及理由、已隐藏及理由、已上墙）和「删除」。只有查看者本人能看到
 * 这个页面；上面的内容不会显示给任何其他人。
 */
export function WallMinePage() {
  const tr = useTr();
  const navigate = useNavigate();
  const goBack = useWallBack(WALL_HOME_PATH);
  const list = useWallList('mine');
  const posts = useWallStore((s) => s.posts);
  const deleting = useWallStore((s) => s.deleting);
  const online = useWallStore((s) => s.online);
  const resets = useWallStore((s) => s.resets);
  const [deleteTarget, setDeleteTarget] = useState<WallPost | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLElement>(null);
  useStatusBarColor(WALL_PAPER);
  useWallScroll('wall:mine', list.status === 'ready' || list.ids.length > 0);

  // Again after the store dropped the list (a role change), so the page never waits on a dropped answer.
  // store 丢弃列表之后（身份改变）再次加载，页面因此不会一直等待一个已被丢弃的回复。
  useEffect(() => {
    void useWallStore.getState().loadList('mine');
  }, [resets]);

  const refresh = useCallback(() => useWallStore.getState().loadList('mine', 'refresh'), []);
  const { refreshing } = usePullToRefresh({ rootRef, contentRef, enabled: deleteTarget === null, onRefresh: refresh });

  let body;
  if (list.ids.length > 0) {
    body = (
      <>
        <ul className="space-y-3">
          {list.ids.map((id) => {
            const post = posts[id];
            if (!post) return null;
            return (
              <li key={id}>
                <WallCard post={post} variant="mine" deleting={!!deleting[id]} onMore={post.canDelete ? setDeleteTarget : undefined} />
              </li>
            );
          })}
        </ul>
        <ListFooter more={list.more} hasMore={!!list.nextCursor} hasItems onLoadMore={() => void useWallStore.getState().loadMore('mine')} />
      </>
    );
  } else if (list.status === 'error') {
    body = <WallMessage title={tr('加载失败', "Couldn't load")} hint={list.error} action={tr('重试', 'Retry')} onAction={() => void refresh()} />;
  } else if (list.status === 'ready') {
    body = (
      <WallMessage
        title={tr('你还没有发过表白', "You haven't posted a confession yet")}
        hint={tr('写下的表白会出现在这里，只有你自己能看到这一页', 'Your confessions show up here. Only you can see this page.')}
        action={tr('写表白', 'Write one')}
        onAction={() => navigate(WALL_NEW_PATH)}
      />
    );
  } else {
    body = <WallSkeleton />;
  }

  return (
    <div ref={rootRef} className="min-h-[100dvh]" style={WALL_ROOT}>
      <WallTopBar title={tr('我的表白', 'My confessions')} backLabel={tr('表白墙', 'Wall')} onBack={goBack} />
      <PullIndicator refreshing={refreshing} hidden={deleteTarget !== null} />
      <main ref={contentRef} className="mx-auto max-w-[640px] px-3 pt-3" style={{ paddingBottom: 'calc(32px + var(--safe-bottom))' }}>
        <p className="mb-3 flex items-center gap-2 px-2 text-[13px] leading-5 text-stone-600">
          <LockIcon className="h-4 w-4 shrink-0 text-brand-700" />
          {tr('只有你能看到这一页。墙上的表白不会显示是谁写的。', "Only you can see this page. Confessions on the wall never show who wrote them.")}
        </p>
        <div className="mb-3 overflow-hidden rounded-xl empty:hidden">
          <OfflineBanner offline={!online && list.ids.length > 0} error={list.error && list.ids.length > 0 ? list.error : null} onRetry={() => void refresh()} />
        </div>
        {body}
      </main>
      <MomentsLiveRegion />
      {deleteTarget ? (
        <ActionSheet
          title={tr('删除这条表白？删除后无法恢复。', "Delete this confession? This can't be undone.")}
          options={[{ label: tr('删除', 'Delete'), danger: true, onSelect: () => void useWallStore.getState().deletePost(deleteTarget.id) }]}
          onClose={() => setDeleteTarget(null)}
        />
      ) : null}
    </div>
  );
}
