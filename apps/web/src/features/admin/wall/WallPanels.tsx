import { useEffect, useId, useRef, useState } from 'react';
import type { WallAction, WallMute, WallReviewMode } from '@utmmsc/shared';
import { errorMessage } from '../../../shared/api/errors';
import { formatRelative } from '../../../shared/format/time';
import { useLabels, useTr } from '../../../shared/i18n/locale';
import { useSessionStore } from '../../../shared/session/store';
import { Button } from '../../../shared/ui/Button';
import { toast } from '../../../shared/ui/toast';
import { Switch } from '../../chat/info/Switch';
import { AdminScreen, useSectionBack } from '../layout/AdminScreen';
import { useInsetGroups } from '../layout/media';
import { AdminCell, AdminGroup } from '../ui/AdminCell';
import { EmptyBlock, LoadFailed } from '../ui/Feedback';
import { ListSkeleton } from '../ui/ListSkeleton';
import { formatDayTime } from '../ui/labels';
import { useAdminConfirm } from '../ui/overlayGate';
import { StatusBadge } from '../ui/StatusBadge';
import { wallAbilities, wallLogReaders, wallManagers, wallRevealers, type WallTab } from './wallAccess';
import { wallMoveLine } from './wallCard';
import { liftWallMute, loadMoreWallLog, saveWallSettings, useWallLog, useWallMutes, useWallSettings } from './wallData';
import { WALL_ACTION_LABELS } from './wallLabels';
import { WallTabBar, usePersonTitle } from './wallParts';
import { isRevealAction, shownActionReason } from './wallQueue';

/**
 * The tabs of the 表白墙 section that are not queues: 禁言 (active mutes, lifted one by one), 操作记录 (every action,
 * read only, reveals highlighted) and 设置 (发布前审核, a switch for wall.manage and read only for everyone else).
 * They fill the content column; there is nothing to open beside them.
 * 表白墙板块中不是队列的标签：「禁言」（生效中的禁言，可逐条解除）、「操作记录」（每一次操作，只读，查看作者醒目显示）和「设置」
 * （发布前审核，持有 wall.manage 的人可以切换，其他人只读）。它们占满内容栏，旁边没有可打开的详情。
 */

function Footnote({ children }: { children: string }) {
  const insetGroups = useInsetGroups();
  return <p className={`pt-4 text-[13px] leading-relaxed text-wx-meta ${insetGroups ? 'px-1' : 'px-4'}`}>{children}</p>;
}

/** The end of a mute: 直到解除, or the day and time it ends. */
/** 禁言的结束时间：「直到解除」，或结束的日期和时间。 */
function useUntilText(): (until: string | 'forever') => string {
  const { tr, locale } = useLabels();
  return (until) => (until === 'forever' ? tr('直到解除', 'Until lifted') : tr(`至 ${formatDayTime(until, locale)}`, `Until ${formatDayTime(until, locale)}`));
}

/**
 * One active mute. 解除 shows only when the server says this viewer may lift it (mute.canLift); otherwise a short
 * read-only note stands in its place. The note gives no reason, so it never hints at who is muted or whether a
 * comment was signed.
 * 一条生效中的禁言。只有服务器表示这位查看者可以解除时（mute.canLift）才显示「解除」；否则在原处显示一句只读说明。说明不写原因，
 * 因此不会暗示被禁言的是谁，也不会暗示评论是否实名。
 */
export function MuteRow({ mute, busy, onLift }: { mute: WallMute; busy: boolean; onLift: () => void }) {
  const tr = useTr();
  const untilText = useUntilText();
  return (
    <div className="flex items-start gap-3 px-4 py-3">
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-1.5">
          <StatusBadge tone="danger">{untilText(mute.until)}</StatusBadge>
          <StatusBadge tone="brand">{mute.targetType === 'comment' ? tr('评论', 'Comment') : tr('帖子', 'Post')}</StatusBadge>
        </p>
        <p className="mt-1.5 truncate text-[15px] text-wx-ink">「{mute.excerpt}」</p>
        <p className="mt-0.5 whitespace-pre-wrap text-[14px] leading-relaxed text-stone-700 [overflow-wrap:anywhere]">
          {tr('原因：', 'Reason: ')}
          {mute.reason}
        </p>
        <p className="mt-0.5 text-[12px] text-wx-meta">
          {mute.createdBy
            ? tr(`${mute.createdBy.displayName} 于 ${formatRelative(mute.createdAt)}`, `By ${mute.createdBy.displayName}, ${formatRelative(mute.createdAt)}`)
            : formatRelative(mute.createdAt)}
        </p>
      </div>
      {mute.canLift ? (
        <Button variant="secondary" className="shrink-0" loading={busy} onClick={onLift}>
          {tr('解除', 'Lift')}
        </Button>
      ) : (
        <p className="w-24 shrink-0 pt-0.5 text-right text-[12px] leading-snug text-wx-meta">{tr('你不能解除这条禁言', "You can't lift this mute")}</p>
      )}
    </div>
  );
}

/**
 * 禁言: every active mute, placed on the author of an item and never naming them. 解除 is offered on the mutes the
 * server lets this viewer lift (canLift) and asks first; the author stays muted when another active mute still covers
 * them.
 * 「禁言」：所有生效中的禁言，施加在某条内容的作者身上，从不显示是谁。只有服务器允许这位查看者解除的禁言（canLift）才提供「解除」，
 * 解除前先确认；如果还有其他生效中的禁言，作者仍处于禁言状态。
 */
export function WallMutesPanel({ tabs }: { tabs: readonly WallTab[] }) {
  const tr = useTr();
  const back = useSectionBack();
  const confirm = useAdminConfirm();
  const query = useWallMutes();
  const [lifting, setLifting] = useState<string | null>(null);

  async function lift(mute: WallMute) {
    // The row offers no 解除 without canLift; the server refuses it anyway.
    // 没有 canLift 时这一行不提供「解除」；服务器也会拒绝。
    if (lifting || !mute.canLift) return;
    const ok = await confirm({
      title: tr('解除这条禁言？', 'Lift this mute?'),
      body: tr('作者会恢复发帖、评论和心动，除非还有其他禁言。', 'The author can post, comment and send hearts again, unless another mute still applies.'),
      confirmLabel: tr('解除', 'Lift'),
    });
    if (!ok) return;
    setLifting(mute.id);
    try {
      await liftWallMute(mute.id);
      toast(tr('已解除', 'Lifted'));
    } catch (err) {
      toast(errorMessage(err));
    } finally {
      setLifting(null);
    }
  }

  let body;
  const mutes = query.data;
  if (!mutes) {
    body = query.error ? <LoadFailed error={query.error} onRetry={() => void query.refresh()} /> : <ListSkeleton rows={3} />;
  } else if (mutes.length === 0) {
    body = <EmptyBlock title={tr('没有生效中的禁言', 'No active mutes')} hint={tr('在帖子或评论上禁言作者后会出现在这里。', 'Mutes placed from a post or a comment show up here.')} />;
  } else {
    body = (
      <AdminGroup>
        {mutes.map((mute) => (
          <MuteRow key={mute.id} mute={mute} busy={lifting === mute.id} onLift={() => void lift(mute)} />
        ))}
      </AdminGroup>
    );
  }

  return (
    <AdminScreen title={tr('表白墙', 'Campus wall')} back={back} top sub={<WallTabBar tabs={tabs} tab="mutes" />}>
      {mutes && query.error ? <LoadFailed error={query.error} onRetry={() => void query.refresh()} /> : null}
      {body}
      <Footnote>
        {tr(
          '禁言只记录它来自哪条内容，不显示被禁言的人是谁。解除一条禁言只取消这一条。来自实名帖子或实名评论的禁言只能由职位高于作者的管理人员解除；施加在你自己身上的禁言由其他管理人员解除。',
          'A mute records only the item it came from, never who is muted. Lifting a mute removes that one only. A mute from a signed post or comment can be lifted only by an officer above its author, and a mute on you only by another officer.',
        )}
      </Footnote>
    </AdminScreen>
  );
}

/** Who did it: the officer with their title in the reader's language, or 系统 for an automatic hide. */
/** 由谁执行：管理人员及其头衔（按读者的语言），自动隐藏则为「系统」。 */
function ActorName({ action }: { action: WallAction }) {
  const tr = useTr();
  const titleOf = usePersonTitle();
  if (!action.actor) return <span className="font-medium text-stone-700">{tr('系统', 'System')}</span>;
  const title = titleOf(action.actor);
  return (
    <span className="font-medium text-wx-ink">
      {action.actor.displayName}
      {title ? <span className="ml-1 font-normal text-wx-meta">{title}</span> : null}
    </span>
  );
}

/** 发布前审核 rows carry the new mode in their excerpt; anything else is shown as written. */
/** 「发布前审核」的记录在摘录中写着新的模式；其他内容按原样显示。 */
function useExcerptText(): (action: WallAction) => string | null {
  const tr = useTr();
  return (action) => {
    if (action.action === 'set_review_mode' && (action.excerpt === 'all' || action.excerpt === 'off')) {
      return action.excerpt === 'all' ? tr('开启', 'On') : tr('关闭', 'Off');
    }
    return action.excerpt;
  };
}

/**
 * One line of 操作记录: who, what and when, the start of the content, where a move took the post (二手 · 出 →
 * 失物 · 捡到), and the officer's reason.
 * 「操作记录」中的一行：谁、做了什么、什么时候，内容的开头，移动把帖子从哪里移到哪里（「二手 · 出 → 失物 · 捡到」），以及管理人员填写的理由。
 */
export function LogRow({ action }: { action: WallAction }) {
  const tr = useTr();
  const excerptText = useExcerptText();
  const reveal = isRevealAction(action);
  const excerpt = excerptText(action);
  const reason = shownActionReason(action);
  const moved = wallMoveLine(action);
  return (
    <div className={`relative px-4 py-3 [content-visibility:auto] [contain-intrinsic-size:auto_96px] ${reveal ? 'bg-red-50' : ''}`}>
      {reveal ? <span aria-hidden className="absolute inset-y-0 left-0 w-[3px] bg-red-600" /> : null}
      <p className="flex flex-wrap items-baseline gap-x-1.5 gap-y-1 text-[15px]">
        <ActorName action={action} />
        <span className={reveal ? 'font-medium text-red-800' : 'text-stone-700'}>{tr(...WALL_ACTION_LABELS[action.action])}</span>
        <time dateTime={action.createdAt} className="ml-auto text-[12px] text-wx-meta">
          {formatRelative(action.createdAt)}
        </time>
      </p>
      {excerpt ? (
        <p className="mt-1 truncate text-[14px] text-stone-700">
          {action.targetType === 'comment' ? tr('评论：', 'Comment: ') : action.targetType === 'post' ? tr('帖子：', 'Post: ') : ''}「{excerpt}」
        </p>
      ) : null}
      {moved ? <p className="mt-0.5 text-[14px] text-stone-700 [overflow-wrap:anywhere]">{tr(...moved)}</p> : null}
      {reason ? (
        <p className="mt-0.5 whitespace-pre-wrap text-[14px] leading-relaxed text-stone-600 [overflow-wrap:anywhere]">
          {tr('理由：', 'Reason: ')}
          {reason}
        </p>
      ) : null}
    </div>
  );
}

type More = 'idle' | 'loading' | 'failed';

/**
 * 操作记录: what every officer did on the wall, newest first, read only for everyone. 查看作者 rows are red so none is
 * missed. Never names the author of anonymous content, not even on a reveal. More pages load as the end comes into view.
 * 「操作记录」：每位管理人员在表白墙上做了什么，最新的在前，对所有人都是只读的。「查看作者」的记录显示为红色，任何一条都不会被漏看。
 * 从不显示匿名内容的作者，查看作者的记录也不例外。列表末尾进入视野时加载更多。
 */
export function WallLogPanel({ tabs }: { tabs: readonly WallTab[] }) {
  const { tr, role, list } = useLabels();
  const back = useSectionBack();
  const query = useWallLog();
  const sentinel = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState<More>('idle');
  const page = query.data;
  const cursor = page?.nextCursor ?? null;
  const onlyLog = tabs.length === 1;

  async function loadMore() {
    if (!cursor || more === 'loading') return;
    setMore('loading');
    try {
      await loadMoreWallLog(cursor);
      setMore('idle');
    } catch {
      setMore('failed');
    }
  }
  const loadMoreRef = useRef(loadMore);
  useEffect(() => {
    loadMoreRef.current = loadMore;
  });

  // The next page loads as the end of the list comes near; a failure waits for the button.
  // 列表末尾接近时加载下一页；失败后等成员点按钮。
  useEffect(() => {
    const element = sentinel.current;
    if (!element || !cursor || more !== 'idle' || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) void loadMoreRef.current();
      },
      { rootMargin: '400px 0px' },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [cursor, more]);

  let body;
  if (!page) {
    body = query.error ? <LoadFailed error={query.error} onRetry={() => void query.refresh()} /> : <ListSkeleton rows={5} />;
  } else if (page.actions.length === 0) {
    body = <EmptyBlock title={tr('还没有操作记录', 'Nothing in the log yet')} hint={tr('审核、隐藏、移动分类、禁言和查看作者都会记录在这里。', 'Approvals, hides, moves, mutes and reveals are all recorded here.')} />;
  } else {
    body = (
      <AdminGroup>
        {page.actions.map((action) => (
          <LogRow key={action.id} action={action} />
        ))}
      </AdminGroup>
    );
  }

  return (
    <AdminScreen title={onlyLog ? tr('表白墙操作记录', 'Campus wall log') : tr('表白墙', 'Campus wall')} back={back} top sub={<WallTabBar tabs={tabs} tab="log" />}>
      {onlyLog ? (
        <Footnote>
          {tr(
            '你可以查看表白墙上每一次管理操作，但不能改动任何内容。匿名内容的作者不会出现在记录里。',
            'You can read every moderation action on the wall, but cannot change anything. Authors of anonymous content never appear in the log.',
          )}
        </Footnote>
      ) : null}
      {page && query.error ? <LoadFailed error={query.error} onRetry={() => void query.refresh()} /> : null}
      {body}
      {cursor ? (
        <div ref={sentinel} className="flex flex-col items-center gap-2 px-4 pt-4">
          {more === 'failed' ? <p className="text-[13px] text-red-700">{tr('加载失败，请重试', "Couldn't load. Try again.")}</p> : null}
          <Button variant="secondary" loading={more === 'loading'} onClick={() => void loadMore()}>
            {tr('加载更多', 'Load more')}
          </Button>
        </div>
      ) : null}
      {onlyLog ? null : (
        <Footnote>
          {tr(
            `${list(wallLogReaders().map(role))}都能看到这份记录。查看作者的记录只写理由和内容开头，不写作者。`,
            `Readers of this log: ${list(wallLogReaders().map(role))}. A reveal records the reason and the start of the content, never the author.`,
          )}
        </Footnote>
      )}
    </AdminScreen>
  );
}

/**
 * 设置: 发布前审核. Holders of wall.manage switch it; other moderators see where it stands, read only. Below it, what
 * moderators can and cannot see, in plain words.
 * 「设置」：发布前审核。持有 wall.manage 的人可以切换；其他管理员只能查看当前状态。下方用简单的话说明管理员能看到什么、不能看到什么。
 */
export function WallSettingsPanel({ tabs }: { tabs: readonly WallTab[] }) {
  const { tr, role, list } = useLabels();
  const back = useSectionBack();
  const viewedRole = useSessionStore((s) => s.member?.role ?? 'student');
  const manage = wallAbilities(viewedRole).manage;
  const query = useWallSettings();
  const [saving, setSaving] = useState(false);
  const labelId = useId();
  const managers = list(wallManagers().map(role));
  const revealers = list(wallRevealers().map(role));

  async function change(mode: WallReviewMode) {
    if (saving || !manage) return;
    setSaving(true);
    try {
      await saveWallSettings({ reviewMode: mode });
      toast(mode === 'all' ? tr('已开启发布前审核', 'Review before posting is on') : tr('已关闭发布前审核', 'Review before posting is off'));
    } catch (err) {
      toast(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  const settings = query.data;
  const on = settings?.reviewMode === 'all';
  let control;
  if (!settings) {
    control = query.error ? <LoadFailed error={query.error} onRetry={() => void query.refresh()} /> : <ListSkeleton rows={1} />;
  } else {
    control = (
      <AdminGroup
        title={tr('发布', 'Posting')}
        footer={
          manage
            ? tr(
                '开启后，每条帖子都要等管理员通过才会上墙。不开启时，含联系方式、链接或敏感词的帖子，需要看图的帖子，以及租房、捞人、避雷和活动仍然需要审核。修改会写进操作记录。',
                'When on, every post waits for a moderator before it reaches the wall. When off, posts with contact details, links, flagged words or images to check, and housing, looking-for, warning and event posts still wait. Changes go into the action log.',
              )
            : tr(`只有${managers}可以修改这项设置。`, `Only these roles can change this: ${managers}.`)
        }
      >
        {manage ? (
          <AdminCell
            label={<span id={labelId}>{tr('发布前审核', 'Review before posting')}</span>}
            trailing={<Switch checked={on} labelledBy={labelId} onChange={(next) => void change(next ? 'all' : 'off')} />}
            disabled={saving}
          />
        ) : (
          <AdminCell label={tr('发布前审核', 'Review before posting')} value={on ? tr('已开启', 'On') : tr('已关闭', 'Off')} />
        )}
      </AdminGroup>
    );
  }

  return (
    <AdminScreen title={tr('表白墙', 'Campus wall')} back={back} top sub={<WallTabBar tabs={tabs} tab="settings" />}>
      {control}
      <AdminGroup title={tr('关于匿名', 'About anonymity')}>
        <div className="space-y-2 px-4 py-3.5 text-[15px] leading-relaxed text-stone-700">
          <p>
            {tr(
              '帖子按分类匿名或实名：表白、树洞、求助和失物可以匿名，二手、搭子、租房和活动只能实名；评论由作者选择匿名或实名。管理员看不到匿名内容的作者，看到的和成员看到的一样。',
              'Posts are anonymous or signed as their category allows: crushes, vents, questions and lost-and-found can be anonymous, while buy & sell, buddies, housing and events are signed. Each comment is anonymous or signed, as its author chooses. Moderators never see who wrote anonymous content: they see what members see.',
            )}
          </p>
          <p>
            {tr(
              '所有管理员看到的队列都一样。你自己发的内容也会出现，但只能由其他管理员处理；职位不低于你的成员实名发表的内容，你只能通过、恢复或驳回投诉。',
              'Every moderator sees the same queue. Your own posts and comments appear in it too, but only another moderator can act on them. On anything signed by a member at or above your level, you can only approve it, restore it or dismiss its reports.',
            )}
          </p>
          <p>{tr('禁言施加在内容的作者身上，不显示是谁，也不会告诉你两条内容是否出自同一人。', 'A mute goes on the author of an item without showing who, and never tells you whether two items share an author.')}</p>
          <p>
            {tr(
              `只有${revealers}可以查看作者，必须填写理由，并留下所有表白墙管理人员都能看到的记录。`,
              `Only these roles can reveal an author, with a written reason and a record every wall officer can read: ${revealers}.`,
            )}
          </p>
        </div>
      </AdminGroup>
    </AdminScreen>
  );
}
