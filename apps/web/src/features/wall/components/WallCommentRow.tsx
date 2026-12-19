import { memo, useEffect, useRef, useState } from 'react';
import type { WallComment, WallModeration, WallPost } from '@utmmsc/shared';
import { useTr } from '../../../shared/i18n/locale';
import { WxSpinner } from '../../../shared/ui/WxSpinner';
import { commentBarKeepProps } from '../../moments/comment/useCommentBar';
import { formatPostTime } from '../../profile/format';
import { WALL_AUTO_HIDDEN_NOTE } from '../copy';
import type { LocalWallComment, WallCommentView } from '../model';
import { useWallStore } from '../state/wallStore';
import { MoreIcon } from './icons';
import { VoiceAvatar, VoiceName, voiceName, type AnyVoice } from './Voice';

/** A sending comment shows its spinner only after this, so a quick send never flashes one. */
/** 发送中的评论在此之后才显示转圈，发送很快时不会闪一下。 */
const SPINNER_DELAY_MS = 600;

/** What a reply needs: the comment answered and the name it shows under, never more. */
/** 回复所需的信息：所回复的评论及其显示的称呼，仅此而已。 */
export interface WallReplyRequest {
  commentId: string;
  name: string;
}

export interface WallCommentRowProps {
  view: WallCommentView;
  post: Pick<WallPost, 'id' | 'canInteract'>;
  /** Flash and scroll into view once (opened from a notice or a push). */
  /** 闪烁并滚动到可见处一次（从消息或推送打开时）。 */
  flash: boolean;
  /** Tap on a comment: open the bar to reply, inside this tap. */
  /** 轻触评论：在这次点按中打开评论栏进行回复。 */
  onReply: (target: WallReplyRequest, anchor: HTMLElement) => void;
  /**
   * ··· on a stored comment: 回复, 投诉, 删除, and for moderators 隐藏 (恢复 once hidden) / 禁言作者. Left out when the
   * comment offers none of them (wallCommentActions is empty), and then no ··· is drawn.
   * 已保存评论的「···」：回复、投诉、删除；管理员另有「隐藏」（已隐藏时为「恢复」）/「禁言作者」。评论一项操作都没有时
   * （wallCommentActions 为空）不传，此时不显示「···」。
   */
  onMenu?: (comment: WallComment) => void;
}

function ReplyPrefix({ voice }: { voice: AnyVoice }) {
  const tr = useTr();
  const name = voiceName(voice, tr);
  return (
    <span className="text-stone-500">
      {tr('回复 ', 'Reply to ')}
      <span className="font-medium text-stone-700">{name}</span>
      {tr('：', ': ')}
    </span>
  );
}

/**
 * The mark of a hidden comment. Only its author and moderators ever receive one: the author is told that other
 * members cannot see it while wall moderators still can (never that only they can, since moderators keep seeing it),
 * a moderator that other members cannot; a hide that reports did by themselves says so, never naming a moderator,
 * and otherwise the moderator's reason follows.
 * 被隐藏评论的标记。只有评论作者和管理员会收到被隐藏的评论：作者看到「其他成员看不到这条评论，表白墙管理员仍可看到」（不说「只有你能看到」，
 * 因为管理员仍能看到它），管理员看到「其他成员看不到」；因投诉自动隐藏时如实说明，绝不说成是管理员的操作，否则附上管理员的理由。
 */
function HiddenMark({ hidden, mine }: { hidden: WallModeration; mine: boolean }) {
  const tr = useTr();
  const reason = hidden.reason?.trim() || null;
  const cause = hidden.auto
    ? tr(WALL_AUTO_HIDDEN_NOTE.zh, WALL_AUTO_HIDDEN_NOTE.en)
    : reason
      ? tr(`理由：${reason}`, `Reason: ${reason}`)
      : null;
  return (
    <span className="mt-1 block text-[12px] leading-5 text-stone-500">
      <span className="flex flex-wrap items-center gap-2">
        <span className="shrink-0 rounded-[4px] bg-stone-200 px-1.5 py-px text-[11px] font-medium leading-4 text-stone-700">{tr('已隐藏', 'Hidden')}</span>
        <span>
          {mine
            ? tr('其他成员看不到这条评论，表白墙管理员仍可看到', "Other members can't see this comment; wall moderators still can")
            : tr('其他成员看不到', "Other members can't see it")}
        </span>
      </span>
      {cause ? <span className="mt-0.5 block whitespace-pre-wrap [overflow-wrap:anywhere]">{cause}</span> : null}
    </span>
  );
}

/**
 * Under a comment of this device the server has not stored: 发送中 after a moment, 等待网络 or the failure, with
 * 重新发送 (while a resend can help) and 删除 for any that is not on its way, so none is ever stuck.
 * 本设备尚未被服务器保存的评论下方：稍后显示「发送中」，或「等待网络」/失败原因；不在发送途中的评论都有「重新发送」（重发有用时）和
 * 「删除」，因此不会有评论卡住。
 */
function LocalStatus({ local }: { local: LocalWallComment }) {
  const tr = useTr();
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (local.status !== 'sending') {
      setSlow(false);
      return;
    }
    const timer = setTimeout(() => setSlow(true), SPINNER_DELAY_MS);
    return () => clearTimeout(timer);
  }, [local.status]);

  if (local.status === 'sending') {
    return slow ? (
      <span className="flex items-center gap-1.5 text-[12px] text-stone-500">
        <WxSpinner size={16} />
        {tr('发送中', 'Sending')}
      </span>
    ) : null;
  }
  return (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px]">
      {local.status === 'waiting' ? (
        <span className="text-stone-500">{tr('等待网络', 'Waiting for network')}</span>
      ) : (
        <span role="alert" className="text-wx-red">
          {local.failure ?? tr('发送失败', "Couldn't send")}
        </span>
      )}
      {local.retryable ? (
        <button type="button" onClick={() => useWallStore.getState().resendComment(local.postId, local.clientId)} className="min-h-8 font-medium text-wx-link active:opacity-60">
          {tr('重新发送', 'Resend')}
        </button>
      ) : null}
      <button type="button" onClick={() => useWallStore.getState().discardComment(local.postId, local.clientId)} className="min-h-8 text-stone-600 active:opacity-60">
        {tr('删除', 'Delete')}
      </button>
    </span>
  );
}

/**
 * One comment under a post, oldest first. An anonymous comment shows only its alias circle and name (楼主
 * for the author); a signed one shows the person and links to their profile. A comment of this device that the
 * server has not confirmed shows the voice it was sent with: the viewer's alias or 楼主 when anonymous, never the
 * viewer's name or avatar. Tapping the text replies; ··· opens the menu. A hidden comment, which only its author and
 * moderators receive, is dimmed with its 已隐藏 mark and cannot be replied to.
 * 帖子下的一条评论，最早的在前。匿名评论只显示称呼的圆圈和名字（作者显示「楼主」）；实名评论显示本人，并链接到资料页。本设备尚未被
 * 服务器确认的评论显示发送时的身份：匿名时为查看者的称呼或「楼主」，绝不显示查看者的名字或头像。轻触文字即可回复；「···」打开菜单。
 * 被隐藏的评论（只有作者和管理员会收到）以淡色显示并带有「已隐藏」标记，不能回复。
 */
export const WallCommentRow = memo(function WallCommentRow({ view, post, flash, onReply, onMenu }: WallCommentRowProps) {
  const tr = useTr();
  const rowRef = useRef<HTMLDivElement>(null);
  const server = view.type === 'server' ? view.comment : null;
  const local = view.type === 'local' ? view.local : null;
  const voice: AnyVoice = server ? server.voice : (local as LocalWallComment).voice;
  const replyVoice: AnyVoice | null = server ? server.replyTo : (local?.replyTo?.voice ?? null);
  const body = server ? server.body : (local as LocalWallComment).body;
  const createdAt = server ? server.createdAt : (local as LocalWallComment).createdAt;
  const mine = server ? server.isMine : true;
  const hidden = server?.hidden ?? null;
  const name = voiceName(voice, tr);

  useEffect(() => {
    if (!flash) return;
    rowRef.current?.scrollIntoView({ block: 'center' });
  }, [flash]);

  // A hidden comment cannot be answered: the server refuses a reply to it.
  // 被隐藏的评论不能回复：服务器会拒绝对它的回复。
  const canReply = !!server && !hidden && post.canInteract;

  return (
    <div
      ref={rowRef}
      id={server ? `wall-comment-${server.id}` : undefined}
      className={`flex gap-3 px-4 py-3 ${flash ? 'wx-flash' : ''} ${local?.status === 'sending' ? 'opacity-60' : ''}`}
    >
      <VoiceAvatar voice={voice} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <VoiceName voice={voice} mine={mine} />
          <time dateTime={createdAt} className="ml-auto shrink-0 text-[12px] text-stone-500">
            {formatPostTime(createdAt)}
          </time>
        </div>
        {canReply && server ? (
          <button
            type="button"
            {...commentBarKeepProps}
            onClick={(event) => onReply({ commentId: server.id, name }, event.currentTarget)}
            aria-label={tr(`${name}：${body}。轻触回复`, `${name}: ${body}. Tap to reply`)}
            className="-mx-1.5 mt-0.5 block w-[calc(100%+12px)] rounded-lg px-1.5 py-0.5 text-left text-[15px] leading-[1.6] text-stone-900 active:bg-black/[0.04]"
          >
            {replyVoice ? <ReplyPrefix voice={replyVoice} /> : null}
            <span className="whitespace-pre-wrap [overflow-wrap:anywhere]">{body}</span>
          </button>
        ) : (
          <p className={`mt-0.5 text-[15px] leading-[1.6] ${hidden ? 'text-stone-500' : 'text-stone-900'}`}>
            {replyVoice ? <ReplyPrefix voice={replyVoice} /> : null}
            <span className="whitespace-pre-wrap [overflow-wrap:anywhere]">{body}</span>
          </p>
        )}
        {hidden ? <HiddenMark hidden={hidden} mine={mine} /> : null}
        {local ? (
          <div className="mt-1">
            <LocalStatus local={local} />
          </div>
        ) : null}
      </div>
      {server && onMenu ? (
        <button
          type="button"
          onClick={() => onMenu(server)}
          aria-label={tr(`${name} 的评论，更多操作`, `More actions for the comment by ${name}`)}
          aria-haspopup="dialog"
          className="-mr-2 -mt-1.5 flex h-11 w-9 shrink-0 items-start justify-center pt-2.5 text-stone-400 active:text-stone-700"
        >
          <MoreIcon className="h-5 w-5" />
        </button>
      ) : null}
    </div>
  );
});
