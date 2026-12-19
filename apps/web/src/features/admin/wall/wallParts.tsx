import { useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  WALL_CATEGORY_SPECS,
  isUrgentWallReport,
  wallAliasName,
  wallToday,
  type WallComment,
  type WallHoldReason,
  type WallPerson,
  type WallPost,
  type WallQueueAccess,
  type WallQueueItem,
  type WallReportSummary,
  type WallVoice,
} from '@utmmsc/shared';
import { formatRelative } from '../../../shared/format/time';
import { useLabels, useTr } from '../../../shared/i18n/locale';
import { ImageViewer, type ViewerImage } from '../../chat/room/ImageViewer';
import { useAdminPane } from '../layout/media';
import { MemberAvatar } from '../../profile/InitialAvatar';
import { wallImageToken, wallMediaUrl } from '../../wall/mediaUrl';
import { WALL_THEME_COLORS, wallAliasColors } from '../../wall/theme';
import { useAdminCounts } from '../state/summaryStore';
import { FilterChips } from '../ui/Choices';
import { StatusBadge, type StatusTone } from '../ui/StatusBadge';
import type { WallTab } from './wallAccess';
import { wallCardCategory, wallCardTime, wallCategoryTag, wallDetailLine, wallHoldNotes, wallPostExcerpt, wallStateStamp } from './wallCard';
import { WALL_HOLD_LABELS, WALL_REASON_LABELS, WALL_TAB_LABELS, personTitle } from './wallLabels';
import { hasUrgentReport, itemText, openReportCount, reasonEntries, shownHiddenReason, wallListPath, wallTabCount } from './wallQueue';

/**
 * The pieces of the 表白墙 section: the tab row, how a post and a comment look, and the queue's row and card. A post
 * is drawn as members see it on the wall: its category, title, facts, text and images, and the author only when the
 * post is signed; an anonymous post never shows one. An anonymous comment shows only its name on that post (楼主,
 * 橘子…), with no avatar and no link; only a signed comment shows the member who chose to sign it.
 * 表白墙板块的组成部分：标签行、帖子和评论的样子，以及队列的行和卡片。帖子按成员在墙上看到的样子绘制：分类、标题、信息、正文和图片，只有实名帖
 * 才显示作者，匿名帖从不显示。匿名评论只显示它在这条帖子下的称呼（楼主、橘子……），没有头像也没有链接；只有实名评论才显示选择署名的成员。
 */

/**
 * The section's tabs, as a row of chips: six tabs do not fit a segmented control. On a phone the row scrolls
 * sideways; in the narrow list pane beside an item it wraps onto a second line instead, since a mouse cannot easily
 * scroll it and the last tabs would sit cut off at the edge. Counts come from the summary. A role with one tab (the
 * audit vice president's 操作记录) has no row.
 * 板块的标签，排成一行标签按钮：六个标签放不进分段控件。手机上这一行横向滚动；在条目旁边较窄的列表栏中则换到第二行，因为鼠标不方便横向滚动，
 * 最后几个标签会被截在边缘。计数取自摘要。只有一个标签的身份（监督审计副主席的「操作记录」）不显示这一行。
 */
export function WallTabBar({ tabs, tab }: { tabs: readonly WallTab[]; tab: WallTab }) {
  const tr = useTr();
  const navigate = useNavigate();
  const counts = useAdminCounts();
  const inListPane = useAdminPane() === 'list';
  if (tabs.length < 2) return null;
  return (
    <div className="pb-1.5">
      <FilterChips<WallTab>
        label={tr('表白墙管理', 'Campus wall moderation')}
        wrap={inListPane}
        value={tab}
        onChange={(next) => navigate(wallListPath(next), { replace: true })}
        options={tabs.map((value) => ({ value, label: tr(...WALL_TAB_LABELS[value]), count: wallTabCount(value, counts) }))}
      />
    </div>
  );
}

function HeartGlyph() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M12 19.5s-7-4.3-7-9.2A3.8 3.8 0 0 1 12 8a3.8 3.8 0 0 1 7 2.3c0 4.9-7 9.2-7 9.2Z" />
    </svg>
  );
}

function CommentGlyph() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M5 6h14a1 1 0 0 1 1 1v8.5a1 1 0 0 1-1 1h-7.5L7.5 20v-3.5H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1Z" />
    </svg>
  );
}

/** A named member's title in the reader's language, from their role; null for ordinary members. */
/** 具名成员的头衔，按其身份以读者的语言显示；普通成员为 null。 */
export function usePersonTitle(): (person: Pick<WallPerson, 'role' | 'title'>) => string | null {
  const { role } = useLabels();
  return (person) => personTitle(person, role);
}

const CARD_PILL = 'inline-block shrink-0 rounded px-1.5 py-0.5 text-[11px] font-medium leading-4';

/**
 * The images of a post: its previews in a grid of squares, each opening the full image in the photo viewer, where
 * a swipe goes to the others. Both copies come from GET /wall/media with the moderator's token from the queue, or the
 * image's own token where one came with it (the viewer's own post while it is off the wall); with no token yet the
 * squares stay empty.
 * 帖子的图片：预览图排成方格，点按任一张会在图片查看器中打开原图，可以左右滑动查看其他图片。两种副本都通过 GET /wall/media 获取，使用队列给出的
 * 管理员令牌；图片自带令牌时（查看者自己的、不在墙上的帖子）用它自己的令牌。还没有令牌时方格保持空白。
 */
function WallPostImages({ post, mediaToken, tint }: { post: WallPost; mediaToken: string | null; tint: string }) {
  const tr = useTr();
  const [open, setOpen] = useState<{ index: number; rect: DOMRect | null } | null>(null);
  const cells = useRef<(HTMLButtonElement | null)[]>([]);
  const media = post.media ?? [];
  if (media.length === 0) return null;
  const images: ViewerImage[] = media.map((item, index) => ({ id: index, imageKey: item.key, width: item.width || null, height: item.height || null }));
  // The image's own token when it has one, else the queue's: the member side's rule (wallImageToken).
  // 图片有自己的令牌时用它，否则用队列的令牌：与成员端的规则（wallImageToken）相同。
  const tokenAt = (index: number, fallback: string | null) => {
    const item = media[index];
    return item ? wallImageToken(item, fallback) : fallback;
  };
  return (
    <>
      <div className="mt-2.5 grid max-w-[312px] grid-cols-3 gap-1.5">
        {media.map((item, index) => {
          const token = tokenAt(index, mediaToken);
          return (
            <button
              key={item.key}
              ref={(element) => {
                cells.current[index] = element;
              }}
              type="button"
              disabled={!token}
              aria-label={tr(`查看第 ${index + 1} 张图片`, `View image ${index + 1}`)}
              onClick={(event) => setOpen({ index, rect: event.currentTarget.getBoundingClientRect() })}
              className="aspect-square overflow-hidden rounded-md outline-offset-2"
              style={{ background: tint }}
            >
              {token ? <img src={wallMediaUrl(item.previewKey, token)} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" /> : null}
            </button>
          );
        })}
      </div>
      {open ? (
        <ImageViewer
          images={images}
          startId={open.index}
          startRect={open.rect}
          mediaToken={mediaToken}
          thumbRect={(id) => cells.current[id]?.getBoundingClientRect() ?? null}
          onClose={() => setOpen(null)}
          controls
          srcFor={(image, token) => {
            const own = tokenAt(image.id, token);
            return own ? wallMediaUrl(image.imageKey, own) : null;
          }}
          placeholderFor={(image) => {
            const preview = media[image.id]?.previewKey;
            const own = tokenAt(image.id, mediaToken);
            return preview && own ? wallMediaUrl(preview, own) : null;
          }}
        />
      ) : null}
    </>
  );
}

/**
 * A post as members see it on the wall: its colour; the category tag (二手 · 出), with 已出 / 已过期 on the right once
 * it is no longer current; the author's avatar, name and title when it is signed, and nothing of the author when it
 * is anonymous; the 致 line, title, facts line (dates in the reader's language), text and image previews; then the
 * time (of the latest 擦亮 when bumped), 心动 count outside listings and comment count. `clamp` cuts long text for
 * rows; `mediaToken` (from the queue) shows the images.
 * 成员在墙上看到的帖子：底色；分类标记（「二手 · 出」），不再进行中时右侧显示「已出」「已过期」；实名帖显示作者的头像、名字和头衔，匿名帖完全
 * 不显示作者；「致」一行、标题、信息行（日期按读者的语言书写）、正文和图片预览；然后是时间（擦亮过的为最近一次擦亮）、心动数（信息类帖子没有）
 * 和评论数。`clamp` 用于在行中截断长文字；`mediaToken`（来自队列）用于显示图片。
 */
export function WallPostCard({ post, clamp = false, mediaToken = null }: { post: WallPost; clamp?: boolean; mediaToken?: string | null }) {
  const { tr, locale } = useLabels();
  const titleOf = usePersonTitle();
  const category = wallCardCategory(post.category);
  const shown = { ...post, category };
  const colors = WALL_THEME_COLORS[post.theme] ?? WALL_THEME_COLORS.plum;
  const listing = WALL_CATEGORY_SPECS[category].listing;
  const stamp = wallStateStamp(shown);
  const facts = wallDetailLine(shown, locale, wallToday(new Date()));
  const time = wallCardTime(post);
  const author = post.anonymous ? null : post.author;
  const authorTitle = author ? titleOf(author) : null;
  const outline = { color: colors.accent, boxShadow: `inset 0 0 0 1px ${colors.line}` };
  return (
    <div className="rounded-xl px-4 py-3.5" style={{ background: colors.bg, color: colors.text }}>
      <div className="mb-2 flex items-center gap-1.5">
        {post.pinned ? (
          <span className={CARD_PILL} style={outline}>
            {tr('置顶', 'Pinned')}
          </span>
        ) : null}
        <span className={CARD_PILL} style={outline}>
          {tr(...wallCategoryTag(category, post.kind))}
        </span>
        {stamp ? (
          <span className={`ml-auto ${CARD_PILL}`} style={{ background: colors.accent, color: colors.bg }}>
            {tr(...stamp)}
          </span>
        ) : null}
      </div>
      {author ? (
        <div className="mb-2 flex min-w-0 items-center gap-2">
          <MemberAvatar name={author.displayName} avatarKey={author.avatarKey} className="h-7 w-7 text-[12px]" />
          <Link to={`/directory/${encodeURIComponent(author.id)}`} className="truncate text-[14px] font-medium" style={{ color: colors.accent }}>
            {author.displayName}
          </Link>
          {authorTitle ? <span className="shrink-0 text-[12px] opacity-75">{authorTitle}</span> : null}
        </div>
      ) : null}
      {post.to ? (
        <p className="mb-1.5 text-[13px] tracking-[0.12em]" style={{ color: colors.accent }}>
          {tr('致', 'To')}
          {'  '}
          {post.to}
        </p>
      ) : null}
      {post.title ? <p className="text-[17px] font-semibold leading-snug [overflow-wrap:anywhere]">{post.title}</p> : null}
      {facts ? (
        <p className="mt-0.5 text-[14px] leading-snug [overflow-wrap:anywhere]" style={{ color: colors.accent }}>
          {facts}
        </p>
      ) : null}
      {post.body ? (
        <p className={`whitespace-pre-wrap text-[16px] leading-[1.7] [overflow-wrap:anywhere] ${post.title || facts ? 'mt-1.5' : ''} ${clamp ? 'line-clamp-4' : ''}`}>{post.body}</p>
      ) : null}
      <WallPostImages post={post} mediaToken={mediaToken} tint={colors.line} />
      <p className="mt-2.5 flex items-center gap-3 text-[13px] opacity-75">
        <time dateTime={time.at}>{time.bumped ? tr(`擦亮于 ${formatRelative(time.at)}`, `Bumped ${formatRelative(time.at)}`) : formatRelative(time.at)}</time>
        {listing ? null : (
          <span className="inline-flex items-center gap-1" aria-label={tr(`${post.likeCount} 次心动`, `${post.likeCount} hearts`)}>
            <HeartGlyph />
            <span aria-hidden className="tabular-nums">
              {post.likeCount}
            </span>
          </span>
        )}
        <span className="inline-flex items-center gap-1" aria-label={tr(`${post.commentCount} 条评论`, `${post.commentCount} comments`)}>
          <CommentGlyph />
          <span aria-hidden className="tabular-nums">
            {post.commentCount}
          </span>
        </span>
      </p>
    </div>
  );
}

/** A commenter's name as the post shows it: the alias (楼主 for the post's author) or the signed member's name. */
/** 帖子上显示的评论者称呼：编号对应的称呼（帖子作者为「楼主」），或实名成员的名字。 */
export function useVoiceName(): (voice: WallVoice) => string {
  const tr = useTr();
  return (voice) => {
    if (voice.kind === 'signed') return voice.person.displayName;
    const name = wallAliasName(voice.alias);
    return tr(name.zh, name.en);
  };
}

/**
 * The mark beside a comment. Anonymous: a soft circle in the alias's colour with its first character, never an
 * image. Signed: the member's avatar, since they chose to show who they are.
 * 评论旁边的标记。匿名：称呼对应颜色的柔和圆圈，内含称呼的第一个字，从不使用图片。实名：成员的头像，因为对方选择了公开身份。
 */
export function VoiceMark({ voice }: { voice: WallVoice }) {
  const voiceName = useVoiceName();
  if (voice.kind === 'signed') {
    return <MemberAvatar name={voice.person.displayName} avatarKey={voice.person.avatarKey} className="h-8 w-8 text-[13px]" />;
  }
  const colors = wallAliasColors(voice.alias);
  return (
    <span aria-hidden className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[13px] font-semibold" style={{ background: colors.bg, color: colors.fg }}>
      {Array.from(voiceName(voice))[0] ?? ''}
    </span>
  );
}

/** The post's author speaking: alias 0 on an anonymous post, `op` on a signed one. */
/** 帖子作者本人发言：匿名帖下为编号 0，实名帖下带 `op` 标记。 */
function isOpVoice(voice: WallVoice): boolean {
  return voice.kind === 'anonymous' ? voice.alias === 0 : voice.op === true;
}

/**
 * A comment with its voice: anonymous ones show their name on the post, signed ones the member, title and profile
 * link. The post's author carries the 楼主 tag either way.
 * 一条评论及其称呼：匿名评论显示其在帖子下的称呼，实名评论显示成员、头衔和资料链接。帖子作者无论哪种都带「楼主」标签。
 */
export function WallCommentBlock({ comment }: { comment: WallComment }) {
  const tr = useTr();
  const voiceName = useVoiceName();
  const titleOf = usePersonTitle();
  const voice = comment.voice;
  const title = voice.kind === 'signed' ? titleOf(voice.person) : null;
  return (
    <div className="flex gap-3 rounded-xl bg-stone-50 px-3.5 py-3 ring-1 ring-inset ring-stone-200">
      <VoiceMark voice={voice} />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[14px]">
          {voice.kind === 'signed' ? (
            <Link to={`/directory/${encodeURIComponent(voice.person.id)}`} className="font-medium text-wx-link">
              {voice.person.displayName}
            </Link>
          ) : (
            <span className="font-medium text-stone-800">{voiceName(voice)}</span>
          )}
          {title ? <StatusBadge tone="brand">{title}</StatusBadge> : null}
          {isOpVoice(voice) ? <StatusBadge tone="brand">{tr('楼主', 'OP')}</StatusBadge> : null}
          <StatusBadge tone="muted">{voice.kind === 'signed' ? tr('实名', 'Signed') : tr('匿名', 'Anonymous')}</StatusBadge>
        </p>
        {comment.replyTo ? (
          <p className="mt-0.5 text-[13px] text-wx-meta">
            {tr('回复 ', 'Replying to ')}
            {voiceName(comment.replyTo)}
          </p>
        ) : null}
        <p className="mt-1 whitespace-pre-wrap text-[15px] leading-relaxed text-stone-900 [overflow-wrap:anywhere]">{comment.body}</p>
        <p className="mt-1 text-[12px] text-wx-meta">
          <time dateTime={comment.createdAt}>{formatRelative(comment.createdAt)}</time>
        </p>
      </div>
    </div>
  );
}

/** The state word of an item: 待审核, 已隐藏 (and by whom: reports or a person), 已上墙, 未通过, 显示中. */
/** 条目的状态：待审核、已隐藏（及由投诉还是由人工）、已上墙、未通过、显示中。 */
export function ItemStatus({ item }: { item: WallQueueItem }) {
  const tr = useTr();
  let tone: StatusTone = 'muted';
  let text: string;
  switch (item.status) {
    case 'pending':
      tone = 'pending';
      text = tr('待审核', 'Pending');
      break;
    case 'hidden':
      tone = 'danger';
      text = item.autoHidden ? tr('已隐藏 · 投诉', 'Hidden · reports') : tr('已隐藏', 'Hidden');
      break;
    case 'rejected':
      tone = 'danger';
      text = tr('未通过', 'Rejected');
      break;
    case 'published':
      tone = 'ok';
      text = tr('已上墙', 'On the wall');
      break;
    default:
      tone = 'ok';
      text = tr('显示中', 'Visible');
  }
  return <StatusBadge tone={tone}>{text}</StatusBadge>;
}

/** Why a pending post waits, one chip per hold, in the server's order. */
/** 待审核帖子等待的原因，每个原因一个标签，按服务器给出的顺序。 */
export function HoldChips({ holds }: { holds: readonly WallHoldReason[] }) {
  const tr = useTr();
  return (
    <>
      {holds.map((hold) => (
        <StatusBadge key={hold} tone="pending">
          {tr(...WALL_HOLD_LABELS[hold])}
        </StatusBadge>
      ))}
    </>
  );
}

/** 帖子 or 评论, on the card above the post or comment. */
/** 卡片上方的「帖子」或「评论」。 */
function KindBadge({ item }: { item: WallQueueItem }) {
  const tr = useTr();
  return <StatusBadge tone="brand">{item.targetType === 'comment' ? tr('评论', 'Comment') : tr('帖子', 'Post')}</StatusBadge>;
}

/** The holds of an item; only a pending post has any. */
/** 条目的审核原因；只有待审核的帖子才有。 */
function itemHolds(item: WallQueueItem): readonly WallHoldReason[] {
  return item.status === 'pending' ? (item.holds ?? []) : [];
}

/**
 * One row of a queue list, used on phones and in the list pane alike: the category (or 评论), state, holds, an
 * urgent mark and reports, with the time kept on the right of their first line however many chips wrap, then the
 * text on the post's colour (a post's title above it, a comment's name on the post and where it was written). Never
 * an author of anonymous content, never a profile link.
 * 队列列表中的一行，手机上和列表栏中都用它：分类（或「评论」）、状态、审核原因、紧急标记和投诉，不论标签换成几行，时间都留在第一行的右侧；
 * 然后是帖子底色上的文字（帖子的标题在文字上方；评论显示其在帖子下的称呼和所在的帖子）。从不显示匿名内容的作者，也从不链接到成员资料。
 */
export function WallQueueRow({ item, rowId, to, replace, selected }: { item: WallQueueItem; rowId: string; to: string; replace: boolean; selected: boolean }) {
  const tr = useTr();
  const voiceName = useVoiceName();
  const reports = openReportCount(item);
  const colors = WALL_THEME_COLORS[item.post.theme] ?? WALL_THEME_COLORS.plum;
  const comment = item.targetType === 'comment' ? item.comment : null;
  const text = itemText(item);
  const photos = (item.post.media ?? []).length;
  return (
    <Link
      to={to}
      replace={replace}
      data-admin-row={rowId}
      aria-current={selected ? 'true' : undefined}
      className={`relative block px-4 py-3 outline-offset-[-2px] [content-visibility:auto] [contain-intrinsic-size:auto_132px] active:bg-wx-pressed ${selected ? 'bg-brand-50' : 'bg-white'}`}
    >
      <span className="flex items-start gap-2">
        <span className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
          <StatusBadge tone="brand">{item.targetType === 'comment' ? tr('评论', 'Comment') : tr(...wallCategoryTag(wallCardCategory(item.post.category), item.post.kind))}</StatusBadge>
          <ItemStatus item={item} />
          <HoldChips holds={itemHolds(item)} />
          {hasUrgentReport(item) ? <StatusBadge tone="danger">{tr('紧急', 'Urgent')}</StatusBadge> : null}
          {reports > 0 ? <StatusBadge tone="pending">{tr(`${reports} 人投诉`, reports === 1 ? '1 report' : `${reports} reports`)}</StatusBadge> : null}
          {item.muted ? <StatusBadge tone="muted">{tr('已禁言作者', 'Author muted')}</StatusBadge> : null}
        </span>
        <time dateTime={comment?.createdAt ?? item.post.createdAt} className="shrink-0 whitespace-nowrap text-[12px] leading-5 text-wx-meta">
          {formatRelative(comment?.createdAt ?? item.post.createdAt)}
        </time>
      </span>
      {comment ? (
        <span className="mt-2 block rounded-lg bg-stone-50 px-3 py-2 ring-1 ring-inset ring-stone-200">
          <span className="block text-[13px] text-wx-meta">{voiceName(comment.voice)}</span>
          <span className="mt-0.5 line-clamp-3 block whitespace-pre-wrap text-[15px] leading-[1.6] text-stone-900 [overflow-wrap:anywhere]">{text}</span>
          <span className="mt-1 block truncate text-[12px] text-wx-meta">{tr(`评论于「${wallPostExcerpt(item.post)}」`, `On "${wallPostExcerpt(item.post)}"`)}</span>
        </span>
      ) : (
        <span className="mt-2 block rounded-lg px-3 py-2.5" style={{ background: colors.bg, color: colors.text }}>
          {item.post.to ? (
            <span className="mb-1 block truncate text-[12px] tracking-[0.12em]" style={{ color: colors.accent }}>
              {tr('致', 'To')}
              {'  '}
              {item.post.to}
            </span>
          ) : null}
          {item.post.title ? <span className="block truncate text-[15px] font-semibold leading-[1.5]">{item.post.title}</span> : null}
          {text ? <span className="line-clamp-3 block whitespace-pre-wrap text-[15px] leading-[1.6] [overflow-wrap:anywhere]">{text}</span> : null}
          {photos > 0 ? <span className="mt-1 block text-[12px] opacity-75">{tr(`${photos} 张图片`, photos === 1 ? '1 photo' : `${photos} photos`)}</span> : null}
        </span>
      )}
      {selected ? <span aria-hidden className="absolute inset-y-0 left-0 w-[3px] bg-gold" /> : null}
    </Link>
  );
}

/**
 * Report count, reasons, notes and when: never who reported. Urgent reasons (这是关于我, 开盒, 色情, 威胁) are marked
 * in red and listed first, and the block says the item has one and should come first. It never says that report took
 * the item down: one from a member too new to count, or past their daily limit, hides nothing.
 * 投诉人数、原因、补充说明和时间：从不显示是谁投诉的。紧急原因（这是关于我、开盒、色情、威胁）以红色标出并排在前面，并说明含紧急原因、请优先处理。
 * 它从不说是这条投诉撤下了内容：入会时间太短或超过每日次数的成员的投诉不会隐藏任何内容。
 */
export function ReportSummaryBlock({ summary }: { summary: WallReportSummary }) {
  const tr = useTr();
  const urgent = summary.urgent === true;
  return (
    <section className={`rounded-xl px-3.5 py-3 ring-1 ring-inset ${urgent ? 'bg-red-50/70 ring-red-100' : 'bg-amber-50/60 ring-amber-100'}`}>
      <h3 className={`flex flex-wrap items-center gap-1.5 text-[14px] font-medium ${urgent ? 'text-red-900' : 'text-amber-900'}`}>
        {urgent ? <StatusBadge tone="danger">{tr('紧急', 'Urgent')}</StatusBadge> : null}
        <span>
          {tr(`${summary.count} 位同学投诉`, summary.count === 1 ? '1 member reported this' : `${summary.count} members reported this`)}
          <span className={`font-normal ${urgent ? 'text-red-800' : 'text-amber-800'}`}>
            {tr(` · 最近一次 ${formatRelative(summary.latestAt)}`, ` · latest ${formatRelative(summary.latestAt)}`)}
          </span>
        </span>
      </h3>
      {urgent ? (
        <p className="mt-1 text-[13px] leading-relaxed text-red-800">
          {tr('含紧急原因，请优先处理。', 'Includes an urgent reason. Please decide on it first.')}
        </p>
      ) : null}
      <p className="mt-2 flex flex-wrap gap-1.5">
        {reasonEntries(summary).map(([reason, count]) => (
          <StatusBadge key={reason} tone={isUrgentWallReport(reason) ? 'danger' : 'pending'}>
            {tr(...WALL_REASON_LABELS[reason])}
            {count > 1 ? ` × ${count}` : ''}
          </StatusBadge>
        ))}
      </p>
      {summary.notes.length > 0 ? (
        <ul className="mt-2 space-y-1.5">
          {summary.notes.map((note, index) => (
            <li key={index} className="whitespace-pre-wrap rounded-lg bg-white px-3 py-2 text-[14px] leading-relaxed text-stone-700 [overflow-wrap:anywhere]">
              {note}
            </li>
          ))}
        </ul>
      ) : null}
      <p className={`mt-2 text-[12px] ${urgent ? 'text-red-800' : 'text-amber-800'}`}>
        {tr('投诉人不会显示，被投诉的人也不会知道是谁投诉的。', 'Reporters are never shown, and the person reported never learns who it was.')}
      </p>
    </section>
  );
}

function Note({ children, tone = 'muted' }: { children: ReactNode; tone?: 'muted' | 'danger' }) {
  return <div className={`rounded-lg px-3 py-2.5 text-[14px] leading-relaxed ${tone === 'danger' ? 'bg-red-50 text-red-800' : 'bg-stone-100 text-stone-700'}`}>{children}</div>;
}

/**
 * Everything a moderator needs to decide on one item, as members see it: the comment (if the item is one) with its
 * voice, the post on its colour with its images (`mediaToken` from the queue), every reason it waits or why it was
 * hidden, the reports, and a line saying what is never shown.
 * 管理员对一条内容做决定所需的一切，按成员看到的样子：评论（如果是评论）及其称呼、带底色和图片的帖子（`mediaToken` 来自队列）、等待审核的
 * 每个原因或被隐藏的原因、投诉，以及一行说明哪些内容永远不会显示。
 */
export function WallItemCard({ item, mediaToken = null }: { item: WallQueueItem; mediaToken?: string | null }) {
  const tr = useTr();
  const isComment = item.targetType === 'comment';
  const holds = itemHolds(item);
  const notes = item.status === 'pending' ? wallHoldNotes(item.post, holds) : [];
  const anonymous = isComment ? item.comment?.voice.kind !== 'signed' : item.post.anonymous !== false;
  const hiddenReason = shownHiddenReason(item);
  return (
    <article className="space-y-3 rounded-xl bg-white p-4 ring-1 ring-black/[0.06]">
      <p className="flex flex-wrap items-center gap-1.5">
        <KindBadge item={item} />
        {isComment ? null : <StatusBadge tone="muted">{anonymous ? tr('匿名', 'Anonymous') : tr('实名', 'Signed')}</StatusBadge>}
        <ItemStatus item={item} />
        <HoldChips holds={holds} />
        {item.muted ? <StatusBadge tone="muted">{tr('已因这条内容禁言作者', 'Author muted for this')}</StatusBadge> : null}
      </p>

      {isComment ? (
        <>
          {item.comment ? <WallCommentBlock comment={item.comment} /> : <Note>{tr('这条评论已不存在。', 'This comment no longer exists.')}</Note>}
          <p className="pt-1 text-[13px] text-wx-meta">{tr('评论所在的帖子', 'The post it was written on')}</p>
          <WallPostCard post={item.post} mediaToken={mediaToken} />
        </>
      ) : (
        <WallPostCard post={item.post} mediaToken={mediaToken} />
      )}

      {item.status === 'pending' ? (
        <Note>
          {notes.length > 0 ? (
            notes.map(([zh, en], index) => (
              <p key={index} className={index > 0 ? 'mt-1' : ''}>
                {tr(zh, en)}
              </p>
            ))
          ) : (
            <p>{tr('等待审核后才能上墙。', 'It waits for review before it goes up.')}</p>
          )}
        </Note>
      ) : null}

      {item.status === 'hidden' ? (
        <Note tone="danger">
          <p>
            {/* Which reports hid it is not known here: an urgent one may be open without having hidden anything. */}
            {/* 这里不知道是哪些投诉隐藏了它：有未处理的紧急投诉，也不代表是它隐藏的。 */}
            {item.autoHidden ? tr('已因投诉自动隐藏，等待处理。', 'Hidden automatically after reports. Waiting for a decision.') : tr('已被管理员隐藏。', 'An officer hid it.')}
          </p>
          {hiddenReason ? (
            <p className="mt-1">
              {tr('原因：', 'Reason: ')}
              {hiddenReason}
            </p>
          ) : null}
        </Note>
      ) : null}

      {item.reports && item.reports.count > 0 ? <ReportSummaryBlock summary={item.reports} /> : null}

      <p className="text-[13px] leading-relaxed text-wx-meta">
        {anonymous
          ? tr(
              '匿名内容不显示作者，你看到的和成员看到的一样。处理、禁言都不会让你知道是谁写的。',
              'Anonymous content never shows its author: you see what members see. Acting on it or muting its author never tells you who wrote it.',
            )
          : isComment
            ? tr('这是实名评论，作者自己选择了显示身份。', 'This is a signed comment: its author chose to show who they are.')
            : tr('这是实名帖子，所有成员都能看到作者。', 'This is a signed post: every member sees who wrote it.')}
      </p>
    </article>
  );
}

/**
 * Why an item offers fewer decisions than usual, from its `access`. none: the viewer wrote it, so another moderator
 * handles it; only the author ever sees this, as every other moderator gets all or clearing for the same item.
 * clearing: it is signed by a member whose role is not below the viewer's, so they can only let it through or put it
 * back (approve, restore, dismiss reports), and anything else is up to someone more senior. all: nothing to say.
 * Anonymous content is never clearing, as it has no tier rule.
 * 根据 `access` 说明为什么这一条可做的处理比平常少。none：这是查看者自己发的，交给其他管理员处理；只有作者本人会看到这一句，其他管理员对同一条
 * 得到的是 all 或 clearing。clearing：它由职位不低于查看者的成员实名发表，查看者只能放行或恢复（通过、恢复、驳回投诉），其他处理交给职位更高的
 * 管理员。all：不需要说明。匿名内容不适用职位规则，因此从不是 clearing。
 */
export function AccessNote({ access }: { access: WallQueueAccess }) {
  const tr = useTr();
  if (access === 'none') return <Note>{tr('这是你发的，交给其他管理员处理。', 'You wrote this. Another moderator will handle it.')}</Note>;
  if (access === 'clearing') {
    return (
      <Note>
        {tr(
          '作者的职位不低于你，所以你只能放行或恢复它。其他处理交给职位更高的管理员。',
          "The author's role isn't below yours, so you can only let this through or put it back. Anything else is up to a more senior officer.",
        )}
      </Note>
    );
  }
  return null;
}
