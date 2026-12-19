import { memo, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { WallNotice } from '@utmmsc/shared';
import { formatEventTime } from '../../../shared/format/time';
import { useTr } from '../../../shared/i18n/locale';
import { formatPostTime } from '../../profile/format';
import { wallPostPath, type WallLinkState } from '../model';
import { HeartIcon, ShieldIcon } from './icons';
import { VoiceAvatar, voiceName } from './Voice';

type Translate = (zh: string, en: string) => string;

/**
 * The sentence of a notice. A 心动 never names anyone; a comment or reply names the voice the comment shows on the
 * post (an alias, 楼主, or a signer); a moderator's decision never names the moderator; a hide that reports did by
 * themselves (`auto`) says so and never claims a moderator acted.
 * 消息的文字。心动从不提及任何人；评论或回复使用评论在帖子中显示的称呼（化名、「楼主」或实名者）；管理员的处理从不提及管理员本人；
 * 因投诉自动隐藏（`auto`）时如实说明，绝不说成是管理员的操作。
 */
export function wallNoticeLine(notice: WallNotice, tr: Translate): string {
  const actor = notice.actor ? voiceName(notice.actor, tr) : tr('有人', 'Someone');
  switch (notice.kind) {
    case 'like':
      return tr('有人为你的帖子心动了', 'Someone liked your post');
    case 'comment':
      return tr(`${actor} 评论了你的帖子`, `${actor} commented on your post`);
    case 'reply':
      return tr(`${actor} 回复了你`, `${actor} replied to you`);
    case 'approved':
      return tr('你的帖子已通过审核，已经上墙', 'Your post was approved and is on the wall');
    case 'rejected':
      return tr('你的帖子未通过审核', "Your post wasn't approved");
    case 'hidden':
      // One urgent report is enough to hide, so the line never says how many people reported it.
      // 一次紧急投诉就足以隐藏，因此这句话从不说有多少人投诉。
      if (notice.auto) {
        return notice.commentId
          ? tr('你的评论被投诉后已自动隐藏，等待管理员处理', 'Your comment was hidden automatically after being reported, waiting for a moderator')
          : tr('你的帖子被投诉后已自动隐藏，等待管理员处理', 'Your post was hidden automatically after being reported, waiting for a moderator');
      }
      return notice.commentId ? tr('你的评论被管理员隐藏了', 'A moderator hid your comment') : tr('你的帖子被管理员隐藏了', 'A moderator hid your post');
    case 'restored':
      return notice.commentId ? tr('你的评论已恢复', 'Your comment is back') : tr('你的帖子已恢复', 'Your post is back');
    case 'muted': {
      if (notice.until === 'forever') return tr('你在表白墙被禁言，直到管理员解除', "You're muted on the wall until a moderator lifts it");
      if (notice.until) return tr(`你在表白墙被禁言，到 ${formatEventTime(notice.until)}`, `You're muted on the wall until ${formatEventTime(notice.until)}`);
      return tr('你在表白墙被禁言', "You're muted on the wall");
    }
    default:
      return tr('表白墙有新动态', 'Something new on the wall');
  }
}

/** The text under the line: the comment, or the moderator's reason; an automatic hide has no reason to show. */
/** 文字下方的内容：评论内容，或管理员的理由；自动隐藏没有要显示的理由。 */
function detailOf(notice: WallNotice, tr: Translate): string | null {
  if (notice.kind === 'hidden' && notice.auto) return null;
  const text = notice.text?.trim();
  if (!text) return null;
  if (notice.kind === 'comment' || notice.kind === 'reply') return text;
  return tr(`理由：${text}`, `Reason: ${text}`);
}

function Leading({ notice }: { notice: WallNotice }) {
  if ((notice.kind === 'comment' || notice.kind === 'reply') && notice.actor) return <VoiceAvatar voice={notice.actor} />;
  const like = notice.kind === 'like';
  return (
    <span aria-hidden className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${like ? 'bg-[#F4E4DE] text-[#A4503A]' : 'bg-brand-50 text-brand-700'}`}>
      {like ? <HeartIcon filled className="h-[18px] w-[18px]" /> : <ShieldIcon className="h-[18px] w-[18px]" />}
    </span>
  );
}

const LINK_STATE: WallLinkState = { from: 'notices' };

/**
 * One wall notice: the actor's alias circle (or the signer, or a heart or a shield), the line, the comment or the
 * reason, the post's first line, and the time. Unread ones are tinted for this visit. The whole row opens the post
 * at the comment; there is no profile link, since only a signed comment may link to one and the row is the link.
 * 一条表白墙消息：互动者的称呼圆圈（或实名者、心形、盾形图标）、文字、评论内容或理由、帖子开头和时间。未读的消息在本次浏览中带底色。
 * 整行打开帖子并定位到评论；没有资料页链接，因为只有实名评论可以链接到资料页，而整行本身就是链接。
 */
export const WallNoticeRow = memo(function WallNoticeRow({ notice }: { notice: WallNotice }) {
  const tr = useTr();
  const detail = detailOf(notice, tr);
  const content: ReactNode = (
    <>
      <Leading notice={notice} />
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] leading-[1.45] text-stone-900">
          {wallNoticeLine(notice, tr)}
          {!notice.read ? <span className="sr-only">{tr('，未读', ', unread')}</span> : null}
        </span>
        {detail ? <span className="mt-0.5 line-clamp-3 block whitespace-pre-wrap text-[14px] leading-[1.55] text-stone-700 [overflow-wrap:anywhere]">{detail}</span> : null}
        {notice.postExcerpt ? (
          <span className="mt-1.5 block truncate rounded-md bg-black/[0.035] px-2 py-1 text-[13px] leading-5 text-stone-600">{notice.postExcerpt}</span>
        ) : null}
        <time dateTime={notice.createdAt} className="mt-1 block text-[12px] text-stone-500">
          {formatPostTime(notice.createdAt)}
        </time>
      </span>
      {!notice.read ? <span aria-hidden className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-wx-red" /> : null}
    </>
  );
  const row = `flex gap-3 px-4 py-3.5 ${notice.read ? '' : 'bg-brand-50/60'}`;
  if (!notice.postId) return <div className={row}>{content}</div>;
  return (
    <Link to={wallPostPath(notice.postId, notice.commentId)} state={LINK_STATE} className={`${row} active:bg-black/[0.04]`}>
      {content}
    </Link>
  );
});
