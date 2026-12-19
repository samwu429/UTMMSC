import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import {
  WALL_DAILY_REVEALS,
  WALL_MODERATION_REASON_MAX,
  WALL_MUTE_DAYS,
  WALL_REVEAL_REASON_MIN,
  wallTextLength,
  type WallMuteDays,
  type WallPerson,
  type WallQueueItem,
  type WallReportReason,
} from '@utmmsc/shared';
import { useLabels, useTr } from '../../../shared/i18n/locale';
import { Button } from '../../../shared/ui/Button';
import { useBackToClose } from '../../../shared/ui/overlayHistory';
import { MemberAvatar } from '../../profile/InitialAvatar';
import { wallErrorMessage } from '../../wall/errors';
import { FilterChips } from '../ui/Choices';
import { overlayOpened } from '../ui/overlayGate';
import { wallAdminApi } from './api';
import { wallLogReaders } from './wallAccess';
import { noteRevealLogged } from './wallData';
import { WALL_REASON_LABELS, muteDaysLabel } from './wallLabels';
import { usePersonTitle } from './wallParts';
import { isSignedItem, itemTarget, reasonEntries } from './wallQueue';

/**
 * The sheets of the 表白墙 section: a reason for 拒绝 or 隐藏, a mute with its length and reason, and 查看作者
 * (移到其他分类 is in WallMoveSheet.tsx, on the same frame). Each is a bottom sheet on phones and a centred dialog on
 * desktop, like TypedConfirmSheet; back, Esc and a tap outside close it (not while a request is on its way). A failed
 * request keeps the sheet open with the server's reason.
 * 表白墙板块的弹出层：「拒绝」或「隐藏」的理由、带时长和理由的禁言，以及「查看作者」（「移到其他分类」在 WallMoveSheet.tsx 中，使用同一个框架）。
 * 与 TypedConfirmSheet 一样，手机上是底部弹出层，桌面上是居中的对话框；返回、Esc 和点按外部会关闭它（请求进行中时除外）。请求失败时弹出层保持打开，
 * 并显示服务器给出的原因。
 */

const FIELD =
  'w-full resize-none rounded-lg border border-stone-300 bg-white px-3 py-2.5 text-[16px] leading-relaxed text-stone-900 caret-brand-700 outline-none focus:border-brand-800 focus:ring-2 focus:ring-brand-100';

export function WallSheet({ title, busy, onClose, children, footer }: { title: string; busy: boolean; onClose: () => void; children: ReactNode; footer: ReactNode }) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  const busyRef = useRef(busy);
  const pressStartedOnBackdrop = useRef(false);
  useLayoutEffect(() => {
    closeRef.current = onClose;
    busyRef.current = busy;
  });

  // While a request is on its way the sheet stays, so its answer has somewhere to land.
  // 请求进行期间弹出层保持打开，结果才有地方显示。
  useBackToClose(() => {
    if (!busyRef.current) closeRef.current();
  });
  useEffect(() => overlayOpened(), []);

  useEffect(() => {
    panelRef.current?.focus({ preventScroll: true });
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || busyRef.current) return;
      event.preventDefault();
      closeRef.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  return createPortal(
    <div
      className="wx-fade fixed inset-0 z-[70] flex items-end justify-center bg-black/40 lg:items-center lg:p-6"
      onPointerDown={(event) => {
        pressStartedOnBackdrop.current = event.target === event.currentTarget;
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget && pressStartedOnBackdrop.current && !busy) onClose();
        pressStartedOnBackdrop.current = false;
      }}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="wx-slide-up flex max-h-[calc(100dvh-var(--safe-top)-1.5rem)] w-full max-w-2xl flex-col rounded-t-2xl bg-white outline-none lg:max-h-[85dvh] lg:max-w-md lg:rounded-2xl"
      >
        <div className="overflow-y-auto overscroll-contain px-4 pt-3 lg:px-6 lg:pt-6">
          <div aria-hidden className="mx-auto mb-3 h-1 w-10 rounded-full bg-stone-200 lg:hidden" />
          <h2 id={titleId} className="text-[17px] font-semibold text-brand-800">
            {title}
          </h2>
          {children}
        </div>
        <div className="px-4 pt-3 lg:px-6" style={{ paddingBottom: 'max(1.25rem, var(--safe-bottom))' }}>
          {footer}
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** A text field with its code-point counter, counted as the server counts. */
/** 带码点计数的文本框，按服务器的方式计数。 */
export function ReasonField({ value, onChange, label, placeholder, max }: { value: string; onChange: (next: string) => void; label: string; placeholder?: string; max: number }) {
  const tr = useTr();
  const counterId = useId();
  const length = wallTextLength(value.trim());
  const over = length > max;
  return (
    <label className="mt-3 block">
      <span className="text-[13px] font-medium text-stone-600">{label}</span>
      <textarea
        value={value}
        onChange={(event) => onChange(event.target.value)}
        rows={3}
        placeholder={placeholder}
        aria-describedby={counterId}
        className={`${FIELD} mt-1.5 min-h-[88px]`}
      />
      <span id={counterId} aria-live="polite" className={`mt-1 block text-right text-[12px] tabular-nums ${over ? 'text-red-700' : 'text-wx-meta'}`}>
        {over ? tr(`不能超过 ${max} 字`, `${max} characters at most`) : `${length}/${max}`}
      </span>
    </label>
  );
}

/**
 * Report reasons the author reads as given when they come back as a hide or reject reason. 这是关于我 is left out: it
 * would tell the author that the person written about complained. 其他 says nothing.
 * 作为隐藏或拒绝理由时作者会原样看到的投诉原因。不包括「这是关于我」：它会让作者知道是被写到的人投诉的。「其他」没有任何信息，也不包括。
 */
const QUICK_REASONS: readonly WallReportReason[] = ['privacy', 'harassment', 'sexual', 'threat', 'scam', 'cheating', 'spam', 'rumour'];

/** Quick reasons a moderator taps instead of typing: the item's report reasons first, then a few common ones. */
/** 管理员可以直接点选的快捷理由：先是这一条的投诉原因，再是几个常用原因。 */
export function quickReasons(item: Pick<WallQueueItem, 'reports'>): WallReportReason[] {
  const reported = item.reports ? reasonEntries(item.reports).map(([reason]) => reason) : [];
  const rest: WallReportReason[] = ['harassment', 'privacy', 'scam', 'spam'];
  return [...reported.filter((reason) => QUICK_REASONS.includes(reason)), ...rest.filter((reason) => !reported.includes(reason))];
}

export interface WallReasonSheetProps {
  item: WallQueueItem;
  mode: 'reject' | 'hide';
  busy: boolean;
  onConfirm: (reason: string | null) => Promise<boolean>;
  onClose: () => void;
}

/**
 * 拒绝 or 隐藏 with an optional reason the author reads in 我的帖子 (without learning who decided). Quick reasons fill
 * the field from the report reasons.
 * 「拒绝」或「隐藏」，可填写理由，作者会在「我的帖子」中看到（但不会知道是谁处理的）。快捷理由取自投诉原因。
 */
export function WallReasonSheet({ item, mode, busy, onConfirm, onClose }: WallReasonSheetProps) {
  const tr = useTr();
  const [reason, setReason] = useState('');
  const length = wallTextLength(reason.trim());
  const tooLong = length > WALL_MODERATION_REASON_MAX;
  const isComment = item.targetType === 'comment';
  const title =
    mode === 'reject' ? tr('拒绝这条帖子', 'Reject this post') : isComment ? tr('隐藏这条评论', 'Hide this comment') : tr('隐藏这条帖子', 'Hide this post');

  return (
    <WallSheet
      title={title}
      busy={busy}
      onClose={onClose}
      footer={
        <div className="grid grid-cols-2 gap-2">
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            {tr('取消', 'Cancel')}
          </Button>
          <Button variant="danger" loading={busy} disabled={tooLong} onClick={() => void onConfirm(reason.trim() || null)}>
            {mode === 'reject' ? tr('拒绝', 'Reject') : tr('隐藏', 'Hide')}
          </Button>
        </div>
      }
    >
      <p className="mt-2 text-[14px] leading-relaxed text-stone-600">
        {mode === 'reject'
          ? tr('作者会收到通知，并看到你填写的原因，但不会知道是谁处理的。', 'The author is told and sees the reason you give, but never who decided.')
          : tr(
              '内容会从表白墙上撤下，其上未处理的投诉一并处理。作者会收到通知并看到原因，但不会知道是谁处理的。可以随时恢复。',
              'It comes off the wall and its open reports are settled. The author is told and sees the reason, but never who decided. You can restore it at any time.',
            )}
      </p>
      <div className="-mx-3 mt-3">
        <div className="flex flex-wrap gap-1.5 px-3">
          {quickReasons(item).map((key) => {
            const label = tr(...WALL_REASON_LABELS[key]);
            const chosen = reason.trim() === label;
            return (
              <button
                key={key}
                type="button"
                aria-pressed={chosen}
                onClick={() => setReason(label)}
                className={`min-h-9 rounded-full border px-3 text-[14px] ${chosen ? 'border-brand-700 bg-brand-50 text-brand-800' : 'border-stone-300 bg-white text-stone-700'}`}
              >
                {label}
              </button>
            );
          })}
        </div>
      </div>
      <ReasonField value={reason} onChange={setReason} label={tr('原因（选填）', 'Reason (optional)')} max={WALL_MODERATION_REASON_MAX} />
    </WallSheet>
  );
}

type MuteChoice = '1' | '7' | '30' | 'forever';

function choiceOf(days: WallMuteDays): MuteChoice {
  return days === null ? 'forever' : (String(days) as MuteChoice);
}

function daysOf(choice: MuteChoice): WallMuteDays {
  return WALL_MUTE_DAYS.find((days) => choiceOf(days) === choice) ?? 1;
}

export interface WallMuteSheetProps {
  item: WallQueueItem;
  busy: boolean;
  onConfirm: (days: WallMuteDays, reason: string) => Promise<boolean>;
  onClose: () => void;
}

/**
 * 禁言作者: placed on whoever wrote this item, without showing who that is. A length and a reason are required; the
 * author is told both.
 * 「禁言作者」：施加在这条内容的作者身上，但不显示是谁。必须选择时长并填写理由；作者会看到这两项。
 */
export function WallMuteSheet({ item, busy, onConfirm, onClose }: WallMuteSheetProps) {
  const tr = useTr();
  const [choice, setChoice] = useState<MuteChoice>('7');
  const [reason, setReason] = useState('');
  const length = wallTextLength(reason.trim());
  const ready = length > 0 && length <= WALL_MODERATION_REASON_MAX;

  return (
    <WallSheet
      title={tr('禁言作者', 'Mute the author')}
      busy={busy}
      onClose={onClose}
      footer={
        <div className="grid grid-cols-2 gap-2">
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            {tr('取消', 'Cancel')}
          </Button>
          <Button variant="danger" loading={busy} disabled={!ready} onClick={() => void onConfirm(daysOf(choice), reason.trim())}>
            {tr('禁言', 'Mute')}
          </Button>
        </div>
      }
    >
      <p className="mt-2 text-[14px] leading-relaxed text-stone-600">
        {isSignedItem(item)
          ? tr(
              '禁言期间，作者不能发帖、评论或心动。作者会收到通知，看到时长和原因。',
              'While muted, the author cannot post, comment or send hearts. They are told the length and the reason.',
            )
          : tr(
              '禁言施加在写这条内容的人身上，你不会看到是谁。禁言期间对方不能发帖、评论或心动，并会收到通知，看到时长和原因。',
              'The mute goes on whoever wrote this, and you never see who that is. While muted they cannot post, comment or send hearts, and they are told the length and the reason.',
            )}
      </p>
      <p className="mt-3 text-[13px] font-medium text-stone-600">{tr('时长', 'Length')}</p>
      <div className="-mx-4 mt-1 lg:-mx-6">
        <FilterChips<MuteChoice>
          inset="px-4 lg:px-6"
          label={tr('禁言时长', 'Mute length')}
          value={choice}
          onChange={setChoice}
          options={WALL_MUTE_DAYS.map((days) => ({ value: choiceOf(days), label: tr(...muteDaysLabel(days)) }))}
        />
      </div>
      <ReasonField value={reason} onChange={setReason} label={tr('原因（必填）', 'Reason (required)')} max={WALL_MODERATION_REASON_MAX} />
    </WallSheet>
  );
}

/**
 * The member a reveal named, shown in the sheet and nowhere else: avatar, name, title and a link to the profile.
 * 查看作者得到的成员，只显示在弹出层中：头像、名字、头衔和资料链接。
 */
export function RevealedMember({ member }: { member: WallPerson }) {
  const tr = useTr();
  const title = usePersonTitle()(member);
  return (
    <div className="mt-4 flex items-center gap-3 rounded-xl bg-stone-50 px-3.5 py-3 ring-1 ring-inset ring-stone-200">
      <MemberAvatar name={member.displayName} avatarKey={member.avatarKey} className="h-12 w-12 text-[17px]" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-[17px] font-medium text-wx-ink">{member.displayName}</p>
        {title ? <p className="text-[13px] text-wx-meta">{title}</p> : null}
      </div>
      <Link to={`/directory/${encodeURIComponent(member.id)}`} className="inline-flex min-h-11 shrink-0 items-center rounded-lg px-3 text-[15px] font-medium text-brand-800 active:bg-stone-100">
        {tr('查看资料', 'Profile')}
      </Link>
    </div>
  );
}

/**
 * What the reveal sheet says when the server refuses: wall_reveal_reason, wall_reveal_limit, wall_reveal_signed (the
 * item is a signed post or comment, whose author is already shown) or anything else. It goes through errorMessage(), whose
 * English for wall refusals lives in shared/api/errors/wall.ts; should the server's wording have no entry there, the
 * English of its code is used, so an English reader never gets the Chinese. The refusal names nobody.
 * 查看作者被服务器拒绝时弹出层显示的文字：wall_reveal_reason、wall_reveal_limit、wall_reveal_signed（这是实名帖子或实名评论，作者已经显示）
 * 或其他任何拒绝。它经由 errorMessage() 翻译，表白墙拒绝提示的英文在 shared/api/errors/wall.ts 中；如果服务器的措辞在那里没有对应，
 * 就使用错误代码的英文，英文用户因此不会看到中文。拒绝提示不会说出任何人。
 */
export function revealErrorText(error: unknown): string {
  return wallErrorMessage(error);
}

/**
 * 查看作者, for holders of wall.reveal. It first says what it costs: the reveal is written to 操作记录 with the
 * officer's name, the start of the content and the reason, and everyone who reads that log sees it. A reason is
 * required. Only then is the member shown, in this sheet only: the answer is kept in this component's state and
 * goes when the sheet closes, never into the admin cache or any list.
 * 「查看作者」，供持有 wall.reveal 的人使用。先说明代价：这次查看会连同查看人的名字、内容的开头和理由写入「操作记录」，所有能查看该记录的人
 * 都会看到。必须填写理由。之后才显示成员，而且只显示在这个弹出层中：结果保存在该组件的状态里，弹出层关闭即消失，绝不进入管理后台缓存或任何列表。
 */
export function WallRevealSheet({ item, onClose }: { item: WallQueueItem; onClose: () => void }) {
  const { tr, role, list } = useLabels();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [member, setMember] = useState<WallPerson | null>(null);
  const length = wallTextLength(reason.trim());
  const ready = length >= WALL_REVEAL_REASON_MIN && length <= WALL_MODERATION_REASON_MAX;
  const readers = list(wallLogReaders().map(role));

  async function reveal() {
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    try {
      const { targetType, targetId } = itemTarget(item);
      const res = await wallAdminApi.reveal({ targetType, targetId, reason: reason.trim() });
      noteRevealLogged();
      setMember(res.member);
    } catch (err) {
      setError(revealErrorText(err));
    } finally {
      setBusy(false);
    }
  }

  if (member) {
    return (
      <WallSheet
        title={tr('作者', 'Author')}
        busy={false}
        onClose={onClose}
        footer={
          <Button block onClick={onClose}>
            {tr('关闭', 'Close')}
          </Button>
        }
      >
        <p className="mt-2 text-[14px] leading-relaxed text-stone-600">
          {tr('这次查看已写入操作记录。作者只显示在这里，关闭后不会保留。', 'This reveal is in the action log. The author is shown only here and is not kept after you close this.')}
        </p>
        <RevealedMember member={member} />
      </WallSheet>
    );
  }

  return (
    <WallSheet
      title={tr('查看作者', 'Reveal the author')}
      busy={busy}
      onClose={onClose}
      footer={
        <>
          {error ? (
            <p role="alert" className="mb-2 text-[14px] text-red-700">
              {error}
            </p>
          ) : null}
          <div className="grid grid-cols-2 gap-2">
            <Button variant="secondary" onClick={onClose} disabled={busy}>
              {tr('取消', 'Cancel')}
            </Button>
            <Button variant="danger" loading={busy} disabled={!ready} onClick={() => void reveal()}>
              {tr('记录并查看', 'Log and reveal')}
            </Button>
          </div>
        </>
      }
    >
      <div className="mt-2 space-y-2 text-[14px] leading-relaxed text-stone-700">
        <p>{tr('匿名是表白墙对每位成员的承诺。只在骚扰、威胁等严重情况下查看作者。', 'Anonymity is the promise the wall makes to every member. Reveal an author only for harassment, threats or something as serious.')}</p>
        <p className="rounded-lg bg-amber-50 px-3 py-2.5 text-amber-900">
          {tr(
            `这次查看会写入操作记录：你的名字、这条内容的开头和你填写的理由。${readers}都能看到这条记录。`,
            `This goes into the action log with your name, the start of the content and your reason. Everyone who reads that log sees it: ${readers}.`,
          )}
        </p>
        <p className="text-[13px] text-wx-meta">
          {tr(
            `作者只显示在这个窗口里，不会写进记录，也不会保留。24 小时内最多查看 ${WALL_DAILY_REVEALS} 次。`,
            `The author is shown only in this window, never written to the log and not kept. At most ${WALL_DAILY_REVEALS} reveals in 24 hours.`,
          )}
        </p>
      </div>
      <ReasonField
        value={reason}
        onChange={setReason}
        label={tr(`理由（至少 ${WALL_REVEAL_REASON_MIN} 个字）`, `Reason (at least ${WALL_REVEAL_REASON_MIN} characters)`)}
        placeholder={tr('例如：多次发帖骚扰同一位同学', 'For example: repeated posts harassing one member')}
        max={WALL_MODERATION_REASON_MAX}
      />
    </WallSheet>
  );
}
