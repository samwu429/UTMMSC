import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { WALL_DAILY_POSTS, WALL_POST_MAX, WALL_THEMES, WALL_TO_MAX, findWallContacts, normalizeWallText, wallTextLength, type WallTheme } from '@utmmsc/shared';
import { formatEventTime } from '../../../shared/format/time';
import { useTr } from '../../../shared/i18n/locale';
import { toast } from '../../../shared/ui/toast';
import { useStatusBarColor } from '../../../shared/ui/useStatusBarColor';
import { useAutoGrow } from '../../chat/composer/useAutoGrow';
import { MomentsLiveRegion } from '../../moments/announce';
import { WALL_ROOT, WallTopBar } from '../components/WallChrome';
import { WallRulesSheet, limitWallText } from '../components/WallSheets';
import { LockIcon, ShieldIcon } from '../components/icons';
import { WALL_HOME_PATH, afterWallPublish } from '../model';
import { useWallBack } from '../navigation';
import { setWallRulesAgreed, wallRulesAgreed } from '../rulesConsent';
import { isMuted, useWallStore } from '../state/wallStore';
import { WALL_PAPER, wallThemeColors } from '../theme';

const DEFAULT_THEME: WallTheme = 'plum';

/** A calm notice by the card: a warning (muted, the daily limit, contact details) or information (review mode). */
/** 卡片旁安静的提示：警告（被禁言、每日上限、含联系方式）或说明（发布前审核）。 */
function Banner({ tone, children }: { tone: 'warn' | 'info'; children: ReactNode }) {
  return (
    <div role={tone === 'warn' ? 'alert' : 'status'} className={`rounded-xl px-4 py-3 text-[14px] leading-5 ${tone === 'warn' ? 'bg-amber-50 text-amber-900' : 'bg-white/70 text-stone-700'}`}>
      {children}
    </div>
  );
}

/**
 * 写表白: an optional 致 line and the body written straight onto the card, which takes the chosen colour as it is
 * picked, so what is written is what goes up. A live counter, a hint when contact details would send it to review,
 * the review-mode note, the rules box the first time, and the reassurance that no member can see who wrote it.
 * A mute or the daily limit says so and keeps 发布 off. The draft stays in memory until it is posted.
 * 写表白：可选的「致」一行和正文直接写在卡片上，卡片随所选颜色即时变化，所见即所发。实时字数、含联系方式需要审核时的提示、
 * 发布前审核的说明、第一次发表时的公约勾选，以及「其他成员看不到你是谁」的说明。被禁言或达到每日上限时会说明，并保持「发布」不可用。
 * 草稿保存在内存中，直到发出。
 */
export function WallComposerPage() {
  const tr = useTr();
  const navigate = useNavigate();
  const goBack = useWallBack(WALL_HOME_PATH);
  const draft = useWallStore((s) => s.draft);
  const viewer = useWallStore((s) => s.viewer);
  const resets = useWallStore((s) => s.resets);
  const [agreed, setAgreed] = useState(wallRulesAgreed);
  const [askAgree] = useState(() => !wallRulesAgreed());
  const [rulesOpen, setRulesOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  // False once the composer is gone (取消 or Back while 发布 was on its way), so its answer moves nobody.
  // 写表白页面离开后（「发布」途中点了「取消」或返回）为 false，它的结果因此不会把任何人带走。
  const openRef = useRef(true);
  const toId = useId();
  const bodyId = useId();
  const counterId = useId();
  const swatchesId = useId();
  useStatusBarColor(WALL_PAPER);

  const to = draft?.to ?? '';
  const body = draft?.body ?? '';
  const theme = draft?.theme ?? DEFAULT_THEME;
  const colors = wallThemeColors(theme);
  const length = wallTextLength(normalizeWallText(body));
  const tooLong = length > WALL_POST_MAX;
  const hasContact = findWallContacts(`${to}\n${body}`).length > 0;
  const muted = isMuted(viewer, Date.now());
  const outOfPosts = viewer?.postsLeft === 0;
  const canPublish = length > 0 && !tooLong && !muted && !outOfPosts && agreed && !busy;

  useAutoGrow(bodyRef, body, { maxLines: 40 });

  // The viewer (mute, review mode, posts left) comes with the wall's first page; asked again after a role change
  // dropped it. The draft is kept through that.
  // 查看者信息（禁言、审核模式、剩余条数）随表白墙第一页一起返回；身份改变将其清除后重新请求。草稿在此期间保留。
  useEffect(() => {
    if (!useWallStore.getState().viewer) void useWallStore.getState().loadList('latest');
  }, [resets]);

  useEffect(() => {
    if (!useWallStore.getState().draft?.body) bodyRef.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    openRef.current = true;
    return () => {
      openRef.current = false;
    };
  }, []);

  const update = (patch: { to?: string; body?: string; theme?: WallTheme }) => {
    setError(null);
    useWallStore.getState().updateDraft(patch);
  };

  async function publish() {
    if (!canPublish) return;
    setBusy(true);
    setError(null);
    const outcome = await useWallStore.getState().publish();
    const stillOpen = openRef.current;
    if (stillOpen) setBusy(false);
    if (outcome.status === 'failed') {
      if (outcome.message && stillOpen) setError(outcome.message);
      return;
    }
    const next = afterWallPublish({ status: outcome.status, postId: outcome.post.id }, stillOpen);
    if (next.toast === 'review') toast(tr('已提交审核，通过后就会上墙', "Sent for review. It goes up once it's approved."), { ms: 2500 });
    else if (next.toast === 'posted') toast(tr('表白已发布', 'Your confession is posted'));
    if (next.go) navigate(next.go, { replace: true, state: outcome.status === 'published' ? { from: 'wall' } : undefined });
  }

  const mutedUntil = viewer?.mutedUntil;
  const mutedText = !muted
    ? null
    : mutedUntil === 'forever'
      ? tr('你已被禁言，直到管理员解除，暂时不能发表白。', "You're muted until a moderator lifts it, so you can't post for now.")
      : tr(`你已被禁言，${mutedUntil ? formatEventTime(mutedUntil) : ''} 后可以再发表白。`, `You're muted. You can post again after ${mutedUntil ? formatEventTime(mutedUntil) : 'it ends'}.`);

  return (
    <div className="min-h-[100dvh]" style={WALL_ROOT}>
      <WallTopBar
        title={tr('写表白', 'Write a confession')}
        backLabel=""
        onBack={goBack}
        leading={
          <button type="button" onClick={goBack} className="relative z-10 flex h-11 items-center px-4 text-[16px] text-stone-700 active:opacity-60">
            {tr('取消', 'Cancel')}
          </button>
        }
        trailing={
          <button
            type="button"
            onClick={() => void publish()}
            disabled={!canPublish}
            className="mr-2 flex h-8 min-w-16 items-center justify-center rounded-full bg-brand-700 px-4 text-[15px] font-medium text-white transition-opacity active:opacity-90 disabled:bg-stone-300 disabled:text-white"
          >
            {busy ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent motion-reduce:animate-none" aria-hidden /> : tr('发布', 'Post')}
            {busy ? <span className="sr-only">{tr('发布中', 'Posting')}</span> : null}
          </button>
        }
      />
      <main className="mx-auto max-w-[640px] space-y-4 px-4 pt-4" style={{ paddingBottom: 'calc(32px + var(--safe-bottom))' }}>
        {mutedText ? (
          <Banner tone="warn">
            {mutedText}
            {viewer?.muteReason ? <span className="mt-1 block text-amber-800">{tr(`理由：${viewer.muteReason}`, `Reason: ${viewer.muteReason}`)}</span> : null}
          </Banner>
        ) : outOfPosts ? (
          <Banner tone="warn">{tr(`24 小时内最多发 ${WALL_DAILY_POSTS} 条表白，晚点再来吧。`, `You can post up to ${WALL_DAILY_POSTS} confessions in 24 hours. Come back a bit later.`)}</Banner>
        ) : viewer?.reviewMode === 'all' ? (
          <Banner tone="info">{tr('表白墙目前开启了发布前审核，管理员通过后才会上墙。', 'Posts are reviewed right now, so yours goes up once a moderator approves it.')}</Banner>
        ) : null}

        <div className="rounded-[14px] px-5 pb-3 pt-4 shadow-[0_1px_2px_rgba(42,16,68,0.06),0_4px_16px_rgba(42,16,68,0.05)] transition-colors duration-300 motion-reduce:transition-none" style={{ backgroundColor: colors.bg, color: colors.text }}>
          <label htmlFor={toId} className="sr-only">
            {tr('致（选填）', 'To (optional)')}
          </label>
          <input
            id={toId}
            value={to}
            maxLength={WALL_TO_MAX * 2}
            onChange={(event) => update({ to: limitWallText(event.target.value.replace(/[\r\n]+/g, ' '), WALL_TO_MAX) })}
            placeholder={tr('致 …（选填）', 'To … (optional)')}
            enterKeyHint="next"
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                event.preventDefault();
                bodyRef.current?.focus();
              }
            }}
            className="block w-full bg-transparent py-1 text-[14px] leading-6 tracking-[0.08em] outline-none placeholder:opacity-60"
            style={{ color: colors.accent }}
          />
          <div className="my-2 h-px" style={{ backgroundColor: colors.line }} aria-hidden />
          <label htmlFor={bodyId} className="sr-only">
            {tr('表白内容', 'Your confession')}
          </label>
          <textarea
            id={bodyId}
            ref={bodyRef}
            value={body}
            rows={8}
            aria-describedby={counterId}
            onChange={(event) => update({ body: event.target.value })}
            placeholder={tr('写下想说的话…', 'Write what you want to say…')}
            className="block min-h-[208px] w-full resize-none bg-transparent text-[16.5px] leading-[1.7] outline-none placeholder:opacity-60"
          />
          <p id={counterId} className={`pt-1 text-right text-[12px] tabular-nums ${tooLong ? 'font-medium text-wx-red' : 'opacity-60'}`}>
            <span className="sr-only">{tr('字数', 'Characters')} </span>
            {length}/{WALL_POST_MAX}
          </p>
        </div>

        <div>
          <p id={swatchesId} className="mb-2 px-1 text-[13px] text-stone-600">
            {tr('卡片颜色', 'Card colour')}
          </p>
          <div role="radiogroup" aria-labelledby={swatchesId} className="flex flex-wrap gap-3 px-1">
            {WALL_THEMES.map((value) => {
              const swatch = wallThemeColors(value);
              const checked = value === theme;
              return (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={checked}
                  aria-label={tr(swatch.zh, swatch.en)}
                  onClick={() => update({ theme: value })}
                  className={`flex h-11 w-11 items-center justify-center rounded-full transition-transform duration-150 active:scale-95 motion-reduce:transition-none ${checked ? 'ring-2 ring-offset-2 ring-offset-[#F7F4EE]' : ''}`}
                  style={{ backgroundColor: swatch.bg, boxShadow: `inset 0 0 0 1px ${swatch.line}`, ['--tw-ring-color' as string]: swatch.accent }}
                >
                  <span aria-hidden className="h-3 w-3 rounded-full" style={{ backgroundColor: swatch.accent, opacity: checked ? 1 : 0.5 }} />
                </button>
              );
            })}
          </div>
        </div>

        {hasContact ? (
          <Banner tone="warn">{tr('含有联系方式，需要管理员审核后才会上墙', 'It includes contact details, so a moderator reviews it before it goes up')}</Banner>
        ) : null}
        {error ? (
          <p role="alert" className="px-1 text-[14px] leading-5 text-wx-red">
            {error}
          </p>
        ) : null}

        <div className="space-y-3 px-1 text-[13px] leading-5 text-stone-600">
          <p className="flex items-start gap-2">
            <LockIcon className="mt-0.5 h-4 w-4 shrink-0 text-brand-700" />
            <span>{tr('匿名发布：其他成员看不到你是谁。', "Posted anonymously: other members can't see who you are.")}</span>
          </p>
          <p className="flex items-start gap-2">
            <ShieldIcon className="mt-0.5 h-4 w-4 shrink-0 text-brand-700" />
            <span>
              {tr('发布前请读一读', 'Before you post, read the ')}
              <button type="button" onClick={() => setRulesOpen(true)} className="font-medium text-brand-700 underline-offset-2 active:underline">
                {tr('《表白墙公约》', 'wall rules')}
              </button>
              {tr('。', '.')}
            </span>
          </p>
          {askAgree ? (
            <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl bg-white/70 px-3 text-[14px] text-stone-800">
              <input
                type="checkbox"
                checked={agreed}
                onChange={(event) => {
                  setAgreed(event.target.checked);
                  setWallRulesAgreed(event.target.checked);
                }}
                className="h-5 w-5 shrink-0 accent-[#5B2A86]"
              />
              <span>{tr('我已阅读并遵守《表白墙公约》', "I've read the wall rules and will follow them")}</span>
            </label>
          ) : null}
        </div>
      </main>
      <MomentsLiveRegion />
      {rulesOpen ? <WallRulesSheet onClose={() => setRulesOpen(false)} /> : null}
    </div>
  );
}
