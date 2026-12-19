import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { WALL_SEARCH_MAX, WALL_SEARCH_MIN, wallLine, wallTextLength, type WallCategory, type WallPost } from '@utmmsc/shared';
import { useTr } from '../../../shared/i18n/locale';
import { ActionSheet } from '../../../shared/ui/ActionSheet';
import { useStatusBarColor } from '../../../shared/ui/useStatusBarColor';
import { highlightParts } from '../../chat/list/conversations';
import { MomentsLiveRegion } from '../../moments/announce';
import { ListFooter, OfflineBanner } from '../../moments/components/FeedStates';
import { WALL_BAR_HEIGHT, WALL_ROOT, WALL_STUCK_CLASS, WallMessage, WallSkeleton, WallTopBar, useWallStuck } from '../components/WallChrome';
import { WALL_MARK_VAR, WallCard } from '../components/WallCard';
import { useWallMediaRenewal } from '../components/WallMedia';
import { WallChipRow } from '../components/WallChips';
import { WallHideSheet, WallMuteSheet, WallReportSheet, type WallTarget } from '../components/WallSheets';
import { CloseIcon, SearchIcon } from '../components/icons';
import { wallPostMenu, type WallPostMenuHandlers } from '../components/postMenu';
import { WALL_HOME_PATH } from '../model';
import { useWallBack, useWallScroll } from '../navigation';
import { useWallList, useWallStore } from '../state/wallStore';
import { WALL_PAPER } from '../theme';

/** The member stops typing for this long before the search goes out. */
/** 成员停止输入这么久之后才发出搜索。 */
export const WALL_SEARCH_DEBOUNCE_MS = 250;

type Sheet =
  | { kind: 'actions'; post: WallPost }
  | { kind: 'delete'; post: WallPost }
  | { kind: 'report' | 'hide' | 'mute'; target: WallTarget };

const STICKY: CSSProperties = { top: `calc(var(--safe-top) + ${WALL_BAR_HEIGHT}px)`, backgroundColor: WALL_PAPER };

/** The mark's background: the card's own (WallCard sets it for its colour), else the light-paper yellow. */
/** 标记的背景色：取卡片自己的（WallCard 按卡片颜色设置），没有时用浅色纸张上的黄色。 */
const MARK_STYLE: CSSProperties = { backgroundColor: `var(${WALL_MARK_VAR}, rgba(250, 204, 21, 0.45))` };

/** The query's words marked, as the chat search marks them, in a colour each card keeps readable. */
/** 标出搜索词，与聊天搜索的标注方式相同，颜色由每张卡片保证清晰可读。 */
function marker(query: string): (text: string) => ReactNode {
  return (text: string) =>
    highlightParts(text, query).map((part, index) =>
      part.match ? (
        <mark key={index} className="rounded-[3px] text-inherit" style={MARK_STYLE}>
          {part.text}
        </mark>
      ) : (
        <span key={index}>{part.text}</span>
      ),
    );
}

/**
 * 搜索 (/discover/wall/search): the posts on the wall whose title, body, 致 line, course or place contain the words, newest first,
 * in one category or all. It asks once the member pauses for WALL_SEARCH_DEBOUNCE_MS and only from WALL_SEARCH_MIN
 * code points; results are the feed's cards with the words marked, and the page keeps the last search when the
 * member comes back from a post.
 * 搜索（/discover/wall/search）：标题、正文、「致」一行、课程或地点包含搜索词的墙上帖子，最新的在前，可限定分类。成员停顿 WALL_SEARCH_DEBOUNCE_MS
 * 之后、且至少 WALL_SEARCH_MIN 个字时才发出请求；结果是信息流中的卡片，并标出搜索词；从帖子返回时保留上一次的搜索。
 */
export function WallSearchPage() {
  const tr = useTr();
  const goBack = useWallBack(WALL_HOME_PATH);
  const kept = useWallStore((s) => s.searchQuery);
  const [text, setText] = useState(() => kept?.q ?? '');
  const [category, setCategory] = useState<WallCategory | null>(() => kept?.category ?? null);
  const list = useWallList('search');
  const posts = useWallStore((s) => s.posts);
  const deleting = useWallStore((s) => s.deleting);
  const online = useWallStore((s) => s.online);
  const resets = useWallStore((s) => s.resets);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [stickyRef, stuck] = useWallStuck();
  useStatusBarColor(WALL_PAPER);
  useWallMediaRenewal();

  const line = wallLine(text);
  const enough = wallTextLength(line) >= WALL_SEARCH_MIN;
  // The results shown are for the search the store holds, which trails the field by the debounce.
  // 显示的结果属于 store 中保存的搜索，比输入框晚一个防抖间隔。
  const current = kept && enough ? kept : null;
  const shown = list.status === 'ready' || list.ids.length > 0;
  useWallScroll('wall:search', shown);

  useEffect(() => {
    inputRef.current?.focus({ preventScroll: true });
  }, []);

  // Again after the store dropped the results (a role change), so the page never waits on a dropped answer.
  // store 丢弃结果之后（身份改变）再次搜索，页面因此不会一直等待一个已被丢弃的回复。
  useEffect(() => {
    const timer = setTimeout(() => void useWallStore.getState().search(text, category), WALL_SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [text, category, resets]);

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
  const highlight = useCallback((value: string) => marker(current?.q ?? '')(value), [current?.q]);

  let body;
  if (!enough) {
    body = (
      <p className="px-4 pt-10 text-center text-[14px] leading-5 text-stone-500">
        {tr(`输入至少 ${WALL_SEARCH_MIN} 个字`, `Type at least ${WALL_SEARCH_MIN} characters`)}
      </p>
    );
  } else if (current && list.ids.length > 0) {
    body = (
      <>
        <ul className="space-y-3">
          {list.ids.map((id) => {
            const post = posts[id];
            if (!post) return null;
            const more = menuFor(post);
            return (
              <li key={id}>
                <WallCard
                  post={post}
                  variant="feed"
                  from="search"
                  highlight={highlight}
                  deleting={!!deleting[id]}
                  onMore={more.options.length > 0 || more.title ? (target) => setSheet({ kind: 'actions', post: target }) : undefined}
                />
              </li>
            );
          })}
        </ul>
        <ListFooter more={list.more} hasMore={!!list.nextCursor} hasItems onLoadMore={() => void useWallStore.getState().loadMore('search')} />
      </>
    );
  } else if (current && list.status === 'error') {
    body = <WallMessage title={tr('加载失败', "Couldn't load")} hint={list.error} action={tr('重试', 'Retry')} onAction={() => void useWallStore.getState().search(text, category, 'refresh')} />;
  } else if (current && list.status === 'ready') {
    body = <WallMessage title={tr('没有找到相关帖子', 'No posts match')} />;
  } else {
    body = <WallSkeleton />;
  }

  const menu = sheet?.kind === 'actions' ? menuFor(posts[sheet.post.id] ?? sheet.post) : null;

  return (
    <div className="min-h-[100dvh]" style={WALL_ROOT}>
      <WallTopBar title={tr('搜索', 'Search')} backLabel={tr('表白墙', 'Wall')} onBack={goBack} />
      <main className="mx-auto max-w-[640px] px-3" style={{ paddingBottom: 'calc(32px + var(--safe-bottom))' }}>
        <div ref={stickyRef} className={`sticky z-20 -mx-3 px-3 pb-3 pt-3 transition-shadow duration-200 motion-reduce:transition-none ${stuck ? WALL_STUCK_CLASS : ''}`} style={STICKY}>
          {/* The field draws its focus as a ring around its own rounded shape, not the square outline on the input, */}
          {/* and its own clear button in place of WebKit's blue one. */}
          {/* 输入框的焦点以环绕其圆角外形的描边显示，而不是输入框上的方形轮廓；并用自己的清除按钮代替 WebKit 的蓝色按钮。 */}
          <div className="flex min-h-11 items-center gap-2 rounded-xl bg-white pl-3 shadow-[0_1px_2px_rgba(0,0,0,0.05)] focus-within:ring-2 focus-within:ring-brand-700/60">
            <SearchIcon className="h-5 w-5 shrink-0 text-stone-500" />
            <input
              ref={inputRef}
              type="search"
              enterKeyHint="search"
              value={text}
              maxLength={WALL_SEARCH_MAX * 2}
              aria-label={tr('搜索帖子', 'Search posts')}
              placeholder={tr('搜索帖子', 'Search posts')}
              onChange={(event) => setText(event.target.value)}
              className="min-w-0 flex-1 bg-transparent text-[16px] text-stone-900 outline-none placeholder:text-stone-400 focus-visible:outline-none [&::-webkit-search-cancel-button]:hidden"
            />
            {text ? (
              <button
                type="button"
                aria-label={tr('清空', 'Clear')}
                onClick={() => {
                  setText('');
                  inputRef.current?.focus({ preventScroll: true });
                }}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-r-xl text-stone-400 active:text-stone-600"
              >
                <CloseIcon className="h-[18px] w-[18px]" />
              </button>
            ) : (
              <span aria-hidden className="w-1 shrink-0" />
            )}
          </div>
          <div className="mt-3">
            <WallChipRow category={category} onSelect={setCategory} label={tr('分类', 'Categories')} />
          </div>
        </div>
        <div className="mb-3 overflow-hidden rounded-xl empty:hidden">
          <OfflineBanner
            offline={!online && list.ids.length > 0}
            error={current && list.error && list.ids.length > 0 ? list.error : null}
            onRetry={() => void useWallStore.getState().search(text, category, 'refresh')}
          />
        </div>
        {body}
      </main>
      <MomentsLiveRegion />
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
