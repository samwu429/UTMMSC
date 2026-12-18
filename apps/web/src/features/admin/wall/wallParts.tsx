import type { ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  WALL_AUTO_HIDE_REPORTS,
  findWallContacts,
  wallAliasName,
  wallExcerpt,
  type WallComment,
  type WallPerson,
  type WallPost,
  type WallQueueItem,
  type WallReportSummary,
  type WallVoice,
} from '@utmmsc/shared';
import { formatRelative } from '../../../shared/format/time';
import { useLabels, useTr } from '../../../shared/i18n/locale';
import { MemberAvatar } from '../../profile/InitialAvatar';
import { WALL_THEME_COLORS, wallAliasColors } from '../../wall/theme';
import { useAdminCounts } from '../state/summaryStore';
import { FilterChips } from '../ui/Choices';
import { StatusBadge, type StatusTone } from '../ui/StatusBadge';
import type { WallTab } from './wallAccess';
import { WALL_CONTACT_LABELS, WALL_REASON_LABELS, WALL_TAB_LABELS, personTitle } from './wallLabels';
import { itemText, openReportCount, reasonEntries, shownHiddenReason, wallListPath, wallTabCount } from './wallQueue';

/**
 * The pieces of the 表白墙 section: the tab row, how a post and a comment look, and the queue's row and card. A post
 * is drawn as members see it on the wall, with no author at all; an anonymous comment shows only its name on that
 * post (楼主, 橘子…), with no avatar and no link; only a signed comment shows the member who chose to sign it.
 * 表白墙板块的组成部分：标签行、帖子和评论的样子，以及队列的行和卡片。帖子按成员在墙上看到的样子绘制，完全不显示作者；匿名评论只显示它在
 * 这条帖子下的称呼（楼主、橘子……），没有头像也没有链接；只有实名评论才显示选择署名的成员。
 */

/**
 * The section's tabs, as a row of chips that scrolls sideways: six tabs do not fit a segmented control in the 320px
 * list pane. Counts come from the summary. A role with one tab (the audit vice president's 操作记录) has no row.
 * 板块的标签，排成一行可横向滚动的标签按钮：六个标签放不进 320px 列表栏中的分段控件。计数取自摘要。只有一个标签的身份（监督审计副主席的
 * 「操作记录」）不显示这一行。
 */
export function WallTabBar({ tabs, tab }: { tabs: readonly WallTab[]; tab: WallTab }) {
  const tr = useTr();
  const navigate = useNavigate();
  const counts = useAdminCounts();
  if (tabs.length < 2) return null;
  return (
    <div className="pb-1.5">
      <FilterChips<WallTab>
        label={tr('表白墙管理', 'Confession wall moderation')}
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

/**
 * A post as members see it on the wall: its colour, the 致 line, the text, then time, 心动 count and comment count.
 * Never an author. `clamp` cuts long text for rows.
 * 成员在墙上看到的帖子：底色、「致」一行、正文，然后是时间、心动数和评论数。从不显示作者。`clamp` 用于在行中截断长文字。
 */
export function WallPostCard({ post, clamp = false }: { post: WallPost; clamp?: boolean }) {
  const tr = useTr();
  const colors = WALL_THEME_COLORS[post.theme] ?? WALL_THEME_COLORS.plum;
  return (
    <div className="rounded-xl px-4 py-3.5" style={{ background: colors.bg, color: colors.text }}>
      {post.pinned ? (
        <span className="mb-1.5 inline-block rounded px-1.5 py-0.5 text-[11px] font-medium" style={{ color: colors.accent, boxShadow: `inset 0 0 0 1px ${colors.line}` }}>
          {tr('置顶', 'Pinned')}
        </span>
      ) : null}
      {post.to ? (
        <p className="mb-1.5 text-[13px] tracking-[0.12em]" style={{ color: colors.accent }}>
          {tr('致', 'To')}
          {'  '}
          {post.to}
        </p>
      ) : null}
      <p className={`whitespace-pre-wrap text-[16px] leading-[1.7] [overflow-wrap:anywhere] ${clamp ? 'line-clamp-4' : ''}`}>{post.body}</p>
      <p className="mt-2.5 flex items-center gap-3 text-[13px] opacity-75">
        <time dateTime={post.createdAt}>{formatRelative(post.createdAt)}</time>
        <span className="inline-flex items-center gap-1" aria-label={tr(`${post.likeCount} 次心动`, `${post.likeCount} hearts`)}>
          <HeartGlyph />
          <span aria-hidden className="tabular-nums">
            {post.likeCount}
          </span>
        </span>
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

/** A named member's title in the reader's language, from their role; null for ordinary members. */
/** 具名成员的头衔，按其身份以读者的语言显示；普通成员为 null。 */
export function usePersonTitle(): (person: Pick<WallPerson, 'role' | 'title'>) => string | null {
  const { role } = useLabels();
  return (person) => personTitle(person, role);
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

/** A comment with its voice: anonymous ones show their name on the post, signed ones the member, title and profile link. */
/** 一条评论及其称呼：匿名评论显示其在帖子下的称呼，实名评论显示成员、头衔和资料链接。 */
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
          {voice.kind === 'anonymous' && voice.alias === 0 ? <StatusBadge tone="brand">{tr('楼主', 'OP')}</StatusBadge> : null}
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

/** The state word of an item: 待审核 (and why), 已隐藏 (and by whom: reports or a person), 已上墙, 未通过, 显示中. */
/** 条目的状态：待审核（及原因）、已隐藏（及由投诉还是由人工）、已上墙、未通过、显示中。 */
export function ItemStatus({ item }: { item: WallQueueItem }) {
  const tr = useTr();
  let tone: StatusTone = 'muted';
  let text: string;
  switch (item.status) {
    case 'pending':
      tone = 'pending';
      text = item.holdReason === 'contact' ? tr('待审核 · 含联系方式', 'Pending · contact details') : tr('待审核', 'Pending');
      break;
    case 'hidden':
      tone = 'danger';
      text = item.autoHidden ? tr('已隐藏 · 多人投诉', 'Hidden · reports') : tr('已隐藏', 'Hidden');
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

/** 表白 or 评论. */
/** 「表白」或「评论」。 */
function KindBadge({ item }: { item: WallQueueItem }) {
  const tr = useTr();
  return <StatusBadge tone="brand">{item.targetType === 'comment' ? tr('评论', 'Comment') : tr('表白', 'Confession')}</StatusBadge>;
}

/**
 * One row of a queue list, used on phones and in the list pane alike: the kind, state and reports, then the text on
 * the post's colour (a comment shows its name on the post and where it was written). Never an author of anonymous
 * content, never a profile link.
 * 队列列表中的一行，手机上和列表栏中都用它：类别、状态和投诉，然后是帖子底色上的文字（评论显示其在帖子下的称呼和所在的表白）。
 * 从不显示匿名内容的作者，也从不链接到成员资料。
 */
export function WallQueueRow({ item, rowId, to, replace, selected }: { item: WallQueueItem; rowId: string; to: string; replace: boolean; selected: boolean }) {
  const tr = useTr();
  const voiceName = useVoiceName();
  const reports = openReportCount(item);
  const colors = WALL_THEME_COLORS[item.post.theme] ?? WALL_THEME_COLORS.plum;
  const comment = item.targetType === 'comment' ? item.comment : null;
  const text = itemText(item);
  return (
    <Link
      to={to}
      replace={replace}
      data-admin-row={rowId}
      aria-current={selected ? 'true' : undefined}
      className={`relative block px-4 py-3 outline-offset-[-2px] [content-visibility:auto] [contain-intrinsic-size:auto_132px] active:bg-wx-pressed ${selected ? 'bg-brand-50' : 'bg-white'}`}
    >
      <span className="flex flex-wrap items-center gap-1.5">
        <KindBadge item={item} />
        <ItemStatus item={item} />
        {reports > 0 ? <StatusBadge tone="pending">{tr(`${reports} 人投诉`, reports === 1 ? '1 report' : `${reports} reports`)}</StatusBadge> : null}
        {item.muted ? <StatusBadge tone="muted">{tr('已禁言作者', 'Author muted')}</StatusBadge> : null}
        <time dateTime={comment?.createdAt ?? item.post.createdAt} className="ml-auto text-[12px] text-wx-meta">
          {formatRelative(comment?.createdAt ?? item.post.createdAt)}
        </time>
      </span>
      {comment ? (
        <span className="mt-2 block rounded-lg bg-stone-50 px-3 py-2 ring-1 ring-inset ring-stone-200">
          <span className="block text-[13px] text-wx-meta">{voiceName(comment.voice)}</span>
          <span className="mt-0.5 line-clamp-3 block whitespace-pre-wrap text-[15px] leading-[1.6] text-stone-900 [overflow-wrap:anywhere]">{text}</span>
          <span className="mt-1 block truncate text-[12px] text-wx-meta">{tr(`评论于「${wallExcerpt(item.post.body, 24)}」`, `On "${wallExcerpt(item.post.body, 24)}"`)}</span>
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
          <span className="line-clamp-3 block whitespace-pre-wrap text-[15px] leading-[1.6] [overflow-wrap:anywhere]">{text}</span>
        </span>
      )}
      {selected ? <span aria-hidden className="absolute inset-y-0 left-0 w-[3px] bg-gold" /> : null}
    </Link>
  );
}

/** Report count, reasons, notes and when: never who reported. */
/** 投诉人数、原因、补充说明和时间：从不显示是谁投诉的。 */
export function ReportSummaryBlock({ summary }: { summary: WallReportSummary }) {
  const tr = useTr();
  return (
    <section className="rounded-xl bg-amber-50/60 px-3.5 py-3 ring-1 ring-inset ring-amber-100">
      <h3 className="text-[14px] font-medium text-amber-900">
        {tr(`${summary.count} 位同学投诉`, summary.count === 1 ? '1 member reported this' : `${summary.count} members reported this`)}
        <span className="font-normal text-amber-800">{tr(` · 最近一次 ${formatRelative(summary.latestAt)}`, ` · latest ${formatRelative(summary.latestAt)}`)}</span>
      </h3>
      <p className="mt-2 flex flex-wrap gap-1.5">
        {reasonEntries(summary).map(([reason, count]) => (
          <StatusBadge key={reason} tone="pending">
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
      <p className="mt-2 text-[12px] text-amber-800">{tr('投诉人不会显示，被投诉的人也不会知道是谁投诉的。', 'Reporters are never shown, and the person reported never learns who it was.')}</p>
    </section>
  );
}

function Note({ children, tone = 'muted' }: { children: ReactNode; tone?: 'muted' | 'danger' }) {
  return <p className={`rounded-lg px-3 py-2.5 text-[14px] leading-relaxed ${tone === 'danger' ? 'bg-red-50 text-red-800' : 'bg-stone-100 text-stone-700'}`}>{children}</p>;
}

/**
 * Everything a moderator needs to decide on one item, as members see it: the comment (if the item is one) with its
 * voice, the post on its colour, why it waits or was hidden, the reports, and a line saying what is never shown.
 * 管理员对一条内容做决定所需的一切，按成员看到的样子：评论（如果是评论）及其称呼、带底色的帖子、等待或被隐藏的原因、投诉，以及一行说明
 * 哪些内容永远不会显示。
 */
export function WallItemCard({ item }: { item: WallQueueItem }) {
  const { tr, list } = useLabels();
  const isComment = item.targetType === 'comment';
  const contacts = item.holdReason === 'contact' ? findWallContacts(item.post.body) : [];
  const anonymous = !isComment || item.comment?.voice.kind !== 'signed';
  const hiddenReason = shownHiddenReason(item);
  return (
    <article className="space-y-3 rounded-xl bg-white p-4 ring-1 ring-black/[0.06]">
      <p className="flex flex-wrap items-center gap-1.5">
        <KindBadge item={item} />
        <ItemStatus item={item} />
        {item.muted ? <StatusBadge tone="muted">{tr('已因这条内容禁言作者', 'Author muted for this')}</StatusBadge> : null}
      </p>

      {isComment ? (
        <>
          {item.comment ? <WallCommentBlock comment={item.comment} /> : <Note>{tr('这条评论已不存在。', 'This comment no longer exists.')}</Note>}
          <p className="pt-1 text-[13px] text-wx-meta">{tr('评论所在的表白', 'The confession it was written on')}</p>
          <WallPostCard post={item.post} />
        </>
      ) : (
        <WallPostCard post={item.post} />
      )}

      {item.status === 'pending' ? (
        <Note>
          {item.holdReason === 'contact'
            ? contacts.length > 0
              ? tr(
                  `含有联系方式（${list(contacts.map((kind) => WALL_CONTACT_LABELS[kind][0]))}），需要审核后才能上墙。`,
                  `It contains contact details (${contacts.map((kind) => WALL_CONTACT_LABELS[kind][1]).join(', ')}), so it waits for review.`,
                )
              : tr('含有联系方式，需要审核后才能上墙。', 'It contains contact details, so it waits for review.')
            : tr('发布前审核已开启，每条表白都要审核后才能上墙。', 'Review before posting is on, so every confession waits for review.')}
        </Note>
      ) : null}

      {item.status === 'hidden' ? (
        <Note tone="danger">
          {item.autoHidden
            ? tr(
                `收到 ${WALL_AUTO_HIDE_REPORTS} 位同学投诉后已自动隐藏，等待处理。`,
                `Hidden automatically after ${WALL_AUTO_HIDE_REPORTS} members reported it. Waiting for a decision.`,
              )
            : tr('已被管理员隐藏。', 'An officer hid it.')}
          {hiddenReason ? (
            <span className="mt-1 block">
              {tr('原因：', 'Reason: ')}
              {hiddenReason}
            </span>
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
          : tr('这是实名评论，作者自己选择了显示身份。', 'This is a signed comment: its author chose to show who they are.')}
      </p>
    </article>
  );
}

/**
 * Why a signed comment offers no decisions: its author is at or above the viewer's level, so the server refuses every
 * action on it, and someone more senior has to decide. Anonymous content never shows this, as it has no tier rule.
 * 为什么实名评论没有任何可做的处理：它的作者职位不低于查看者，服务器会拒绝对它的每一项操作，需要职位更高的管理员处理。匿名内容不适用职位
 * 规则，因此从不显示这段说明。
 */
export function OutrankedNote() {
  const tr = useTr();
  return (
    <Note>
      {tr(
        '这条评论由职位不低于你的成员实名发表，你不能处理，需要由职位更高的管理员处理。',
        "A member at or above your level signed this comment, so you can't act on it. A more senior officer has to decide.",
      )}
    </Note>
  );
}
