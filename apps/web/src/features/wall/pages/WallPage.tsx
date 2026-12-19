import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { useNavigate } from 'react-router-dom';
import { WALL_CATEGORY_LABELS, type WallCategory, type WallPost, type WallSort } from '@utmmsc/shared';
import { useTr } from '../../../shared/i18n/locale';
import { ActionSheet } from '../../../shared/ui/ActionSheet';
import { useStatusBarColor } from '../../../shared/ui/useStatusBarColor';
import { MomentsLiveRegion } from '../../moments/announce';
import { ListFooter, OfflineBanner, PullIndicator } from '../../moments/components/FeedStates';
import { usePullToRefresh } from '../../moments/hooks/usePullToRefresh';
import { WALL_BANNERS } from '../copy';
import { BarButton, WALL_BAR_HEIGHT, WALL_ROOT, WALL_STUCK_CLASS, WallMessage, WallSkeleton, WallTopBar, useWallStuck } from '../components/WallChrome';
import { WallCard } from '../components/WallCard';
import { useWallMediaRenewal } from '../components/WallMedia';
import { WallChipRow } from '../components/WallChips';
import { WallHideSheet, WallMuteSheet, WallReportSheet, WallRulesSheet, type WallTarget } from '../components/WallSheets';
import { BellIcon, PenIcon, PersonIcon, SearchIcon } from '../components/icons';
import { wallPostMenu, type WallPostMenuHandlers } from '../components/postMenu';
import { WALL_MINE_PATH, WALL_NOTICES_PATH, WALL_SEARCH_PATH, isWallListing, wallFeedKey, wallFeedQuery, wallNewPath } from '../model';
import { useWallBack, useWallScroll } from '../navigation';
import { markWallRulesSeen, wallRulesSeen } from '../rulesConsent';
import { useWallBadge } from '../state/badgeStore';
import { useWallList, useWallStore } from '../state/wallStore';
import { WALL_PAPER } from '../theme';

/**
 * The chip, 最新 / 热门 and 只看进行中, kept for the session so coming back opens the same feed. A listing chip is
 * always 最新 and keeps its own switch; the sort is remembered for the other chips.
 * 分类标签、「最新 / 热门」和「只看进行中」，在本次会话中保留，回来时打开同一个信息流。信息类标签总是「最新」并有自己的开关；其他标签记住排序。
 */
let lastCategory: WallCategory | null = null;
let lastSort: WallSort = 'latest';
let lastOpen = true;

type Sheet =
  | { kind: 'actions'; post: WallPost }
  | { kind: 'delete'; post: WallPost }
  | { kind: 'report' | 'hide' | 'mute'; target: WallTarget }
  | { kind: 'rules' };

const STICKY: CSSProperties = { top: `calc(var(--safe-top) + ${WALL_BAR_HEIGHT}px)`, backgroundColor: WALL_PAPER };

/** The 发帖 button's height and its gap above the bottom edge. */
/** 「发帖」按钮的高度及其与底边的距离。 */
const FAB_HEIGHT = 48;
const FAB_BOTTOM = 20;

/**
 * Room under the list, so the last card's footer (its comment count and ···) scrolls clear above 发帖.
 * 列表下方留出的空间，最后一张卡片的底栏（评论数和 ···）因此能滚到「发帖」上方，不被挡住。
 */
const WALL_FAB_CLEARANCE = FAB_BOTTOM + FAB_HEIGHT + 28;

/**
 * 发帖 at the bottom right. On a phone it sits 16px from the edge; on a wide screen it moves into the margin beside the
 * card column (wall-fab in styles.css), so it never covers a card's edge there.
 * 右下角的「发帖」。手机上距离边缘 16px；宽屏上移到卡片列旁边的空白处（styles.css 中的 wall-fab），因此不会盖住卡片边缘。
 */
const FAB: CSSProperties = { bottom: `calc(${FAB_BOTTOM}px + var(--safe-bottom))`, height: FAB_HEIGHT };

/** The safety banner of 二手 and 租房: two lines, 展开 for the rest. */
/** 二手和租房的安全提示：显示两行，「展开」查看全部。 */
function SafetyBanner({ category }: { category: WallCategory }) {
  const tr = useTr();
  const [open, setOpen] = useState(false);
  const banner = WALL_BANNERS[category];
  if (!banner) return null;
  return (
    <div className="mb-3 rounded-xl bg-white/80 px-4 py-3 text-[13px] leading-5 text-stone-700 shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
      <p style={open ? undefined : { display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: 2, overflow: 'hidden' }}>{tr(banner.zh, banner.en)}</p>
      {open ? null : (
        <button type="button" onClick={() => setOpen(true)} className="-ml-1 mt-0.5 min-h-8 px-1 text-[13px] font-medium text-brand-700">
          {tr('展开', 'More')}
        </button>
      )}
    </div>
  );
}

/** The 只看进行中 switch of a listing chip. */
/** 信息类标签的「只看进行中」开关。 */
function OpenSwitch({ open, onChange }: { open: boolean; onChange(open: boolean): void }) {
  const tr = useTr();
  return (
    <button
      type="button"
      role="switch"
      aria-checked={open}
      onClick={() => onChange(!open)}
      className="flex min-h-9 items-center gap-2 rounded-full px-1 text-[14px] text-stone-700"
    >
      <span
        aria-hidden
        className={`relative inline-block h-[22px] w-[38px] rounded-full transition-colors duration-200 motion-reduce:transition-none ${open ? 'bg-brand-700' : 'bg-stone-300'}`}
      >
        <span
          className={`absolute top-[2px] h-[18px] w-[18px] rounded-full bg-white shadow transition-[left] duration-200 motion-reduce:transition-none ${open ? 'left-[18px]' : 'left-[2px]'}`}
        />
      </span>
      {tr('只看进行中', 'Open only')}
    </button>
  );
}

/**
 * Whether 发帖 steps out of the way on a phone: it slides down while the member scrolls down through the list, so it
 * never sits on a card's comment count or ···, and comes back on any scroll up, at the top and at the end of the list,
 * and when it takes keyboard focus. On a wide screen it sits beside the column and always stays.
 * 手机上「发帖」是否让开：成员向下滚动列表时它滑下去，因此不会压在卡片的评论数或 ··· 上；向上滚动、回到顶部、滚到列表末尾，
 * 或它获得键盘焦点时都会回来。宽屏上它在卡片列旁边，始终显示。
 */
function useFabAway(): { away: boolean; show(): void } {
  const [away, setAway] = useState(false);
  useEffect(() => {
    let anchor = window.scrollY;
    const update = () => {
      const y = window.scrollY;
      const atEnd = y + window.innerHeight >= document.documentElement.scrollHeight - 24;
      let next: boolean | null = null;
      if (y <= 0 || atEnd) next = false;
      // A few pixels of jitter are not a direction.
      // 几个像素的抖动不算方向。
      else if (y - anchor > 12) next = true;
      else if (anchor - y > 12) next = false;
      if (next === null) return;
      anchor = y;
      setAway(next);
    };
    window.addEventListener('scroll', update, { passive: true });
    return () => window.removeEventListener('scroll', update);
  }, []);
  const show = useCallback(() => setAway(false), []);
  return { away, show };
}

/**
 * 表白墙: the wall's paper with a large title and its line, a sticky row of chips (全部 and the eight categories) with
 * 最新 / 热门, or 只看进行中 on a listing, the cards in one calm column, and 发帖 at the bottom right (in the chosen
 * category). 搜索, 消息 (with the unread count) and 我的帖子 sit in the bar. 二手 and 租房 carry a safety banner. The
 * rules open once on the first visit.
 * 表白墙：纸色背景、大标题和一句说明，吸顶的标签行（「全部」和八个分类）以及「最新 / 热门」，信息类分类则为「只看进行中」；卡片单列安静排列，
 * 右下角是「发帖」（在所选分类中发帖）。顶栏中是「搜索」「消息」（带未读数）和「我的帖子」。二手和租房带有安全提示。第一次进入时会打开一次公约。
 */
export function WallPage() {
  const tr = useTr();
  const navigate = useNavigate();
  const goBack = useWallBack('/discover');
  const [category, setCategoryState] = useState<WallCategory | null>(lastCategory);
  const [sort, setSortState] = useState<WallSort>(lastSort);
  const [open, setOpenState] = useState(lastOpen);
  const query = wallFeedQuery(sort, category, open);
  const feedKey = wallFeedKey(query);
  const listing = isWallListing(category);
  const list = useWallList(feedKey);
  const posts = useWallStore((s) => s.posts);
  const deleting = useWallStore((s) => s.deleting);
  const online = useWallStore((s) => s.online);
  const resets = useWallStore((s) => s.resets);
  const unread = useWallBadge((s) => s.unread);
  const [sheet, setSheet] = useState<Sheet | null>(() => (wallRulesSeen() ? null : { kind: 'rules' }));
  const titleRef = useRef<HTMLHeadingElement | null>(null);
  const [titleInView, setTitleInView] = useState(true);
  const rootRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLElement>(null);
  useStatusBarColor(WALL_PAPER);
  useWallMediaRenewal();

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

  const shown = list.status === 'ready' || list.ids.length > 0 || list.pinned.length > 0;
  useWallScroll(`wall:${feedKey}`, shown);
  const [stickyRef, stuck] = useWallStuck();
  const fabAway = useFabAway();

  const setCategory = (next: WallCategory | null) => {
    lastCategory = next;
    setCategoryState(next);
  };
  const setSort = (next: WallSort) => {
    lastSort = next;
    setSortState(next);
  };
  const setOpen = (next: boolean) => {
    lastOpen = next;
    setOpenState(next);
  };

  // Again after the store dropped the list (a role change), so the page never waits on a dropped answer.
  // store 丢弃列表之后（身份改变）再次加载，页面因此不会一直等待一个已被丢弃的回复。
  useEffect(() => {
    void useWallStore.getState().loadList(feedKey);
  }, [feedKey, resets]);

  // The wall pages are outside the tab shell, so they keep the 消息 count fresh themselves; pushes are handled by
  // NotificationBridge, which forces a refresh.
  // 表白墙页面在标签外壳之外，所以自己保持「消息」数字最新；推送由 NotificationBridge 处理，它会强制刷新。
  useEffect(() => {
    void useWallBadge.getState().refresh();
  }, []);

  const refresh = useCallback(() => Promise.all([useWallStore.getState().loadList(feedKey, 'refresh'), useWallBadge.getState().refresh({ force: true })]), [feedKey]);
  const { refreshing } = usePullToRefresh({ rootRef, contentRef, enabled: sheet === null, onRefresh: refresh });

  function closeRules() {
    markWallRulesSeen();
    setSheet(null);
  }

  const handlers: WallPostMenuHandlers = {
    resolve: (post, resolved) => void useWallStore.getState().resolvePost(post.id, resolved),
    bump: (post) => void useWallStore.getState().bumpPost(post.id),
    report: (target) => setSheet({ kind: 'report', target }),
    remove: (post) => setSheet({ kind: 'delete', post }),
    pin: (post, pinned) => void useWallStore.getState().pinPost(post.id, pinned),
    hide: (target) => setSheet({ kind: 'hide', target }),
    mute: (target) => setSheet({ kind: 'mute', target }),
  };
  const menuFor = (post: WallPost) => wallPostMenu(post, tr, Date.now(), handlers);

  const categoryName = category ? tr(WALL_CATEGORY_LABELS[category].chip.zh, WALL_CATEGORY_LABELS[category].chip.en) : '';
  const ids = [...list.pinned, ...list.ids];
  let body;
  if (ids.length > 0) {
    body = (
      <>
        <ul className="space-y-3">
          {ids.map((id) => {
            const post = posts[id];
            if (!post) return null;
            const more = menuFor(post);
            return (
              <li key={id}>
                <WallCard
                  post={post}
                  variant="feed"
                  deleting={!!deleting[id]}
                  onMore={more.options.length > 0 || more.title ? (target) => setSheet({ kind: 'actions', post: target }) : undefined}
                />
              </li>
            );
          })}
        </ul>
        <ListFooter more={list.more} hasMore={!!list.nextCursor} hasItems onLoadMore={() => void useWallStore.getState().loadMore(feedKey)} />
      </>
    );
  } else if (list.status === 'error') {
    body = <WallMessage title={tr('加载失败', "Couldn't load")} hint={list.error} action={tr('重试', 'Retry')} onAction={() => void useWallStore.getState().loadList(feedKey, 'refresh')} />;
  } else if (list.status === 'ready') {
    if (query.sort === 'hot') {
      body = <WallMessage title={tr('最近 7 天还没有热门帖子', 'Nothing popular from the last 7 days yet')} hint={tr('心动和评论多的帖子会出现在这里', 'Posts with the most likes and comments show up here')} />;
    } else if (category) {
      body = (
        <WallMessage
          title={tr(`「${categoryName}」还空着`, `Nothing in ${categoryName} yet`)}
          action={tr('发帖', 'Post')}
          onAction={() => navigate(wallNewPath(category))}
        />
      );
    } else {
      body = <WallMessage title={tr('还没有帖子', 'No posts yet')} hint={tr('有事就上墙，发第一条吧', 'Got something? Put up the first post')} action={tr('发帖', 'Post')} onAction={() => navigate(wallNewPath())} />;
    }
  } else {
    body = <WallSkeleton />;
  }

  const menu = sheet?.kind === 'actions' ? menuFor(posts[sheet.post.id] ?? sheet.post) : null;

  return (
    <div ref={rootRef} className="min-h-[100dvh]" style={WALL_ROOT}>
      <WallTopBar
        title={tr('表白墙', 'Campus wall')}
        titleHidden={titleInView}
        backLabel={tr('发现', 'Discover')}
        onBack={goBack}
        trailing={
          <>
            <BarButton label={tr('搜索', 'Search')} onClick={() => navigate(WALL_SEARCH_PATH)}>
              <SearchIcon />
            </BarButton>
            <BarButton label={unread > 0 ? tr(`消息，${unread} 条未读`, `Notifications, ${unread} unread`) : tr('消息', 'Notifications')} badge={unread} onClick={() => navigate(WALL_NOTICES_PATH)}>
              <BellIcon />
            </BarButton>
            <BarButton label={tr('我的帖子', 'My posts')} onClick={() => navigate(WALL_MINE_PATH)}>
              <PersonIcon />
            </BarButton>
          </>
        }
      />
      <PullIndicator refreshing={refreshing} hidden={sheet !== null} />
      <main ref={contentRef} className="mx-auto max-w-[640px] px-3" style={{ paddingBottom: `calc(${WALL_FAB_CLEARANCE}px + var(--safe-bottom))` }}>
        <div className="px-2 pb-3 pt-5">
          <h2 ref={titleRef} className="text-[26px] font-semibold leading-tight tracking-tight text-stone-900">
            {tr('表白墙', 'Campus wall')}
          </h2>
          <p className="mt-1 text-[14px] leading-5 text-stone-600">{tr('求助、二手、失物、搭子、表白……有事就上墙', 'Ask, sell, find, team up, confess: put it on the wall')}</p>
        </div>
        <div ref={stickyRef} className={`sticky z-20 -mx-3 px-3 pb-3 pt-1 transition-shadow duration-200 motion-reduce:transition-none ${stuck ? WALL_STUCK_CLASS : ''}`} style={STICKY}>
          <WallChipRow category={category} onSelect={setCategory} label={tr('分类', 'Categories')} />
          <div className="mt-2">
            {listing ? (
              <OpenSwitch open={open} onChange={setOpen} />
            ) : (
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
                      className={`min-h-8 flex-1 rounded-full text-[14px] transition-[background-color,color,box-shadow] duration-200 motion-reduce:transition-none ${
                        selected ? 'bg-white font-medium text-stone-900 shadow-[0_1px_3px_rgba(0,0,0,0.08)]' : 'text-stone-600 active:text-stone-900'
                      }`}
                    >
                      {value === 'latest' ? tr('最新', 'Latest') : tr('热门', 'Popular')}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
        {category ? <SafetyBanner key={category} category={category} /> : null}
        <div className="mb-3 overflow-hidden rounded-xl empty:hidden">
          <OfflineBanner offline={!online && ids.length > 0} error={list.error && ids.length > 0 ? list.error : null} onRetry={() => void useWallStore.getState().loadList(feedKey, 'refresh')} />
        </div>
        {body}
      </main>

      <button
        type="button"
        onClick={() => navigate(wallNewPath(category))}
        onFocus={fabAway.show}
        className={`wall-fab fixed z-20 flex items-center gap-2 rounded-full bg-brand-700 pl-4 pr-5 text-[15px] font-medium text-white shadow-[0_6px_20px_rgba(91,42,134,0.35)] transition-transform duration-200 active:scale-95 motion-reduce:transition-none motion-reduce:active:scale-100 ${
          fabAway.away ? 'max-[919px]:translate-y-[calc(100%+40px)]' : ''
        }`}
        style={FAB}
      >
        <PenIcon />
        {tr('发帖', 'Post')}
      </button>

      <MomentsLiveRegion />

      {sheet?.kind === 'rules' ? <WallRulesSheet onClose={closeRules} /> : null}
      {menu ? <ActionSheet title={menu.title} options={menu.options} onClose={() => setSheet(null)} /> : null}
      {sheet?.kind === 'delete' ? (
        <ActionSheet
          title={tr('删除这条帖子？删除后无法恢复。', "Delete this post? This can't be undone.")}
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
