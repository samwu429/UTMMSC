import { memo, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { wallDetailParts, wallToday, type WallPost } from '@utmmsc/shared';
import { useLocaleStore, useTr } from '../../../shared/i18n/locale';
import { formatPostTime } from '../../profile/format';
import { labelText, wallCardTime, wallDetailsLine, wallHoldsText, wallStampLabel, wallTagLabel } from '../cardText';
import { WALL_AUTO_HIDDEN_NOTE } from '../copy';
import { isWallListing, wallPostPath, type WallLinkState } from '../model';
import { wallThemeColors, type WallThemeColors } from '../theme';
import { HeartButton } from './HeartButton';
import { CommentIcon, MoreIcon, PinIcon } from './icons';
import { VoiceAvatar, VoiceName } from './Voice';
import { WallPhotos } from './WallMedia';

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
  /** Where a tap on the card came from, for the detail page's back label; feed when omitted. */
  /** 点击卡片时的来源，用于详情页的返回文字；省略时为信息流。 */
  from?: WallLinkState['from'];
  /**
   * Marks these words in the 致 line, the title, the details line and the body (the search page). A <mark> it draws
   * reads its colour from the card's --wall-mark, so it stays readable on every card colour.
   * 在「致」一行、标题、信息行和正文中标出这些字（搜索页）。它画出的 <mark> 从卡片的 --wall-mark 读取颜色，在每种卡片颜色上都清晰可读。
   */
  highlight?: (text: string) => ReactNode;
}

/** The custom property a search mark reads its background from. */
/** 搜索标记读取背景色的自定义属性。 */
export const WALL_MARK_VAR = '--wall-mark';

/**
 * The search mark on a card: a warm yellow over the light papers, where the dark text stays as it is, and the card's
 * own light accent, faint, over the dark ink card, where the light text stays readable.
 * 卡片上的搜索标记：浅色纸张上用暖黄色，深色文字保持不变；深色的墨色卡片上用卡片自己的浅色强调色并调淡，浅色文字依然清晰。
 */
export function wallMarkColor(colors: Pick<WallThemeColors, 'bg' | 'accent'>): string {
  const rgb = (hex: string) => {
    const value = /^#([0-9a-f]{6})$/i.exec(hex)?.[1];
    if (!value) return null;
    return [0, 2, 4].map((at) => parseInt(value.slice(at, at + 2), 16)) as [number, number, number];
  };
  const bg = rgb(colors.bg);
  const accent = rgb(colors.accent);
  // Perceived brightness on the 0..255 scale; the ink card is about 40, the papers above 220.
  // 0 到 255 的感知亮度；墨色卡片约为 40，各种纸色都在 220 以上。
  const dark = bg !== null && bg[0] * 0.299 + bg[1] * 0.587 + bg[2] * 0.114 < 128;
  if (dark && accent) return `rgba(${accent[0]}, ${accent[1]}, ${accent[2]}, 0.35)`;
  return 'rgba(250, 204, 21, 0.45)';
}

/** Bodies longer than this many lines are clamped in lists, with 展开. */
/** 列表中超过这么多行的正文会被截断，并显示「展开」。 */
const CLAMP_LINES = 8;
/** A resolved or expired post says less in lists. */
/** 已完成或已过期的帖子在列表中显示得更少。 */
const CLAMP_LINES_DONE = 3;

/**
 * 审核中 / 未通过 / 已隐藏 / 已上墙 with the moderator's reason, for 我的帖子 and the author's detail page. A post
 * waiting for review lists why (含联系方式、图片待审核). A hide that reports did by themselves says so instead, never
 * naming a moderator who did not act.
 * 「审核中 / 未通过 / 已隐藏 / 已上墙」及管理员的理由，用于「我的帖子」和作者看到的详情页。等待审核的帖子列出原因（含联系方式、图片待审核）。
 * 因投诉自动隐藏时如实说明，绝不说成是管理员的操作。
 */
export function WallStatus({ post }: { post: WallPost }) {
  const tr = useTr();
  const status = post.status ?? 'published';
  const reason = post.moderation?.reason?.trim() || null;
  let chip: ReactNode;
  let note: string | null = null;
  if (status === 'pending') {
    chip = <span className="rounded-full bg-amber-100 px-2 py-0.5 text-amber-800">{tr('审核中', 'In review')}</span>;
    const holds = post.holds ?? [];
    note =
      holds.length > 0
        ? tr(`管理员审核通过后就会上墙：${wallHoldsText(holds, 'zh')}`, `It goes up once a moderator approves it: ${wallHoldsText(holds, 'en')}`)
        : tr('管理员审核通过后就会上墙', 'It goes up once a moderator approves it');
  } else if (status === 'rejected') {
    chip = <span className="rounded-full bg-red-50 px-2 py-0.5 text-red-700">{tr('未通过', 'Not approved')}</span>;
    note = reason;
  } else if (status === 'hidden') {
    chip = <span className="rounded-full bg-stone-200 px-2 py-0.5 text-stone-700">{tr('已隐藏', 'Hidden')}</span>;
    note = post.moderation?.auto ? tr(WALL_AUTO_HIDDEN_NOTE.zh, WALL_AUTO_HIDDEN_NOTE.en) : reason;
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
 * One post: a paper card in its colour. On top the category tag (二手 · 出) and, once it is done or past, a stamp
 * (已出, 已过期); a signed post then shows its author, an anonymous one nothing that says who wrote it. Then the 致
 * line, the title, the details line (price, area, dates), the body and the photos, and a footer with the time (擦亮于
 * after a bump), 心动 (not on listings), the comment count and ···.
 * 一条帖子：带颜色的纸质卡片。顶部是分类标记（「二手 · 出」），完成或过期后还有印章（「已出」「已过期」）；实名帖接着显示作者，匿名帖则没有
 * 任何说明作者是谁的内容。然后是「致」一行、标题、信息行（价格、区域、日期）、正文和照片，底栏是时间（擦亮后为「擦亮于」）、心动（信息类没有）、
 * 评论数和「···」。
 */
export const WallCard = memo(function WallCard({ post, variant, deleting = false, onMore, from, highlight }: WallCardProps) {
  const tr = useTr();
  const locale = useLocaleStore((s) => s.locale);
  const colors = wallThemeColors(post.theme);
  const detail = variant === 'detail';
  const bodyRef = useRef<HTMLParagraphElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [overflows, setOverflows] = useState(false);
  const linkState: WallLinkState = { from: from ?? (variant === 'mine' ? 'mine' : 'wall') };
  const done = post.state !== 'open';
  const clamp = done ? CLAMP_LINES_DONE : CLAMP_LINES;
  const mark = (text: string) => (highlight ? highlight(text) : text);

  useLayoutEffect(() => {
    const element = bodyRef.current;
    if (!element || detail || expanded) return;
    setOverflows(element.scrollHeight > element.clientHeight + 1);
  }, [post.body, detail, expanded, clamp]);

  const tag = labelText(wallTagLabel(post), locale);
  const stamp = wallStampLabel(post);
  // The state goes in too, so a full 搭子 post no longer says how many people it still wants.
  // 同时传入状态，已满员的搭子帖因此不再显示还差几人。
  const details = wallDetailsLine(wallDetailParts(post.category, post.kind, post.details, post.state), wallToday(new Date()), locale);
  const time = wallCardTime(post);

  const toLine = post.to ? (
    <p className="mb-2 text-[13px] leading-5 tracking-[0.08em]" style={{ color: colors.accent }}>
      <span aria-hidden>{tr('致', 'To')}&nbsp;&nbsp;</span>
      <span className="sr-only">{tr('致', 'To')} </span>
      {mark(post.to)}
    </p>
  ) : null;

  const title = post.title ? <h3 className={`font-semibold leading-snug ${detail ? 'text-[19px]' : 'text-[17px]'}`}>{mark(post.title)}</h3> : null;
  const detailsLine = details ? <p className="mt-1 text-[13px] leading-5 opacity-75">{mark(details)}</p> : null;

  const body = post.body ? (
    <p
      ref={bodyRef}
      className={`whitespace-pre-wrap [overflow-wrap:anywhere] ${title || detailsLine ? 'mt-2' : ''} ${detail ? 'text-[17px] leading-[1.75]' : 'text-[16px] leading-[1.7]'}`}
      style={!detail && !expanded ? { display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: clamp, overflow: 'hidden' } : undefined}
    >
      {mark(post.body)}
    </p>
  ) : null;

  const content = (
    <>
      {toLine}
      {title}
      {detailsLine}
      {body}
    </>
  );

  const interactive = post.canInteract && (post.status === undefined || post.status === 'published');
  // A post that never reached the wall (审核中, 未通过) has no likes or comments to show.
  // 从未上墙的帖子（审核中、未通过）没有心动和评论可显示。
  const offWall = post.status === 'pending' || post.status === 'rejected';
  // Listings (二手, 失物, 搭子, 租房) have no 心动.
  // 信息类帖子（二手、失物、搭子、租房）没有「心动」。
  const heart = !isWallListing(post.category);
  const label = [tag, post.title ?? (post.to ? tr(`致 ${post.to}`, `To ${post.to}`) : null), stamp ? labelText(stamp, locale) : null].filter(Boolean).join(tr('，', ', '));

  return (
    <article
      aria-label={label}
      className={`relative overflow-hidden rounded-[14px] shadow-[0_1px_2px_rgba(42,16,68,0.06),0_4px_16px_rgba(42,16,68,0.05)] transition-[opacity,transform] duration-200 motion-reduce:transition-none ${
        deleting ? 'scale-[0.98] opacity-0' : 'opacity-100'
      }`}
      style={{ backgroundColor: colors.bg, color: colors.text, [WALL_MARK_VAR]: wallMarkColor(colors) } as CSSProperties}
    >
      <div className={detail ? 'px-5 pb-2 pt-4' : 'px-5 pb-1 pt-3.5'}>
        {variant === 'mine' ? <WallStatus post={post} /> : null}
        <div className="mb-2 flex min-h-6 items-center gap-2">
          <span className="min-w-0 truncate text-[12px] font-medium leading-5 tracking-[0.04em]" style={{ color: colors.accent }}>
            {tag}
          </span>
          {post.pinned ? (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium leading-4" style={{ backgroundColor: colors.line, color: colors.accent }}>
              <PinIcon />
              {tr('置顶', 'Pinned')}
            </span>
          ) : null}
          {stamp ? (
            <span
              className="ml-auto shrink-0 rotate-[-3deg] rounded-[5px] border-[1.5px] px-1.5 text-[12px] font-semibold leading-5 tracking-[0.06em]"
              style={{ borderColor: colors.accent, color: colors.accent }}
            >
              {labelText(stamp, locale)}
            </span>
          ) : null}
        </div>
        {post.author ? (
          <div className="mb-2 flex items-center gap-2">
            <VoiceAvatar voice={{ kind: 'signed', person: post.author }} size={28} />
            <VoiceName voice={{ kind: 'signed', person: post.author }} mine={post.isMine} colors={colors} />
          </div>
        ) : null}
        <div className={!detail && done ? 'opacity-60' : undefined}>
          {detail ? (
            content
          ) : (
            <Link to={wallPostPath(post.id)} state={linkState} className="-mx-2 block rounded-lg px-2 py-1 active:bg-black/[0.04]">
              {content}
            </Link>
          )}
        </div>
        {!detail && overflows && !expanded ? (
          <button type="button" onClick={() => setExpanded(true)} className="-ml-1 min-h-9 px-1 text-[14px] font-medium" style={{ color: colors.accent }}>
            {tr('展开', 'More')}
          </button>
        ) : null}
        {post.media.length > 0 ? (
          <div className={`pb-2 ${!detail && done ? 'opacity-60' : ''}`}>
            <WallPhotos postId={post.id} media={post.media} />
          </div>
        ) : null}
      </div>
      {/* At least the height of its 44px buttons, so a detail listing, whose footer holds only the time, keeps its bottom. */}
      {/* 至少与其中 44px 的按钮一样高，底栏只有时间的信息类详情因此不会显得被截断。 */}
      <footer className="flex min-h-11 items-center gap-1 border-t-[0.5px] px-3 py-0.5 text-[13px]" style={{ borderColor: colors.line }}>
        <time dateTime={time.at} className="min-w-0 flex-1 truncate px-2 opacity-70">
          {time.bumped ? tr(`擦亮于 ${formatPostTime(time.at)}`, `Bumped ${formatPostTime(time.at)}`) : formatPostTime(time.at)}
        </time>
        {offWall ? null : detail ? (
          heart ? <HeartButton postId={post.id} accent={colors.accent} interactive={interactive && post.canLike} size="big" /> : null
        ) : (
          <>
            {heart ? <HeartButton postId={post.id} accent={colors.accent} interactive={interactive && post.canLike} /> : null}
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
