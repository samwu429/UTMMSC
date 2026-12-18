import { useEffect, useRef, useState } from 'react';
import { WALL_AUTO_HIDE_REPORTS, type WallQueueTab } from '@utmmsc/shared';
import { useTr } from '../../../shared/i18n/locale';
import { Button } from '../../../shared/ui/Button';
import { AdminScreen, useSectionBack } from '../layout/AdminScreen';
import { useListKeyboard } from '../layout/listKeyboard';
import { useInsetGroups, useIsWide } from '../layout/media';
import { AdminGroup } from '../ui/AdminCell';
import { EmptyBlock, LoadFailed } from '../ui/Feedback';
import { ListSkeleton } from '../ui/ListSkeleton';
import type { WallTab } from './wallAccess';
import { loadMoreWallQueue, useWallQueue } from './wallData';
import { WallTabBar, WallQueueRow } from './wallParts';
import { itemKey, itemTarget, wallItemPath } from './wallQueue';

const EMPTY: Record<WallQueueTab, { title: [string, string]; hint: [string, string] }> = {
  pending: {
    title: ['没有待审核的表白', 'No confessions waiting for review'],
    hint: [
      '含有联系方式的表白，以及开启发布前审核时的每一条表白，会在这里等你处理。',
      'Confessions with contact details, and every confession while review before posting is on, wait here.',
    ],
  },
  reports: {
    title: ['没有待处理的投诉', 'No reports waiting'],
    hint: [
      `有人投诉表白或评论时会出现在这里。收到 ${WALL_AUTO_HIDE_REPORTS} 位同学投诉的内容会先自动隐藏。`,
      `Reported confessions and comments show up here. Anything ${WALL_AUTO_HIDE_REPORTS} members report is hidden until someone decides.`,
    ],
  },
  hidden: {
    title: ['没有已隐藏的内容', 'Nothing is hidden'],
    hint: ['被管理员隐藏或因多人投诉自动隐藏的表白和评论会出现在这里，可以恢复。', 'Confessions and comments taken down by an officer or by reports show up here, and can be restored.'],
  },
};

type More = 'idle' | 'loading' | 'failed';

/**
 * One queue of the 表白墙 section (待审核, 投诉 or 已隐藏): rows with the text on the post's colour, each opening its
 * item beside the list from 1280px or in its own screen below that. More pages load as the end of the list comes
 * into view, with a button as the fallback. A line at the end reminds moderators what they never see.
 * 表白墙板块的一个队列（待审核、投诉或已隐藏）：每行在帖子底色上显示文字，从 1280px 起在列表旁边打开该条，更窄时在单独的界面中打开。
 * 列表末尾进入视野时加载更多，并保留一个按钮作为后备。列表末尾有一行提醒管理员哪些内容永远看不到。
 */
export function WallQueueList({ tab, tabs, selectedKey }: { tab: WallQueueTab; tabs: readonly WallTab[]; selectedKey: string | null }) {
  const tr = useTr();
  const back = useSectionBack();
  const insetGroups = useInsetGroups();
  // In the split view, picking another item replaces the one shown, so back and Esc return to the list in one step.
  // 在分栏视图中，选择另一项会替换正在显示的一项，因此返回和 Esc 一步就回到列表。
  const swap = useIsWide() && selectedKey !== null;
  const query = useWallQueue(tab);
  const listRef = useRef<HTMLDivElement>(null);
  const sentinel = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState<More>('idle');
  useListKeyboard(listRef);

  const page = query.data;
  const cursor = page?.nextCursor ?? null;

  async function loadMore() {
    if (!cursor || more === 'loading') return;
    setMore('loading');
    try {
      await loadMoreWallQueue(tab, cursor);
      setMore('idle');
    } catch {
      setMore('failed');
    }
  }
  const loadMoreRef = useRef(loadMore);
  useEffect(() => {
    loadMoreRef.current = loadMore;
  });

  // The next page loads as the end of the list comes near; a failure waits for the button.
  // 列表末尾接近时加载下一页；失败后等成员点按钮。
  useEffect(() => {
    const element = sentinel.current;
    if (!element || !cursor || more !== 'idle' || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) void loadMoreRef.current();
      },
      { rootMargin: '400px 0px' },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [cursor, more]);

  let body;
  if (!page) {
    body = query.error ? <LoadFailed error={query.error} onRetry={() => void query.refresh()} /> : <ListSkeleton rows={4} />;
  } else if (page.items.length === 0) {
    body = <EmptyBlock title={tr(...EMPTY[tab].title)} hint={tr(...EMPTY[tab].hint)} />;
  } else {
    body = (
      <AdminGroup>
        {page.items.map((item) => {
          const key = itemKey(item);
          const { targetType, targetId } = itemTarget(item);
          return <WallQueueRow key={key} item={item} rowId={key} to={wallItemPath(tab, targetType, targetId)} replace={swap} selected={key === selectedKey} />;
        })}
      </AdminGroup>
    );
  }

  return (
    <AdminScreen title={tr('表白墙', 'Confession wall')} back={back} top sub={<WallTabBar tabs={tabs} tab={tab} />}>
      <div ref={listRef}>
        {page && query.error ? <LoadFailed error={query.error} onRetry={() => void query.refresh()} /> : null}
        {body}
      </div>
      {cursor ? (
        <div ref={sentinel} className="flex flex-col items-center gap-2 px-4 pt-4">
          {more === 'failed' ? <p className="text-[13px] text-red-700">{tr('加载失败，请重试', "Couldn't load. Try again.")}</p> : null}
          <Button variant="secondary" loading={more === 'loading'} onClick={() => void loadMore()}>
            {tr('加载更多', 'Load more')}
          </Button>
        </div>
      ) : null}
      <p className={`pt-4 text-[13px] leading-relaxed text-wx-meta ${insetGroups ? 'px-1' : 'px-4'}`}>
        {tr(
          '表白和匿名评论不显示作者，你看到的就是成员看到的。你自己写的内容不会出现在这里。每一次处理都会写进操作记录。',
          'Confessions and anonymous comments never show their author: you see what members see. Your own posts and comments never appear here. Every decision goes into the action log.',
        )}
      </p>
    </AdminScreen>
  );
}
