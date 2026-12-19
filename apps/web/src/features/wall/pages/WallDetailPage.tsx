import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useParams, useSearchParams } from 'react-router-dom';
import { WALL_CATEGORY_LABELS, WALL_COMMENT_MAX, normalizeWallText, type WallComment } from '@utmmsc/shared';
import { useTr } from '../../../shared/i18n/locale';
import { ActionSheet, type ActionSheetOption } from '../../../shared/ui/ActionSheet';
import { useStatusBarColor } from '../../../shared/ui/useStatusBarColor';
import { WxSpinner } from '../../../shared/ui/WxSpinner';
import { MomentsLiveRegion } from '../../moments/announce';
import { CommentBarHost } from '../../moments/comment/CommentBarHost';
import { useCommentBar, type CommentBarFeature, type CommentTarget } from '../../moments/comment/useCommentBar';
import { BarButton, WALL_BAR_HEIGHT, WALL_ROOT, WallMessage, WallTopBar } from '../components/WallChrome';
import { WallCard, WallStatus } from '../components/WallCard';
import { useWallMediaRenewal } from '../components/WallMedia';
import { WallCommentRow, type WallReplyRequest } from '../components/WallCommentRow';
import { WallHideSheet, WallMuteSheet, WallReportSheet, type WallTarget } from '../components/WallSheets';
import { MoreIcon } from '../components/icons';
import { OpTag, voiceName } from '../components/Voice';
import { wallPostMenu, type WallPostMenuHandlers } from '../components/postMenu';
import { wallCommentActions } from '../commentActions';
import { WALL_HOME_PATH, WALL_MINE_PATH, WALL_NOTICES_PATH, WALL_SEARCH_PATH, readWallLinkState } from '../model';
import { backAfterSheet, useWallBack } from '../navigation';
import { onWallPush } from '../pushEvents';
import { commentsSigned } from '../state/wallModel';
import { isMuted, useWallCommentViews, useWallPost, useWallStore } from '../state/wallStore';
import { WALL_PAPER } from '../theme';

/* The comment bar, borrowed from 好友动态 */
/* 从好友动态借用的评论栏 */

/** Keeps focus in the bar while 匿名 / 实名 is pressed, so the keyboard stays up. */
/** 按下「匿名 / 实名」时让焦点留在评论栏中，键盘因此不会收起。 */
function keepFocus(event: { preventDefault(): void }) {
  event.preventDefault();
}

/**
 * 匿名 / 实名 above the comment field. It starts from the category's default (anonymous in 表白, 树洞 and 求助, signed
 * elsewhere) and goes back to it after every comment and whenever the bar closes (bindWallSignedToCommentBar). On the
 * viewer's own post there is no choice: 以楼主身份回复, or 以楼主身份回复（实名） on a signed post.
 * 评论输入框上方的「匿名 / 实名」。默认为分类的默认身份（表白、树洞和求助为匿名，其他为实名），每条评论之后、以及每次评论栏关闭时
 * （bindWallSignedToCommentBar）都恢复为默认。在查看者自己的帖子下没有选择：显示「以楼主身份回复」，实名帖为「以楼主身份回复（实名）」。
 */
function VoiceToggle({ postId }: { postId: string }) {
  const tr = useTr();
  const isMine = useWallStore((s) => s.posts[postId]?.isMine ?? false);
  const signed = useWallStore((s) => commentsSigned(s, postId));
  if (isMine) {
    return (
      <span className="flex shrink-0 items-center gap-1.5 text-brand-700">
        <OpTag />
        {signed ? tr('以楼主身份回复（实名）', 'Replying as OP (signed)') : tr('以楼主身份回复', 'Replying as OP')}
      </span>
    );
  }
  return (
    <>
      <span role="radiogroup" aria-label={tr('评论身份', 'Comment as')} className="flex shrink-0 rounded-full bg-black/[0.05] p-0.5">
        {[false, true].map((value) => {
          const checked = signed === value;
          return (
            <button
              key={String(value)}
              type="button"
              role="radio"
              aria-checked={checked}
              onPointerDown={keepFocus}
              onMouseDown={keepFocus}
              onClick={() => useWallStore.getState().setSigned(postId, value)}
              className={`min-h-8 rounded-full px-3 text-[13px] transition-colors duration-150 motion-reduce:transition-none ${
                checked ? (value ? 'bg-amber-500 font-medium text-white' : 'bg-white font-medium text-stone-900 shadow-sm') : 'text-stone-600'
              }`}
            >
              {value ? tr('实名', 'Signed') : tr('匿名', 'Anonymous')}
            </button>
          );
        })}
      </span>
      {signed ? <span className="min-w-0 truncate text-[12px] text-amber-700">{tr('将显示你的名字和头像', 'Shows your name and photo')}</span> : null}
    </>
  );
}

/** 表白墙's use of the shared comment bar: wall limits and text rules, alias placeholders, 匿名 / 实名, the wall store. */
/** 表白墙对共用评论栏的使用：表白墙的字数和文字规则、化名占位文字、「匿名 / 实名」，以及表白墙 store。 */
const WALL_COMMENT_FEATURE: CommentBarFeature = {
  draftScope: 'wall',
  maxLength: WALL_COMMENT_MAX,
  normalize: normalizeWallText,
  placeholder: (target, tr) => {
    if (target.replyTo) return tr(`回复 ${target.replyTo.person.displayName}`, `Reply to ${target.replyTo.person.displayName}`);
    const post = useWallStore.getState().posts[target.postId];
    if (!post?.isMine) return tr('说点什么…', 'Say something…');
    return post.anonymous ? tr('以楼主身份回复', 'Reply as OP') : tr('以楼主身份回复（实名）', 'Reply as OP (signed)');
  },
  send: (target, text) => useWallStore.getState().sendComment({ postId: target.postId, text, replyToCommentId: target.replyTo?.commentId ?? null }) !== '',
  accessory: (target) => <VoiceToggle postId={target.postId} />,
};

/**
 * A reply target for the bar. The person is only a label: the comment's id and the name it shows under, so an
 * anonymous commenter's member id never enters the bar.
 * 评论栏的回复对象。person 只是一个标签：评论的 id 和它显示的称呼，因此匿名评论者的成员 id 从不进入评论栏。
 */
function replyTarget(postId: string, request: WallReplyRequest, anchor: () => HTMLElement | null): CommentTarget {
  return { postId, clubWide: false, replyTo: { commentId: request.commentId, person: { id: request.commentId, displayName: request.name, avatarKey: null } }, anchor };
}

/* The page */
/* 页面 */

type Sheet =
  | { kind: 'post' }
  | { kind: 'deletePost' }
  | { kind: 'comment'; comment: WallComment }
  | { kind: 'deleteComment'; comment: WallComment }
  | { kind: 'report' | 'hide' | 'mute'; target: WallTarget };

function DetailScreen({ postId }: { postId: string }) {
  const tr = useTr();
  const location = useLocation();
  const [params] = useSearchParams();
  const flashId = params.get('comment');
  const post = useWallPost(postId);
  const detail = useWallStore((s) => s.details[postId]);
  const viewer = useWallStore((s) => s.viewer);
  const resets = useWallStore((s) => s.resets);
  const views = useWallCommentViews(postId);
  // What the next comment goes out as, so the entry pill never says 匿名 while 实名 is chosen.
  // 下一条评论将以什么身份发出，入口处因此不会在已选「实名」时显示「匿名」。
  const signedNext = useWallStore((s) => commentsSigned(s, postId));
  const bar = useCommentBar();
  const from = readWallLinkState(location.state);
  const goBack = useWallBack(from === 'mine' ? WALL_MINE_PATH : from === 'notices' ? WALL_NOTICES_PATH : from === 'search' ? WALL_SEARCH_PATH : WALL_HOME_PATH);
  const backLabel =
    from === 'mine' ? tr('我的帖子', 'My posts') : from === 'notices' ? tr('消息', 'Notifications') : from === 'search' ? tr('搜索', 'Search') : tr('表白墙', 'Wall');
  const [sheet, setSheet] = useState<Sheet | null>(null);
  // Set once the post was deleted or hidden here, so the page leaves without flashing 这条帖子不存在或已被隐藏.
  // 在本页删除或隐藏这条帖子后设置，页面离开时不会闪现「这条帖子不存在或已被隐藏」。
  const [leaving, setLeaving] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);
  useStatusBarColor(WALL_PAPER);
  useWallMediaRenewal();

  // Again after the store dropped the detail (a role change), so the page never spins on a dropped answer.
  // store 丢弃详情之后（身份改变）再次加载，页面因此不会因为一个已被丢弃的回复一直转圈。
  useEffect(() => {
    void useWallStore.getState().loadDetail(postId);
    return onWallPush((pushed) => {
      if (pushed === postId) void useWallStore.getState().loadDetail(postId, 'refresh');
    });
  }, [postId, resets]);

  // A link naming a comment this copy lacks (it arrived after the copy was loaded) loads the post again.
  // 链接指向的评论不在当前副本中（在副本加载之后才到达）时，重新加载这条帖子。
  const ready = detail?.status === 'ready';
  const hasFlash = !flashId || views.some((view) => view.type === 'server' && view.comment.id === flashId);
  useEffect(() => {
    if (ready && !hasFlash) void useWallStore.getState().loadDetail(postId, 'refresh');
    // Only when the link or the readiness changes; a missing comment that stays missing is not fetched again and again.
    // 只在链接或就绪状态变化时检查；一直缺少的评论不会被反复请求。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, flashId, location.key]);

  const muted = isMuted(viewer, Date.now());
  const interactive = !!post && post.canInteract && (post.status === undefined || post.status === 'published');
  // The viewer may comment here now: what 回复, by tap or from ···, needs.
  // 查看者现在可以在这里评论：轻触或从「···」进行「回复」都需要这一点。
  const canReply = interactive && !muted;

  const openComment = useCallback(() => {
    bar.open({ postId, clubWide: false, replyTo: null, anchor: () => cardRef.current });
  }, [bar, postId]);

  const openReply = useCallback(
    (request: WallReplyRequest, anchor: HTMLElement | null) => {
      if (muted) return;
      bar.open(replyTarget(postId, request, () => anchor ?? document.getElementById(`wall-comment-${request.commentId}`)));
    },
    [bar, muted, postId],
  );

  const onMenu = useCallback((comment: WallComment) => setSheet({ kind: 'comment', comment }), []);

  const handlers: WallPostMenuHandlers = {
    resolve: (current, resolved) => void useWallStore.getState().resolvePost(current.id, resolved),
    bump: (current) => void useWallStore.getState().bumpPost(current.id),
    report: (target) => setSheet({ kind: 'report', target }),
    remove: () => setSheet({ kind: 'deletePost' }),
    pin: (current, pinned) => void useWallStore.getState().pinPost(current.id, pinned),
    hide: (target) => setSheet({ kind: 'hide', target }),
    mute: (target) => setSheet({ kind: 'mute', target }),
  };

  /**
   * The ··· menu of a stored comment, from wallCommentActions: a hidden comment (only its author and moderators get
   * one) offers no 回复 or 投诉, and a moderator 恢复 in place of 隐藏.
   * 已保存评论的「···」菜单，来自 wallCommentActions：被隐藏的评论（只有作者和管理员会收到）不提供「回复」或「投诉」，管理员看到的是
   * 「恢复」而不是「隐藏」。
   */
  function commentActions(comment: WallComment): ActionSheetOption[] {
    const target: WallTarget = { targetType: 'comment', targetId: comment.id, postId };
    return wallCommentActions(comment, canReply).map((action): ActionSheetOption => {
      switch (action) {
        case 'reply':
          return {
            label: tr('回复', 'Reply'),
            onSelect: () => openReply({ commentId: comment.id, name: voiceName(comment.voice, tr) }, document.getElementById(`wall-comment-${comment.id}`)),
          };
        case 'report':
          return { label: tr('投诉', 'Report'), onSelect: () => setSheet({ kind: 'report', target }) };
        case 'delete':
          return { label: tr('删除', 'Delete'), danger: true, onSelect: () => setSheet({ kind: 'deleteComment', comment }) };
        case 'restore':
          return { label: tr('恢复（管理员）', 'Restore (moderator)'), onSelect: () => void useWallStore.getState().restoreComment(postId, comment.id) };
        case 'hide':
          return { label: tr('隐藏（管理员）', 'Hide (moderator)'), danger: true, onSelect: () => setSheet({ kind: 'hide', target }) };
        case 'mute':
          return { label: tr('禁言作者', 'Mute the author'), danger: true, onSelect: () => setSheet({ kind: 'mute', target }) };
      }
    });
  }

  async function deleteOwn() {
    setLeaving(true);
    const ok = await useWallStore.getState().deletePost(postId);
    if (ok) backAfterSheet(goBack);
    else setLeaving(false);
  }

  const menu = post && !leaving ? wallPostMenu(post, tr, Date.now(), handlers) : null;
  const hasMenu = !!menu && (menu.options.length > 0 || !!menu.title);
  const unavailable = detail?.status === 'unavailable' || (!post && detail?.status === 'ready');

  let body;
  if (leaving) {
    body = null;
  } else if (post) {
    const mineNotLive = post.isMine && post.status !== undefined && post.status !== 'published';
    body = (
      <>
        {mineNotLive ? (
          <div className="mb-3 rounded-xl bg-white/70 px-4 pt-3">
            <WallStatus post={post} />
          </div>
        ) : null}
        <div ref={cardRef}>
          <WallCard post={post} variant="detail" />
        </div>
        {post.author && !post.isMine ? (
          <div className="mt-3 px-1">
            <Link
              to={`/directory/${encodeURIComponent(post.author.id)}`}
              className="flex min-h-11 w-full items-center justify-center rounded-full bg-white text-[15px] font-medium text-brand-700 shadow-[0_1px_2px_rgba(0,0,0,0.05)] active:bg-stone-50"
            >
              {tr('联系TA', 'Contact')}
            </Link>
            <p className="mt-1.5 text-center text-[12px] leading-4 text-stone-500">{tr('加好友后就可以私信', 'Add them as a friend to message them')}</p>
          </div>
        ) : null}
        <section aria-label={tr('评论', 'Comments')} className="mt-5">
          <h2 className="mb-2 px-2 text-[14px] font-medium text-stone-600">
            {tr('评论', 'Comments')} <span className="tabular-nums">{post.commentCount > 0 ? post.commentCount : ''}</span>
          </h2>
          {views.length > 0 ? (
            <ul className="divide-y-[0.5px] divide-black/[0.06] overflow-hidden rounded-[14px] bg-white shadow-[0_1px_2px_rgba(42,16,68,0.05)]">
              {views.map((view) => (
                <li key={view.key}>
                  <WallCommentRow
                    view={view}
                    post={{ id: post.id, canInteract: canReply }}
                    flash={view.type === 'server' && view.comment.id === flashId}
                    onReply={openReply}
                    // No ··· on a comment whose menu would be empty.
                    // 菜单为空的评论不显示「···」。
                    onMenu={view.type === 'server' && wallCommentActions(view.comment, canReply).length > 0 ? onMenu : undefined}
                  />
                </li>
              ))}
            </ul>
          ) : detail?.status === 'ready' ? (
            <p className="rounded-[14px] bg-white/70 px-4 py-6 text-center text-[14px] text-stone-500">
              {interactive ? tr('还没有评论，说点什么吧', 'No comments yet. Say something') : tr('还没有评论', 'No comments yet')}
            </p>
          ) : (
            <div className="flex justify-center py-8">
              <WxSpinner />
            </div>
          )}
          {detail?.error && detail.status === 'ready' ? (
            <button type="button" onClick={() => void useWallStore.getState().loadDetail(postId, 'refresh')} className="mt-3 block w-full rounded-xl bg-white/70 px-4 py-3 text-left text-[14px] text-stone-700">
              {detail.error} <span className="text-wx-link">{tr('重试', 'Retry')}</span>
            </button>
          ) : null}
        </section>
      </>
    );
  } else if (unavailable) {
    body = (
      <WallMessage title={tr('这条帖子不存在或已被隐藏', "This post doesn't exist or has been hidden")} action={tr('返回', 'Go back')} onAction={goBack} />
    );
  } else if (detail?.status === 'error') {
    body = <WallMessage title={tr('加载失败', "Couldn't load")} hint={detail.error} action={tr('重试', 'Retry')} onAction={() => void useWallStore.getState().loadDetail(postId, 'refresh')} />;
  } else {
    body = (
      <div className="flex justify-center py-16">
        <WxSpinner />
      </div>
    );
  }

  const showEntry = !!post && interactive && !leaving && bar.target === null;

  return (
    <div className="min-h-[100dvh]" style={WALL_ROOT}>
      <WallTopBar
        title={post ? tr(WALL_CATEGORY_LABELS[post.category].name.zh, WALL_CATEGORY_LABELS[post.category].name.en) : tr('帖子', 'Post')}
        backLabel={backLabel}
        onBack={goBack}
        trailing={
          hasMenu ? (
            <BarButton label={tr('更多操作', 'More actions')} onClick={() => setSheet({ kind: 'post' })}>
              <MoreIcon />
            </BarButton>
          ) : null
        }
      />
      <main className="mx-auto max-w-[640px] px-3 pt-4">
        {body}
        {/* Room for the entry bar, or the comment bar and the keyboard while open. */}
        {/* 为底部输入条留出空间；评论栏打开时为它和键盘留出空间。 */}
        <div aria-hidden style={{ height: `calc(${bar.inset > 0 ? bar.inset : interactive ? 72 : 24}px + var(--safe-bottom))` }} />
      </main>

      {showEntry ? (
        <div className="fixed inset-x-0 bottom-0 z-20 border-t-[0.5px] border-black/[0.06] backdrop-blur-md" style={{ backgroundColor: 'rgba(247, 244, 238, 0.94)', paddingBottom: 'var(--safe-bottom)', paddingLeft: 'var(--safe-left)', paddingRight: 'var(--safe-right)' }}>
          <div className="mx-auto flex max-w-[640px] items-center gap-2 px-3 py-2">
            {muted ? (
              <p className="min-h-10 flex-1 rounded-full bg-white/70 px-4 py-2.5 text-[14px] text-stone-500">{tr('你已被禁言，暂时不能评论或心动', "You're muted and can't comment or like for now")}</p>
            ) : (
              <button
                type="button"
                onClick={openComment}
                className="flex min-h-10 min-w-0 flex-1 items-center gap-2 rounded-full bg-white px-4 text-left text-[15px] text-stone-500 shadow-[0_1px_2px_rgba(0,0,0,0.05)] active:bg-stone-50"
              >
                <span className={`shrink-0 rounded-full px-2 py-0.5 text-[12px] ${signedNext ? 'bg-amber-500 font-medium text-white' : 'bg-black/[0.05] text-stone-600'}`}>
                  {post?.isMine ? tr('楼主', 'OP') : signedNext ? tr('实名', 'Signed') : tr('匿名', 'Anonymous')}
                </span>
                <span className="truncate">
                  {post?.isMine ? (post.anonymous ? tr('以楼主身份回复', 'Reply as OP') : tr('以楼主身份回复（实名）', 'Reply as OP (signed)')) : tr('说点什么…', 'Say something…')}
                </span>
              </button>
            )}
          </div>
        </div>
      ) : null}

      <CommentBarHost headerHeight={WALL_BAR_HEIGHT} feature={WALL_COMMENT_FEATURE} />
      <MomentsLiveRegion />

      {sheet?.kind === 'post' && menu ? <ActionSheet title={menu.title} options={menu.options} onClose={() => setSheet(null)} /> : null}
      {sheet?.kind === 'deletePost' ? (
        <ActionSheet
          title={tr('删除这条帖子？删除后无法恢复。', "Delete this post? This can't be undone.")}
          options={[{ label: tr('删除', 'Delete'), danger: true, onSelect: () => void deleteOwn() }]}
          onClose={() => setSheet(null)}
        />
      ) : null}
      {sheet?.kind === 'comment' ? <ActionSheet options={commentActions(sheet.comment)} onClose={() => setSheet(null)} /> : null}
      {sheet?.kind === 'deleteComment' ? (
        <ActionSheet
          title={tr('删除这条评论？', 'Delete this comment?')}
          options={[{ label: tr('删除', 'Delete'), danger: true, onSelect: () => void useWallStore.getState().deleteComment(postId, sheet.comment.id) }]}
          onClose={() => setSheet(null)}
        />
      ) : null}
      {sheet?.kind === 'report' ? <WallReportSheet target={sheet.target} onClose={() => setSheet(null)} /> : null}
      {sheet?.kind === 'hide' ? (
        <WallHideSheet
          target={sheet.target}
          onClose={() => setSheet(null)}
          onHidden={
            sheet.target.targetType === 'post'
              ? () => {
                  setLeaving(true);
                  backAfterSheet(goBack);
                }
              : undefined
          }
        />
      ) : null}
      {sheet?.kind === 'mute' ? <WallMuteSheet target={sheet.target} onClose={() => setSheet(null)} /> : null}
    </div>
  );
}

/** /discover/wall/:id, a fresh screen per post so nothing of the last one lingers. */
/** /discover/wall/:id，每条帖子一个新的页面实例，上一条的内容不会残留。 */
export function WallDetailPage() {
  const { id = '' } = useParams();
  return <DetailScreen key={id} postId={id} />;
}
