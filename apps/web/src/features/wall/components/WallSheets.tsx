import { useId, useState } from 'react';
import {
  WALL_MODERATION_REASON_MAX,
  WALL_MUTE_DAYS,
  WALL_REPORT_NOTE_MAX,
  WALL_REPORT_REASONS,
  isUrgentWallReport,
  wallTextLength,
  type WallMuteDays,
  type WallReportReason,
  type WallTargetType,
} from '@utmmsc/shared';
import { tr as translate, useTr } from '../../../shared/i18n/locale';
import { WALL_REPORT_REASON_LABELS, WALL_REPORT_SHEET_NOTE, WALL_RULES, WALL_RULES_INTRO, WALL_URGENT_REPORT_NOTE } from '../copy';
import { useWallStore } from '../state/wallStore';
import { SheetButton, WallSheet } from './WallSheet';

/** Cuts text to `max` code points, the unit the server counts in. */
/** 把文字截到 `max` 个码点，与服务器的计数单位一致。 */
export function limitWallText(text: string, max: number): string {
  return wallTextLength(text) <= max ? text : Array.from(text).slice(0, max).join('');
}

export { WALL_RULES, WALL_RULES_INTRO };

export function wallReportReasonLabel(reason: WallReportReason): string {
  const label = WALL_REPORT_REASON_LABELS[reason];
  return translate(label.zh, label.en);
}

function CheckMark() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5 text-brand-700" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="m5 12.5 4.5 4.5L19 7.5" />
    </svg>
  );
}

function NoteField({ id, value, max, placeholder, onChange }: { id: string; value: string; max: number; placeholder: string; onChange: (value: string) => void }) {
  return (
    <div className="mx-4 mt-3 rounded-xl bg-white px-4 py-3">
      <label htmlFor={id} className="sr-only">
        {placeholder}
      </label>
      <textarea
        id={id}
        value={value}
        rows={3}
        placeholder={placeholder}
        onChange={(event) => onChange(limitWallText(event.target.value, max))}
        className="block w-full resize-none bg-transparent text-[16px] leading-6 text-stone-900 outline-none placeholder:text-stone-400"
      />
      <p className="mt-1 text-right text-[12px] leading-4 text-stone-500" aria-hidden>
        {wallTextLength(value.trim())}/{max}
      </p>
    </div>
  );
}

export interface WallTarget {
  targetType: WallTargetType;
  targetId: string;
  /** The post the target is on; for a post, its own id. */
  /** 目标所在的帖子；目标是帖子时为它自己的 id。 */
  postId: string;
}

/**
 * 投诉: one of the ten reasons, the urgent ones first with a note that they come down before a moderator looks, and
 * an optional note. Reports for other reasons hide the content once WALL_AUTO_HIDE_REPORTS members made them; the
 * footer says both rules (WALL_REPORT_SHEET_NOTE), so the member knows what happens next.
 * 投诉：十个原因之一（紧急的在前，并注明会先撤下再由管理员处理），加可选的补充说明。其他原因的投诉满 WALL_AUTO_HIDE_REPORTS 位成员后
 * 内容会被隐藏；底部说明写明这两条规则（WALL_REPORT_SHEET_NOTE），让成员知道接下来会怎样。
 */
export function WallReportSheet({ target, onClose }: { target: WallTarget; onClose: () => void }) {
  const tr = useTr();
  const groupId = useId();
  const noteId = useId();
  const [reason, setReason] = useState<WallReportReason | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (!reason || busy) return;
    setBusy(true);
    const ok = await useWallStore.getState().report({ targetType: target.targetType, targetId: target.targetId, reason, note: note.trim() || null });
    setBusy(false);
    if (ok) onClose();
  }

  return (
    <WallSheet
      title={tr('投诉', 'Report')}
      onClose={onClose}
      footer={<SheetButton label={tr('提交', 'Submit')} busy={busy} disabled={!reason} onClick={() => void submit()} />}
    >
      <p id={groupId} className="px-4 pb-2 pt-3 text-[13px] leading-5 text-stone-600">
        {target.targetType === 'comment' ? tr('投诉这条评论的原因', 'Why are you reporting this comment?') : tr('投诉这条帖子的原因', 'Why are you reporting this post?')}
      </p>
      <div role="radiogroup" aria-labelledby={groupId} className="mx-4 overflow-hidden rounded-xl bg-white">
        {WALL_REPORT_REASONS.map((value, index) => {
          const checked = reason === value;
          return (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={checked}
              onClick={() => setReason(value)}
              className={`flex min-h-14 w-full items-center justify-between gap-3 px-4 py-2 text-left text-[16px] text-stone-900 active:bg-stone-50 ${index > 0 ? 'border-t-[0.5px] border-stone-200' : ''}`}
            >
              <span className="min-w-0">
                <span className="block leading-6">{wallReportReasonLabel(value)}</span>
                {isUrgentWallReport(value) ? <span className="block text-[12px] leading-4 text-stone-500">{tr(WALL_URGENT_REPORT_NOTE.zh, WALL_URGENT_REPORT_NOTE.en)}</span> : null}
              </span>
              {checked ? <CheckMark /> : null}
            </button>
          );
        })}
      </div>
      <NoteField id={noteId} value={note} max={WALL_REPORT_NOTE_MAX} placeholder={tr('补充说明（选填）', 'Add a note (optional)')} onChange={setNote} />
      <p className="px-5 pb-2 pt-3 text-[12px] leading-5 text-stone-500">
        {tr(WALL_REPORT_SHEET_NOTE.zh, WALL_REPORT_SHEET_NOTE.en)}
      </p>
    </WallSheet>
  );
}

/**
 * 隐藏 for a moderator from the member pages: an optional reason, which the author is told. The author is never
 * named here; the server finds them.
 * 管理员在成员页面上的「隐藏」：可选的理由，会告知作者。这里从不显示作者；由服务器找到他。
 */
export function WallHideSheet({ target, onClose, onHidden }: { target: WallTarget; onClose: () => void; onHidden?: () => void }) {
  const tr = useTr();
  const noteId = useId();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (busy) return;
    setBusy(true);
    const store = useWallStore.getState();
    const ok = target.targetType === 'post' ? await store.moderatePost(target.targetId, reason) : await store.moderateComment(target.postId, target.targetId, reason);
    setBusy(false);
    if (!ok) return;
    onClose();
    onHidden?.();
  }

  return (
    <WallSheet
      title={target.targetType === 'post' ? tr('隐藏这条帖子', 'Hide this post') : tr('隐藏这条评论', 'Hide this comment')}
      onClose={onClose}
      footer={<SheetButton danger label={tr('隐藏', 'Hide')} busy={busy} disabled={false} onClick={() => void submit()} />}
    >
      <p className="px-4 pb-1 pt-3 text-[13px] leading-5 text-stone-600">
        {target.targetType === 'post'
          ? tr('隐藏后其他成员都看不到它，作者会收到通知和下面的理由。之后可以在管理后台恢复。', "Once hidden, other members can't see it. The author is told, with the reason below. You can restore it from the admin pages.")
          : tr('隐藏后其他成员都看不到它，作者会收到通知和下面的理由。管理员仍能看到它并标为已隐藏，之后可以恢复。', "Once hidden, other members can't see it. The author is told, with the reason below. Moderators still see it marked as hidden and can restore it.")}
      </p>
      <NoteField id={noteId} value={reason} max={WALL_MODERATION_REASON_MAX} placeholder={tr('理由（选填，作者可见）', 'Reason (optional, shown to the author)')} onChange={setReason} />
    </WallSheet>
  );
}

function muteLabel(days: WallMuteDays): string {
  if (days === null) return translate('直到解除', 'Until lifted');
  return translate(`${days} 天`, days === 1 ? '1 day' : `${days} days`);
}

/**
 * 禁言作者: how long and a required reason. The sheet says nothing about who the author is, and the server's answer
 * does not either; the mute is placed on whoever wrote the item.
 * 「禁言作者」：时长和必填的理由。面板不透露作者是谁，服务器的回复也不会；禁言施加在内容的作者身上。
 */
export function WallMuteSheet({ target, onClose }: { target: WallTarget; onClose: () => void }) {
  const tr = useTr();
  const groupId = useId();
  const noteId = useId();
  const [days, setDays] = useState<WallMuteDays>(1);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const trimmed = reason.trim();

  async function submit() {
    if (!trimmed || busy) return;
    setBusy(true);
    const ok = await useWallStore.getState().muteAuthor({ targetType: target.targetType, targetId: target.targetId, days, reason: trimmed });
    setBusy(false);
    if (ok) onClose();
  }

  return (
    <WallSheet
      title={tr('禁言作者', 'Mute the author')}
      onClose={onClose}
      footer={<SheetButton danger label={tr('禁言', 'Mute')} busy={busy} disabled={!trimmed} onClick={() => void submit()} />}
    >
      <p className="px-4 pb-2 pt-3 text-[13px] leading-5 text-stone-600">
        {tr('禁言期间，作者不能在表白墙发帖、评论或心动。作者会收到通知和理由，但看不到是谁处理的。', "While muted, the author can't post, comment or like on the wall. They are told, with the reason, but not who did it.")}
      </p>
      <p id={groupId} className="sr-only">
        {tr('禁言时长', 'How long')}
      </p>
      <div role="radiogroup" aria-labelledby={groupId} className="flex flex-wrap gap-2 px-4">
        {WALL_MUTE_DAYS.map((value) => {
          const checked = days === value;
          return (
            <button
              key={String(value)}
              type="button"
              role="radio"
              aria-checked={checked}
              onClick={() => setDays(value)}
              className={`min-h-10 rounded-full px-4 text-[14px] transition-colors ${checked ? 'bg-brand-700 text-white' : 'bg-white text-stone-800 active:bg-stone-100'}`}
            >
              {muteLabel(value)}
            </button>
          );
        })}
      </div>
      <NoteField id={noteId} value={reason} max={WALL_MODERATION_REASON_MAX} placeholder={tr('理由（必填，作者可见）', 'Reason (required, shown to the author)')} onChange={setReason} />
    </WallSheet>
  );
}

/** The seven rules (copy.ts), shown on the first visit and linked from the composer. */
/** 七条公约（copy.ts），第一次进入时显示，发帖页中也有链接。 */
export function WallRulesSheet({ onClose, confirmLabel }: { onClose: () => void; confirmLabel?: string }) {
  const tr = useTr();
  return (
    <WallSheet
      title={tr('表白墙公约', 'Wall rules')}
      onClose={onClose}
      closeLabel={tr('关闭', 'Close')}
      footer={<SheetButton label={confirmLabel ?? tr('我知道了', 'Got it')} busy={false} disabled={false} onClick={onClose} />}
    >
      <p className="px-5 pb-1 pt-4 text-[14px] leading-6 text-stone-700">
        {tr(WALL_RULES_INTRO.zh, WALL_RULES_INTRO.en)}
      </p>
      <ol className="space-y-3 px-5 pb-4 pt-2">
        {WALL_RULES.map((rule, index) => (
          <li key={rule.zh} className="flex gap-3 text-[15px] leading-6 text-stone-900">
            <span aria-hidden className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-50 text-[13px] font-semibold text-brand-700">
              {index + 1}
            </span>
            <span>{tr(rule.zh, rule.en)}</span>
          </li>
        ))}
      </ol>
    </WallSheet>
  );
}
