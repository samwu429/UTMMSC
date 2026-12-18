import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { useNavigate } from 'react-router-dom';
import type { WallPost, WallSort } from '@utmmsc/shared';
import { useTr } from '../../../shared/i18n/locale';
import { ActionSheet, type ActionSheetOption } from '../../../shared/ui/ActionSheet';
import { useStatusBarColor } from '../../../shared/ui/useStatusBarColor';
import { MomentsLiveRegion } from '../../moments/announce';
import { ListFooter, OfflineBanner, PullIndicator } from '../../moments/components/FeedStates';
import { usePullToRefresh } from '../../moments/hooks/usePullToRefresh';
import { BarButton, WALL_BAR_HEIGHT, WALL_ROOT, WallMessage, WallSkeleton, WallTopBar } from '../components/WallChrome';
import { WallCard } from '../components/WallCard';
import { WallHideSheet, WallMuteSheet, WallReportSheet, WallRulesSheet, type WallTarget } from '../components/WallSheets';
import { BellIcon, NoteIcon, PenIcon } from '../components/icons';
import { WALL_MINE_PATH, WALL_NEW_PATH, WALL_NOTICES_PATH } from '../model';
import { useWallBack, useWallScroll } from '../navigation';
import { markWallRulesSeen, wallRulesSeen } from '../rulesConsent';
import { useWallBadge } from '../state/badgeStore';
import { useWallList, useWallStore } from '../state/wallStore';
import { WALL_PAPER } from '../theme';

/** 最新 or 热门, kept for the session so coming back opens the same one. */
/** 「最新」或「热门」，在本次会话中保留，回来时打开同一个。 */
let lastSort: WallSort = 'latest';

type Sheet =
  | { kind: 'actions'; post: WallPost }
  | { kind: 'delete'; post: WallPost }
  | { kind: 'report' | 'hide' | 'mute'; target: WallTarget }
  | { kind: 'rules' };

const TABS: CSSProperties = { top: `calc(var(--safe-top) + ${WALL_BAR_HEIGHT}px)`, backgroundColor: WALL_PAPER };

const FAB: CSSProperties = {
  right: 'max(calc(16px + var(--safe-right)), calc((100vw - 640px) / 2 + 16px))',
  bottom: 'calc(20px + var(--safe-bottom))',
};

function postTarget(post: WallPost): WallTarget {
  return { targetType: 'post', targetId: post.id, postId: post.id };
}

/**
 * 表白墙: the wall's paper with a title and the line 匿名说出口的心里话, a sticky 最新 / 热门 switch, the cards in one
 * calm column, and 写表白 at the bottom right. 消息 (with the unread count) and 我的表白 sit in the bar. The rules
 * open once on the first visit.
 * 表白墙：纸色背景，标题和一句「匿名说出口的心里话」，吸顶的「最新 / 热门」切换，单列安静排列的卡片，右下角是「写表白」。
 * 顶栏中是「消息」（带未读数）和「我的表白」。第一次进入时会打开一次公约。
 */
export function WallPage() {
  const tr = useTr();
  const navigate = useNavigate();
  const goBack = useWallBack('/discover');
  const [sort, setSortState] = useState<WallSort>(lastSort);
  const list = useWallList(sort);
  const posts = useWallStore((s) => s.posts);
  const deleting = useWallStore((s) => s.deleting);
  const online = useWallStore((s) => s.online);
  const resets = useWallStore((s) => s.resets);
  const unread = useWallBadge((s) => s.unread);
  const [sheet, setSheet] = useState<Sheet | null>(() => (wallRulesSeen() ? null : { kind: 'rules' }));
  const titleRef = useRef<HTMLHeadingElement | null>(null);
  const [titleInView, setTitleInView] = useState(true);

  // The bar's title stays hidden while the large title below it is still clear of the bar, like a large-title header.
  // 下方的大标题还没有被顶栏盖住时，顶栏不显示标题，与大标题页头的做法相同。
  useEffect(() => {
    const update = () => {
      const title = titleRef.current;
      const bar = rootRef.current?.querySelector('header');
      if (!title || !bar) return;
      setTitleInView(title.getBoundingClientRect().bottom > bar.getBoundingClientRect().bottom);
    };
    update();
    window.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    return () => {
      window.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, []);
  const rootRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLElement>(null);
  useStatusBarColor(WALL_PAPER);

  const shown = list.status === 'ready' || list.ids.length > 0 || list.pinned.length > 0;
  useWallScroll(`wall:${sort}`, shown);

  const setSort = (next: WallSort) => {
    lastSort = next;
    setSortState(next);
  };

  // Again after the store dropped the list (a role change), so the page never waits on a dropped answer.
  // store 丢弃列表之后（身份改变）再次加载，页面因此不会一直等待一个已被丢弃的回复。
  useEffect(() => {
    void useWallStore.getState().loadList(sort);
  }, [sort, resets]);

  // The wall pages are outside the tab shell, so they keep the 消息 count fresh themselves; pushes are handled by
  // NotificationBridge, which forces a refresh.
  // 表白墙页面在标签外壳之外，所以自己保持「消息」数字最新；推送由 NotificationBridge 处理，它会强制刷新。
  useEffect(() => {
    void useWallBadge.getState().refresh();
  }, []);

  const refresh = useCallback(() => Promise.all([useWallStore.getState().loadList(sort, 'refresh'), useWallBadge.getState().refresh({ force: true })]), [sort]);
  const { refreshing } = usePullToRefresh({ rootRef, contentRef, enabled: sheet === null, onRefresh: refresh });

  function closeRules() {
    markWallRulesSeen();
    setSheet(null);
  }

  function actionsFor(post: WallPost): ActionSheetOption[] {
    const options: ActionSheetOption[] = [];
    if (post.canReport) options.push({ label: tr('投诉', 'Report'), onSelect: () => setSheet({ kind: 'report', target: postTarget(post) }) });
    if (post.canDelete) options.push({ label: tr('删除', 'Delete'), danger: true, onSelect: () => setSheet({ kind: 'delete', post }) });
    if (post.canModerate) {
      // 置顶 / 取消置顶 for any post on the wall, not only one that reached the report queue.
      // 墙上的任何帖子都可以「置顶 / 取消置顶」，而不只是进入投诉队列的帖子。
      if (post.status === undefined || post.status === 'published') {
        options.push({ label: post.pinned ? tr('取消置顶', 'Unpin') : tr('置顶', 'Pin'), onSelect: () => void useWallStore.getState().pinPost(post.id, !post.pinned) });
      }
      options.push({ label: tr('隐藏（管理员）', 'Hide (moderator)'), danger: true, onSelect: () => setSheet({ kind: 'hide', target: postTarget(post) }) });
      options.push({ label: tr('禁言作者', 'Mute the author'), danger: true, onSelect: () => setSheet({ kind: 'mute', target: postTarget(post) }) });
    }
    return options;
  }

  const ids = [...list.pinned, ...list.ids];
  let body;
  if (ids.length > 0) {
    body = (
      <>
        <ul className="space-y-3">
          {ids.map((id) => {
            const post = posts[id];
            if (!post) return null;
            const more = actionsFor(post).length > 0;
            return (
              <li key={id}>
                <WallCard post={post} variant="feed" deleting={!!deleting[id]} onMore={more ? (target) => setSheet({ kind: 'actions', post: target }) : undefined} />
              </li>
            );
          })}
        </ul>
        <ListFooter more={list.more} hasMore={!!list.nextCursor} hasItems onLoadMore={() => void useWallStore.getState().loadMore(sort)} />
      </>
    );
  } else if (list.status === 'error') {
    body = <WallMessage title={tr('加载失败', "Couldn't load")} hint={list.error} action={tr('重试', 'Retry')} onAction={() => void useWallStore.getState().loadList(sort, 'refresh')} />;
  } else if (list.status === 'ready') {
    body =
      sort === 'hot' ? (
        <WallMessage title={tr('最近 7 天还没有热门表白', 'Nothing popular from the last 7 days yet')} hint={tr('心动和评论多的表白会出现在这里', 'Confessions with the most likes and comments show up here')} />
      ) : (
        <WallMessage
          title={tr('还没有人表白', 'No confessions yet')}
          hint={tr('有些话，匿名说出来会轻松一点', 'Some things are easier to say anonymously')}
          action={tr('写下第一条', 'Write the first one')}
          onAction={() => navigate(WALL_NEW_PATH)}
        />
      );
  } else {
    body = <WallSkeleton />;
  }

  return (
    <div ref={rootRef} className="min-h-[100dvh]" style={WALL_ROOT}>
      <WallTopBar
        title={tr('表白墙', 'Confession wall')}
        titleHidden={titleInView}
        backLabel={tr('发现', 'Discover')}
        onBack={goBack}
        trailing={
          <>
            <BarButton label={unread > 0 ? tr(`消息，${unread} 条未读`, `Notifications, ${unread} unread`) : tr('消息', 'Notifications')} badge={unread} onClick={() => navigate(WALL_NOTICES_PATH)}>
              <BellIcon />
            </BarButton>
            <BarButton label={tr('我的表白', 'My confessions')} onClick={() => navigate(WALL_MINE_PATH)}>
              <NoteIcon />
            </BarButton>
          </>
        }
      />
      <PullIndicator refreshing={refreshing} hidden={sheet !== null} />
      <main ref={contentRef} className="mx-auto max-w-[640px] px-3" style={{ paddingBottom: 'calc(96px + var(--safe-bottom))' }}>
        <div className="px-2 pb-3 pt-5">
          <h2 ref={titleRef} className="text-[26px] font-semibold leading-tight tracking-tight text-stone-900">{tr('表白墙', 'Confession wall')}</h2>
          <p className="mt-1 text-[14px] leading-5 text-stone-600">{tr('匿名说出口的心里话', 'Say it anonymously')}</p>
        </div>
        <div className="sticky z-20 -mx-3 px-3 pb-3 pt-1" style={TABS}>
          <div role="tablist" aria-label={tr('排序', 'Sort')} className="flex rounded-full bg-black/[0.05] p-1">
            {(['latest', 'hot'] as const).map((value) => {
              const selected = sort === value;
              return (
                <button
                  key={value}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setSort(value)}
                  className={`min-h-9 flex-1 rounded-full text-[14px] transition-[background-color,color,box-shadow] duration-200 motion-reduce:transition-none ${
                    selected ? 'bg-white font-medium text-stone-900 shadow-[0_1px_3px_rgba(0,0,0,0.08)]' : 'text-stone-600 active:text-stone-900'
                  }`}
                >
                  {value === 'latest' ? tr('最新', 'Latest') : tr('热门', 'Popular')}
                </button>
              );
            })}
          </div>
        </div>
        <div className="mb-3 overflow-hidden rounded-xl empty:hidden">
          <OfflineBanner offline={!online && ids.length > 0} error={list.error && ids.length > 0 ? list.error : null} onRetry={() => void useWallStore.getState().loadList(sort, 'refresh')} />
        </div>
        {body}
      </main>

      <button
        type="button"
        onClick={() => navigate(WALL_NEW_PATH)}
        className="fixed z-20 flex h-12 items-center gap-2 rounded-full bg-brand-700 pl-4 pr-5 text-[15px] font-medium text-white shadow-[0_6px_20px_rgba(91,42,134,0.35)] transition-transform duration-150 active:scale-95 motion-reduce:transition-none motion-reduce:active:scale-100"
        style={FAB}
      >
        <PenIcon />
        {tr('写表白', 'Write')}
      </button>

      <MomentsLiveRegion />

      {sheet?.kind === 'rules' ? <WallRulesSheet onClose={closeRules} /> : null}
      {sheet?.kind === 'actions' ? <ActionSheet options={actionsFor(sheet.post)} onClose={() => setSheet(null)} /> : null}
      {sheet?.kind === 'delete' ? (
        <ActionSheet
          title={tr('删除这条表白？删除后无法恢复。', "Delete this confession? This can't be undone.")}
          options={[{ label: tr('删除', 'Delete'), danger: true, onSelect: () => void useWallStore.getState().deletePost(sheet.post.id) }]}
          onClose={() => setSheet(null)}
        />
      ) : null}
      {sheet?.kind === 'report' ? <WallReportSheet target={sheet.target} onClose={() => setSheet(null)} /> : null}
      {sheet?.kind === 'hide' ? <WallHideSheet target={sheet.target} onClose={() => setSheet(null)} /> : null}
      {sheet?.kind === 'mute' ? <WallMuteSheet target={sheet.target} onClose={() => setSheet(null)} /> : null}
    </div>
  );
}
