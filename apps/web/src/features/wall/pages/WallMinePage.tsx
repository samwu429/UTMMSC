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
import { useWallMediaRenewal } from '../components/WallMedia';
import { LockIcon } from '../components/icons';
import { wallPostMenu, type WallPostMenuHandlers } from '../components/postMenu';
import { WALL_HOME_PATH, wallNewPath } from '../model';
import { useWallBack, useWallScroll } from '../navigation';
import { useWallList, useWallStore } from '../state/wallStore';
import { WALL_PAPER } from '../theme';

type Sheet = { kind: 'actions'; post: WallPost } | { kind: 'delete'; post: WallPost };

/**
 * 我的帖子: the viewer's own posts in every state, each with its chip (审核中 with the reasons it waits, 未通过 with
 * the reason, 已隐藏 with the reason, 已上墙) and its ··· menu: 标记为已出 / 重新开放, 擦亮 (or how many days until it
 * can be), and 删除. Only the viewer sees this page; nothing on it is shown to anyone else.
 * 我的帖子：查看者自己的所有帖子，每条带有状态标签（审核中及等待原因、未通过及理由、已隐藏及理由、已上墙）和「···」菜单：
 * 「标记为已出 / 重新开放」「擦亮」（或还要几天才能擦亮）和「删除」。只有查看者本人能看到这个页面；上面的内容不会显示给任何其他人。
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
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLElement>(null);
  useStatusBarColor(WALL_PAPER);
  useWallScroll('wall:mine', list.status === 'ready' || list.ids.length > 0);

  // Again after the store dropped the list (a role change), so the page never waits on a dropped answer.
  // store 丢弃列表之后（身份改变）再次加载，页面因此不会一直等待一个已被丢弃的回复。
  useEffect(() => {
    void useWallStore.getState().loadList('mine');
  }, [resets]);

  // 我的帖子 brings its own media token with each load and pull to refresh; this renews it when the page comes back to
  // the front, or is left open, past its expiry.
  // 「我的帖子」每次加载和下拉刷新都自带媒体令牌；这里在页面回到前台或一直开着、令牌快过期时更新它。
  useWallMediaRenewal();

  const refresh = useCallback(() => useWallStore.getState().loadList('mine', 'refresh'), []);
  const { refreshing } = usePullToRefresh({ rootRef, contentRef, enabled: sheet === null, onRefresh: refresh });

  // Only the author's own entries: this page never offers 投诉 or moderation, even to a moderator.
  // 只有作者本人的操作：这个页面从不提供「投诉」或管理操作，管理员也一样。
  const handlers: WallPostMenuHandlers = {
    resolve: (post, resolved) => void useWallStore.getState().resolvePost(post.id, resolved),
    bump: (post) => void useWallStore.getState().bumpPost(post.id),
    report: () => undefined,
    remove: (post) => setSheet({ kind: 'delete', post }),
    pin: () => undefined,
    hide: () => undefined,
    mute: () => undefined,
  };
  const menuFor = (post: WallPost) => wallPostMenu({ ...post, canReport: false, canModerate: false }, tr, Date.now(), handlers);

  let body;
  if (list.ids.length > 0) {
    body = (
      <>
        <ul className="space-y-3">
          {list.ids.map((id) => {
            const post = posts[id];
            if (!post) return null;
            const menu = menuFor(post);
            return (
              <li key={id}>
                <WallCard
                  post={post}
                  variant="mine"
                  deleting={!!deleting[id]}
                  onMore={menu.options.length > 0 || menu.title ? (target) => setSheet({ kind: 'actions', post: target }) : undefined}
                />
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
        title={tr('你还没有发过帖子', "You haven't posted yet")}
        hint={tr('发过的帖子会出现在这里，只有你自己能看到这一页', 'Your posts show up here. Only you can see this page.')}
        action={tr('发帖', 'Post')}
        onAction={() => navigate(wallNewPath())}
      />
    );
  } else {
    body = <WallSkeleton />;
  }

  const menu = sheet?.kind === 'actions' ? menuFor(posts[sheet.post.id] ?? sheet.post) : null;

  return (
    <div ref={rootRef} className="min-h-[100dvh]" style={WALL_ROOT}>
      <WallTopBar title={tr('我的帖子', 'My posts')} backLabel={tr('表白墙', 'Wall')} onBack={goBack} />
      <PullIndicator refreshing={refreshing} hidden={sheet !== null} />
      <main ref={contentRef} className="mx-auto max-w-[640px] px-3 pt-3" style={{ paddingBottom: 'calc(32px + var(--safe-bottom))' }}>
        <p className="mb-3 flex items-center gap-2 px-2 text-[13px] leading-5 text-stone-600">
          <LockIcon className="h-4 w-4 shrink-0 text-brand-700" />
          {tr('只有你能看到这一页。墙上的匿名帖不会显示是谁写的。', 'Only you can see this page. Anonymous posts on the wall never show who wrote them.')}
        </p>
        <div className="mb-3 overflow-hidden rounded-xl empty:hidden">
          <OfflineBanner offline={!online && list.ids.length > 0} error={list.error && list.ids.length > 0 ? list.error : null} onRetry={() => void refresh()} />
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
    </div>
  );
}
