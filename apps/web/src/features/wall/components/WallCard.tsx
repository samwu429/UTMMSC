import { memo, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { WallPost } from '@utmmsc/shared';
import { useTr } from '../../../shared/i18n/locale';
import { formatPostTime } from '../../profile/format';
import { wallPostPath, type WallLinkState } from '../model';
import { wallThemeColors } from '../theme';
import { HeartButton } from './HeartButton';
import { CommentIcon, MoreIcon, PinIcon } from './icons';

export interface WallCardProps {
  post: WallPost;
  /**
   * feed: clamped body linking to the post, with 心动 and the comment count. mine: the same with the review status.
   * detail: the whole body, larger, no link, with a larger 心动.
   * feed：正文截断并链接到帖子，带心动和评论数。mine：同上，另加审核状态。detail：完整正文，字号更大，没有链接，心动按钮更大。
   */
  variant: 'feed' | 'mine' | 'detail';
  /** Fading out after 删除. */
  /** 删除后正在淡出。 */
  deleting?: boolean;
  /** The ··· button; absent when there is nothing to offer. */
  /** 「···」按钮；没有可用操作时不显示。 */
  onMore?: (post: WallPost) => void;
}

/** Bodies longer than this many lines are clamped in lists, with 展开. */
/** 列表中超过这么多行的正文会被截断，并显示「展开」。 */
const CLAMP_LINES = 8;

/**
 * 审核中 / 未通过 / 已隐藏 / 已上墙 with the moderator's reason, for 我的表白 and the author's detail page. A hide that
 * reports did by themselves says so instead, never naming a moderator who did not act.
 * 「审核中 / 未通过 / 已隐藏 / 已上墙」及管理员的理由，用于「我的表白」和作者看到的详情页。因投诉自动隐藏时如实说明，绝不说成是管理员的操作。
 */
export function WallStatus({ post }: { post: WallPost }) {
  const tr = useTr();
  const status = post.status ?? 'published';
  const reason = post.moderation?.reason?.trim() || null;
  let chip: ReactNode;
  let note: string | null = null;
  if (status === 'pending') {
    chip = <span className="rounded-full bg-amber-100 px-2 py-0.5 text-amber-800">{tr('审核中', 'In review')}</span>;
    note =
      post.holdReason === 'contact'
        ? tr('含有联系方式，需要管理员审核后才会上墙', 'It includes contact details, so a moderator reviews it before it goes up')
        : tr('管理员审核通过后就会上墙', 'It goes up once a moderator approves it');
  } else if (status === 'rejected') {
    chip = <span className="rounded-full bg-red-50 px-2 py-0.5 text-red-700">{tr('未通过', 'Not approved')}</span>;
    note = reason;
  } else if (status === 'hidden') {
    chip = <span className="rounded-full bg-stone-200 px-2 py-0.5 text-stone-700">{tr('已隐藏', 'Hidden')}</span>;
    note = post.moderation?.auto ? tr('因多人投诉已自动隐藏，等待管理员处理', 'Hidden automatically after several reports, waiting for a moderator') : reason;
  } else {
    chip = <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-emerald-700">{tr('已上墙', 'On the wall')}</span>;
  }
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2 text-[12px] leading-5">
      {chip}
      {note ? <span className="min-w-0 flex-1 text-stone-600">{note}</span> : null}
    </div>
  );
}

/**
 * One confession: a paper card in its theme colour with the optional 致 line, the body, and a footer with the time,
 * 心动 and the comment count. Nothing on it says who wrote it, and it has no avatar or profile link at all; the
 * author's own card differs only by the status chip in 我的表白.
 * 一条表白：主题色的纸质卡片，带可选的「致」一行、正文，以及包含时间、心动和评论数的底栏。卡片上没有任何内容说明作者是谁，也完全没有
 * 头像或资料链接；作者自己的卡片只在「我的表白」中多一个状态标签。
 */
export const WallCard = memo(function WallCard({ post, variant, deleting = false, onMore }: WallCardProps) {
  const tr = useTr();
  const colors = wallThemeColors(post.theme);
  const detail = variant === 'detail';
  const bodyRef = useRef<HTMLParagraphElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [overflows, setOverflows] = useState(false);
  const linkState: WallLinkState = { from: variant === 'mine' ? 'mine' : 'wall' };

  useLayoutEffect(() => {
    const element = bodyRef.current;
    if (!element || detail || expanded) return;
    setOverflows(element.scrollHeight > element.clientHeight + 1);
  }, [post.body, detail, expanded]);

  const toLine = post.to ? (
    <p className="mb-2 text-[13px] leading-5 tracking-[0.08em]" style={{ color: colors.accent }}>
      <span aria-hidden>{tr('致', 'To')}&nbsp;&nbsp;</span>
      <span className="sr-only">{tr('致', 'To')} </span>
      {post.to}
    </p>
  ) : null;

  const body = (
    <p
      ref={bodyRef}
      className={`whitespace-pre-wrap [overflow-wrap:anywhere] ${detail ? 'text-[17px] leading-[1.75]' : 'text-[16px] leading-[1.7]'}`}
      style={!detail && !expanded ? { display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: CLAMP_LINES, overflow: 'hidden' } : undefined}
    >
      {post.body}
    </p>
  );

  const interactive = post.canInteract && (post.status === undefined || post.status === 'published');
  // A post that never reached the wall (审核中, 未通过) has no likes or comments to show.
  // 从未上墙的表白（审核中、未通过）没有心动和评论可显示。
  const offWall = post.status === 'pending' || post.status === 'rejected';

  return (
    <article
      aria-label={post.to ? tr(`表白，致 ${post.to}`, `Confession to ${post.to}`) : tr('表白', 'Confession')}
      className={`relative overflow-hidden rounded-[14px] shadow-[0_1px_2px_rgba(42,16,68,0.06),0_4px_16px_rgba(42,16,68,0.05)] transition-[opacity,transform] duration-200 motion-reduce:transition-none ${
        deleting ? 'scale-[0.98] opacity-0' : 'opacity-100'
      }`}
      style={{ backgroundColor: colors.bg, color: colors.text }}
    >
      <div className={detail ? 'px-5 pb-2 pt-5' : 'px-5 pb-1 pt-4'}>
        {variant === 'mine' ? <WallStatus post={post} /> : null}
        {post.pinned ? (
          <p className="mb-2 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium leading-4" style={{ backgroundColor: colors.line, color: colors.accent }}>
            <PinIcon />
            {tr('置顶', 'Pinned')}
          </p>
        ) : null}
        {detail ? (
          <>
            {toLine}
            {body}
          </>
        ) : (
          <Link to={wallPostPath(post.id)} state={linkState} className="-mx-2 block rounded-lg px-2 py-1 active:bg-black/[0.04]">
            {toLine}
            {body}
          </Link>
        )}
        {!detail && overflows && !expanded ? (
          <button type="button" onClick={() => setExpanded(true)} className="-ml-1 min-h-9 px-1 text-[14px] font-medium" style={{ color: colors.accent }}>
            {tr('展开', 'More')}
          </button>
        ) : null}
      </div>
      <footer className="flex items-center gap-1 border-t-[0.5px] px-3 py-0.5 text-[13px]" style={{ borderColor: colors.line }}>
        <time dateTime={post.createdAt} className="min-w-0 flex-1 truncate px-2 opacity-70">
          {formatPostTime(post.createdAt)}
        </time>
        {offWall ? null : detail ? (
          <HeartButton postId={post.id} accent={colors.accent} interactive={interactive} size="big" />
        ) : (
          <>
            <HeartButton postId={post.id} accent={colors.accent} interactive={interactive} />
            <Link
              to={wallPostPath(post.id)}
              state={linkState}
              aria-label={tr(`${post.commentCount} 条评论`, `${post.commentCount} comments`)}
              className="flex min-h-11 items-center gap-1.5 rounded-full px-2 active:bg-black/5"
            >
              <CommentIcon className="h-5 w-5" />
              <span aria-hidden className="tabular-nums">
                {post.commentCount > 0 ? post.commentCount : tr('评论', 'Reply')}
              </span>
            </Link>
          </>
        )}
        {onMore ? (
          <button
            type="button"
            onClick={() => onMore(post)}
            aria-label={tr('更多操作', 'More actions')}
            aria-haspopup="dialog"
            className="flex h-11 w-11 items-center justify-center rounded-full opacity-70 active:bg-black/5"
          >
            <MoreIcon className="h-5 w-5" />
          </button>
        ) : null}
      </footer>
    </article>
  );
});
