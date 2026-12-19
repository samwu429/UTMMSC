import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  WALL_CATEGORY_LABELS,
  WALL_CATEGORY_SPECS,
  WALL_DAILY_POSTS,
  WALL_POST_MAX,
  WALL_TITLE_MAX,
  WALL_TO_MAX,
  normalizeWallText,
  wallTextLength,
  wallThemeFor,
  type WallCategory,
  type WallDetailField,
} from '@utmmsc/shared';
import { formatEventTime } from '../../../shared/format/time';
import { useTr } from '../../../shared/i18n/locale';
import { useSessionStore } from '../../../shared/session/store';
import { useConfirm } from '../../../shared/ui/confirm';
import { toast } from '../../../shared/ui/toast';
import { useStatusBarColor } from '../../../shared/ui/useStatusBarColor';
import { useAutoGrow } from '../../chat/composer/useAutoGrow';
import { MomentsLiveRegion } from '../../moments/announce';
import { WallCategoryGrid, WallCategorySheet } from '../components/WallCategoryPicker';
import { WALL_ROOT, WallTopBar } from '../components/WallChrome';
import { ComposerBanner, WallCategoryChip, WallCategoryNote, WallHoldPreview, WallKindControl, WallThemeSwatches } from '../components/WallComposerParts';
import { WallFieldList, type WallFieldValue } from '../components/WallFields';
import { WallIdentityControl } from '../components/WallIdentity';
import { WallPhotoTiles } from '../components/WallPhotoTiles';
import { WallRulesSheet, limitWallText } from '../components/WallSheets';
import { WallSupportSheet } from '../components/WallSupportSheet';
import {
  WALL_BODY_PLACEHOLDERS,
  WALL_TITLE_PLACEHOLDERS,
  wallComposerHolds,
  wallComposerStart,
  wallComposerText,
  wallDraftReady,
  wallInvalidField,
  wallMissingParts,
  wallNeedLabel,
  wallReviewToast,
  wallShowsContactWarning,
  wallSwitchCategory,
  wallUploadCounts,
  wallUploadStatus,
} from '../components/composerModel';
import { wallNeedsSupport } from '../components/support';
import { ShieldIcon } from '../components/icons';
import { wallUploads } from '../media/wallUploads';
import { WALL_HOME_PATH, afterWallPublish, readWallCategoryParam, type WallDraft } from '../model';
import { backAfterSheet, useWallBack } from '../navigation';
import { setWallRulesAgreed, wallRulesAgreed } from '../rulesConsent';
import { isMuted, useWallStore, wallPersonOf } from '../state/wallStore';
import { WALL_PAPER, wallThemeColors } from '../theme';

type Sheet = 'category' | 'rules';

/**
 * 发帖, category first. Without ?category= (and no draft waiting) the eight category tiles come first; then the form
 * of that category: its chip (tap to switch; the body and photos stay where the new category allows them, fields it
 * does not take go, extra photos only after a confirm), the kind, the title or 致 line and the body on a card in the
 * post's colour, the category's fields checked with the shared rules, photos that upload in the background, 匿名 /
 * 实名 as the category allows (实名 confirmed once where 匿名 is the default), the colour in 表白 and 树洞, and the
 * category's rule line or safety banner, the signed-contact warning and the review the post would wait for. A switch
 * keeps 匿名 wherever the new category allows it and asks before a signed-only category signs the post. 发布 goes
 * only when everything validates and every photo is stored. A post on the wall opens; a held one opens 我的帖子 with
 * the reasons. A 树洞 post that speaks of ending one's life is followed by the support sheet first, over the words
 * just posted. The draft stays in memory until it is posted, photos and all.
 * 发帖，先选分类。没有 ?category=（且没有等待中的草稿）时先显示八个分类图块；然后是该分类的表单：分类标签（轻触切换；正文和图片在新分类
 * 允许时保留，不接受的字段去掉，多出的图片需确认后才去掉）、小类、写在帖子颜色卡片上的标题或「致」一行和正文、用共享规则检查的分类字段、
 * 在后台上传的图片、按分类规则的「匿名 / 实名」（默认匿名的分类中选实名时确认一次）、表白和树洞的颜色，以及分类的规则说明或安全提示、
 * 实名留联系方式的提醒和帖子会等待的审核。切换分类时，新分类允许匿名就保留「匿名」；切到只能实名的分类会让帖子变成实名，切换前先询问。
 * 只有全部通过检查、每张图片都已保存时「发布」才可用。上墙的帖子直接打开；等待审核的打开「我的帖子」并说明原因。提到轻生的树洞帖会先
 * 显示求助面板，面板下面仍是刚发出的文字。草稿连同图片保存在内存中，直到发出。
 */
export function WallComposerPage() {
  const tr = useTr();
  const navigate = useNavigate();
  const confirm = useConfirm();
  const [params] = useSearchParams();
  const goBack = useWallBack(WALL_HOME_PATH);
  const draft = useWallStore((s) => s.draft);
  const viewer = useWallStore((s) => s.viewer);
  const online = useWallStore((s) => s.online);
  const resets = useWallStore((s) => s.resets);
  const member = useSessionStore((s) => s.member);
  const me = useMemo(() => wallPersonOf(member), [member]);
  const [start] = useState(() => wallComposerStart(useWallStore.getState().draft, readWallCategoryParam(params.get('category'))));
  const [picking, setPicking] = useState(start.pick);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [agreed, setAgreed] = useState(wallRulesAgreed);
  const [askAgree] = useState(() => !wallRulesAgreed());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Where publishing goes once the support sheet is closed; set while the sheet is up.
  // 求助面板关闭后发布要去的地方；面板显示期间设置。
  const [afterSupport, setAfterSupport] = useState<(() => void) | null>(null);
  // The draft just posted, still shown (read only, without its photos) behind the support sheet, since the store has
  // cleared the draft by then and the sheet would otherwise sit over an emptied form.
  // 刚发出的草稿，在求助面板后面继续显示（只读，不含图片）；此时 store 已经清除了草稿，否则面板会浮在一张清空的表单上。
  const [sent, setSent] = useState<WallDraft | null>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  // False once the composer is gone (取消 or Back while 发布 was on its way), so its answer moves nobody.
  // 发帖页离开后（「发布」途中点了「取消」或返回）为 false，它的结果因此不会把任何人带走。
  const openRef = useRef(true);
  // The draft whose 实名 was already confirmed, so the question comes once per draft.
  // 已经确认过「实名」的草稿，这个问题每份草稿只问一次。
  const signedConfirmed = useRef<string | null>(null);
  const toId = useId();
  const titleId = useId();
  const bodyId = useId();
  const counterId = useId();
  useStatusBarColor(WALL_PAPER);

  // A category asked for starts a fresh draft there before the first paint, unless a written draft is waiting.
  // 指定了分类时，在第一次绘制之前在该分类新建草稿，除非已有写了内容的草稿在等待。
  useLayoutEffect(() => {
    if (start.fresh) useWallStore.getState().startDraft(start.fresh);
  }, [start]);

  // The viewer (mute, review mode, posts left, image review) comes with the wall's first page; asked again after a
  // role change dropped it. The draft is kept through that.
  // 查看者信息（禁言、审核模式、剩余条数、图片审核）随表白墙第一页一起返回；身份改变将其清除后重新请求。草稿在此期间保留。
  useEffect(() => {
    if (!useWallStore.getState().viewer) void useWallStore.getState().loadList('latest');
  }, [resets]);

  // Photos stored long enough ago that the server may have cleaned them up are sent again now, before 发布 needs them.
  // 保存时间已久、服务器可能已经清理的照片现在就重新上传，不必等到「发布」时。
  useEffect(() => {
    wallUploads().renewExpired();
  }, []);

  useEffect(() => {
    openRef.current = true;
    return () => {
      openRef.current = false;
    };
  }, []);

  // The form shows the draft, or once it is posted the copy kept for the support sheet (frozen: read only).
  // 表单显示草稿；草稿发出后显示为求助面板保留的副本（frozen：只读）。
  const shown = draft ?? sent;
  const frozen = !draft && !!sent;
  const category: WallCategory = shown?.category ?? 'crush';
  const spec = WALL_CATEGORY_SPECS[category];
  const body = shown?.body ?? '';
  useAutoGrow(bodyRef, body, { maxLines: 40 });

  // An empty form puts the cursor in its first box once a category is chosen.
  // 选好分类后，空表单把光标放进第一个输入框。
  const clientId = draft?.clientId ?? null;
  useEffect(() => {
    if (picking || !clientId) return;
    const current = useWallStore.getState().draft;
    if (!current || current.title || current.body || current.to) return;
    (WALL_CATEGORY_SPECS[current.category].title ? titleRef.current : bodyRef.current)?.focus({ preventScroll: true });
  }, [picking, clientId]);

  const update = (patch: Partial<Omit<WallDraft, 'clientId' | 'media'>>) => {
    // Nothing to write once the draft is posted (the form behind the support sheet); updateDraft would start a new one.
    // 草稿发出后（求助面板后面的表单）没有可写的内容；updateDraft 否则会新建一份草稿。
    if (!useWallStore.getState().draft) return;
    setError(null);
    useWallStore.getState().updateDraft(patch);
  };

  function choose(next: WallCategory) {
    useWallStore.getState().startDraft(next);
    setPicking(false);
  }

  async function switchCategory(next: WallCategory) {
    setSheet(null);
    const current = useWallStore.getState().draft;
    if (!current || next === current.category) return;
    const plan = wallSwitchCategory(current, next, new Date(), { signedConfirmed: signedConfirmed.current === current.clientId });
    const chip = WALL_CATEGORY_LABELS[next].chip;
    const photos =
      plan.drop.length === 0
        ? null
        : plan.keep > 0
          ? tr(`切换后只保留前 ${plan.keep} 张图片`, plan.keep === 1 ? 'Only the first photo will be kept' : `Only the first ${plan.keep} photos will be kept`)
          : tr(`${chip.zh}帖不能带图片，切换后图片会被移除`, `${chip.en} posts can't have photos, so they'll be removed`);
    // Only a signed-only category turns an anonymous draft signed; that is asked first, together with the photos.
    // 只有只能实名的分类会让匿名草稿变成实名；切换前先询问，和图片的提醒一起说。
    const signs = plan.signs ? tr(`${chip.zh}需要实名，切换后所有成员都会看到这是你发的`, `${chip.en} posts are signed, so every member will see that you posted it`) : null;
    const title = signs ?? photos;
    if (title) {
      const ok = await confirm({
        title,
        body: signs && photos ? photos : undefined,
        confirmLabel: tr('切换', 'Switch'),
        cancelLabel: tr('取消', 'Cancel'),
      });
      if (!ok) return;
    }
    const uploads = wallUploads();
    for (const id of plan.drop) uploads.remove(id);
    update(plan.patch);
  }

  async function setAnonymous(anonymous: boolean) {
    const current = useWallStore.getState().draft;
    if (!current) return;
    if (!anonymous && WALL_CATEGORY_SPECS[current.category].identity === 'anonymous_default' && signedConfirmed.current !== current.clientId) {
      const ok = await confirm({
        title: tr('实名发布后，所有成员都会看到这是你发的', 'Once signed, every member will see that you posted it'),
        confirmLabel: tr('确定', 'OK'),
        cancelLabel: tr('取消', 'Cancel'),
      });
      if (!ok) return;
      signedConfirmed.current = current.clientId;
    }
    update({ anonymous });
  }

  function setField(field: WallDetailField, value: WallFieldValue) {
    const current = useWallStore.getState().draft;
    if (!current) return;
    const details: Record<string, unknown> = { ...current.details };
    if (value === undefined) delete details[field];
    else details[field] = value;
    update({ details: details as WallDraft['details'] });
  }

  function pickPhotos(files: File[]) {
    const current = useWallStore.getState().draft;
    if (!current) return;
    const max = WALL_CATEGORY_SPECS[current.category].maxImages;
    const room = max - current.media.length;
    if (room <= 0) return;
    if (files.length > room) toast(tr(`最多 ${max} 张图片`, `Up to ${max} photos`));
    setError(null);
    wallUploads().add(files.slice(0, room));
  }

  const now = new Date();
  const muted = isMuted(viewer, now.getTime());
  const outOfPosts = viewer?.postsLeft === 0;
  const ready = draft ? wallDraftReady(draft, now) : false;
  const canPublish = ready && !muted && !outOfPosts && agreed && !busy;

  async function publish() {
    const current = useWallStore.getState().draft;
    if (!canPublish || !current) return;
    // Photos the server may have cleaned up go again first; 发布 waits until they are stored.
    // 服务器可能已经清理掉的照片先重新上传；「发布」等它们保存后才可用。
    if (wallUploads().renewExpired()) {
      setError(tr('有图片需要重新上传，传完就可以发布', 'Some photos need to upload again. You can post once they finish.'));
      return;
    }
    // Read before sending: the draft is cleared once the post is stored.
    // 在发送之前读取：帖子保存后草稿就会被清除。
    const support = wallNeedsSupport(current.category, wallComposerText(current));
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
    const note = next.toast === 'review' ? wallReviewToast(outcome.post.holds, tr) : next.toast === 'posted' ? tr('已发布', 'Posted') : null;
    const go = () => {
      if (note) toast(note, { ms: next.toast === 'review' ? 3000 : 1500 });
      // Checked again when it runs: after the support sheet the composer may be gone, and a closed composer moves nobody.
      // 运行时再检查一次：求助面板之后发帖页可能已经不在了，而已关闭的发帖页不会把任何人带走。
      if (next.go && openRef.current) navigate(next.go, { replace: true, state: outcome.status === 'published' ? { from: 'wall' } : undefined });
    };
    if (support && stillOpen) {
      setSent({ ...current, media: [] });
      setAfterSupport(() => go);
      return;
    }
    go();
  }

  function closeSupport() {
    const go = afterSupport;
    setAfterSupport(null);
    // The sheet takes its own history entry off first, so the replace lands on the composer's entry.
    // 先让面板撤掉它自己的历史记录，replace 因此落在发帖页自己的记录上。
    if (go) backAfterSheet(go);
  }

  const mutedUntil = viewer?.mutedUntil;
  // Worded as the 禁言 notice is (WallNoticeRow), plus what it means here.
  // 与「禁言」通知（WallNoticeRow）的说法一致，再说明它在这里意味着什么。
  const mutedText = !muted
    ? null
    : mutedUntil === 'forever'
      ? tr('你在表白墙被禁言，直到管理员解除，暂时不能发帖', "You're muted on the wall until a moderator lifts it, so you can't post for now")
      : mutedUntil
        ? tr(`你在表白墙被禁言，到 ${formatEventTime(mutedUntil)}，在那之前不能发帖`, `You're muted on the wall until ${formatEventTime(mutedUntil)}, so you can't post before then`)
        : tr('你在表白墙被禁言，暂时不能发帖', "You're muted on the wall, so you can't post for now");

  const cancel = (
    <button type="button" onClick={goBack} className="relative z-10 flex h-11 items-center px-4 text-[16px] text-stone-700 active:opacity-60">
      {tr('取消', 'Cancel')}
    </button>
  );

  if (picking || !shown) {
    return (
      <div className="min-h-[100dvh]" style={WALL_ROOT}>
        <WallTopBar title={picking ? tr('选择分类', 'Choose a category') : tr('发帖', 'New post')} backLabel="" onBack={goBack} leading={cancel} />
        {picking ? (
          <main className="mx-auto max-w-[640px] px-4 pt-4" style={{ paddingBottom: 'calc(32px + var(--safe-bottom))' }}>
            <p className="px-1 pb-3 text-[14px] leading-5 text-stone-600">{tr('先选一个分类，再开始写', 'Pick a category, then write')}</p>
            <WallCategoryGrid onSelect={choose} />
          </main>
        ) : null}
        {afterSupport ? <WallSupportSheet onClose={closeSupport} /> : null}
      </div>
    );
  }

  const theme = wallThemeFor(shown.category, shown.theme);
  const colors = wallThemeColors(theme);
  const length = wallTextLength(normalizeWallText(body));
  const tooLong = length > WALL_POST_MAX;
  const invalid = frozen ? null : wallInvalidField(shown, now);
  const missing = wallMissingParts(shown);
  const queue = wallUploads();
  const holds = wallComposerHolds(shown, viewer);
  const contactWarning = wallShowsContactWarning(shown);
  const titlePlaceholder = WALL_TITLE_PLACEHOLDERS[shown.category];
  const bodyPlaceholder = WALL_BODY_PLACEHOLDERS[shown.category];

  let status: string | null = null;
  if (frozen) {
    status = null;
  } else if (missing.length > 0) {
    const names = missing.map((need) => wallNeedLabel(shown.category, shown.kind, need));
    status = tr(`还需填写：${names.map((name) => name.zh).join('、')}`, `Still to fill in: ${names.map((name) => name.en).join(', ')}`);
  } else {
    // A failed photo that a tap cannot try again (it could not be read or made small enough) can only be removed.
    // 轻触也无法重试的失败图片（无法读取或无法压小）只能移除。
    const photos = wallUploadStatus(wallUploadCounts(shown, (id) => queue.canRetry(id)));
    status = photos ? tr(photos.zh, photos.en) : null;
  }

  return (
    <div className="min-h-[100dvh]" style={WALL_ROOT}>
      <WallTopBar
        title={tr('发帖', 'New post')}
        backLabel=""
        onBack={goBack}
        leading={cancel}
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
          <ComposerBanner tone="warn">
            {mutedText}
            {viewer?.muteReason ? <span className="mt-1 block text-amber-800">{tr(`理由：${viewer.muteReason}`, `Reason: ${viewer.muteReason}`)}</span> : null}
          </ComposerBanner>
        ) : outOfPosts ? (
          <ComposerBanner tone="warn">{tr(`24 小时内最多发 ${WALL_DAILY_POSTS} 条帖子，晚点再来吧。`, `You can post up to ${WALL_DAILY_POSTS} times in 24 hours. Come back a bit later.`)}</ComposerBanner>
        ) : null}

        <div className="flex items-center gap-2">
          <WallCategoryChip category={shown.category} onOpen={() => setSheet('category')} />
          <WallKindControl category={shown.category} kind={shown.kind} onChange={(kind) => update({ kind })} />
        </div>

        <div className="rounded-[14px] px-5 pb-3 pt-4 shadow-[0_1px_2px_rgba(42,16,68,0.06),0_4px_16px_rgba(42,16,68,0.05)] transition-colors duration-300 motion-reduce:transition-none" style={{ backgroundColor: colors.bg, color: colors.text }}>
          {spec.to ? (
            <>
              <label htmlFor={toId} className="sr-only">
                {tr('致（选填）', 'To (optional)')}
              </label>
              {/* 致 stays in front of what is typed, as the card shows it. */}
              {/* 「致」一直留在输入内容前面，和卡片上的样子一样。 */}
              <div className="flex items-center gap-2 text-[14px] leading-6 tracking-[0.08em]" style={{ color: colors.accent }}>
                <span aria-hidden className="shrink-0">
                  {tr('致', 'To')}
                </span>
                <input
                  id={toId}
                  value={shown.to}
                  readOnly={frozen}
                  onChange={(event) => update({ to: limitWallText(event.target.value.replace(/[\r\n]+/g, ' '), WALL_TO_MAX) })}
                  placeholder={tr('…（选填）', '… (optional)')}
                  enterKeyHint="next"
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                      event.preventDefault();
                      bodyRef.current?.focus();
                    }
                  }}
                  className="block min-w-0 flex-1 bg-transparent py-1 outline-none placeholder:opacity-60"
                />
              </div>
              <div className="my-2 h-px" style={{ backgroundColor: colors.line }} aria-hidden />
            </>
          ) : null}
          {spec.title ? (
            <>
              <label htmlFor={titleId} className="sr-only">
                {tr('标题', 'Title')}
              </label>
              <input
                id={titleId}
                ref={titleRef}
                value={shown.title}
                readOnly={frozen}
                onChange={(event) => update({ title: limitWallText(event.target.value.replace(/[\r\n]+/g, ' '), WALL_TITLE_MAX) })}
                placeholder={titlePlaceholder ? tr(titlePlaceholder.zh, titlePlaceholder.en) : tr('标题', 'Title')}
                enterKeyHint="next"
                aria-required
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    bodyRef.current?.focus();
                  }
                }}
                className="block w-full bg-transparent py-1 text-[17px] font-semibold leading-7 outline-none placeholder:font-normal placeholder:opacity-60"
              />
              <div className="my-2 h-px" style={{ backgroundColor: colors.line }} aria-hidden />
            </>
          ) : null}
          <label htmlFor={bodyId} className="sr-only">
            {spec.title ? tr('正文（选填）', 'Text (optional)') : tr('正文', 'Text')}
          </label>
          <textarea
            id={bodyId}
            ref={bodyRef}
            value={body}
            readOnly={frozen}
            rows={spec.title ? 5 : 8}
            aria-describedby={counterId}
            onChange={(event) => update({ body: event.target.value })}
            placeholder={spec.title ? tr(`${bodyPlaceholder.zh}（选填）`, `${bodyPlaceholder.en} (optional)`) : tr(bodyPlaceholder.zh, bodyPlaceholder.en)}
            className={`block w-full resize-none bg-transparent text-[16.5px] leading-[1.7] outline-none placeholder:opacity-60 ${spec.title ? 'min-h-[136px]' : 'min-h-[208px]'}`}
          />
          <p id={counterId} className={`pt-1 text-right text-[12px] tabular-nums ${tooLong ? 'font-medium text-wx-red' : 'opacity-60'}`}>
            <span className="sr-only">{tr('字数', 'Characters')} </span>
            {length}/{WALL_POST_MAX}
          </p>
        </div>

        <WallFieldList category={shown.category} kind={shown.kind} details={shown.details} invalid={invalid} now={now} onChange={setField} />

        {spec.maxImages > 0 && !frozen ? (
          <WallPhotoTiles
            media={shown.media}
            max={spec.maxImages}
            online={online}
            canRetry={(id) => queue.canRetry(id)}
            onPick={pickPhotos}
            onRemove={(id) => queue.remove(id)}
            onRetry={(id) => queue.retry(id)}
          />
        ) : null}

        <WallIdentityControl category={shown.category} anonymous={shown.anonymous} me={me} onChange={(anonymous) => void setAnonymous(anonymous)} />

        {spec.theme === null ? <WallThemeSwatches theme={shown.theme} onChange={(next) => update({ theme: next })} /> : null}

        <WallCategoryNote category={shown.category} />
        {contactWarning ? <ComposerBanner tone="warn">{tr('你的联系方式会被所有成员看到。没见面前不要转定金。', "Every member will see your contact details. Don't send a deposit before you meet.")}</ComposerBanner> : null}
        <WallHoldPreview holds={holds} />

        {error ? (
          <p role="alert" className="px-1 text-[14px] leading-5 text-wx-red">
            {error}
          </p>
        ) : status ? (
          <p role="status" className="px-1 text-[13px] leading-5 text-stone-500">
            {status}
          </p>
        ) : null}

        <div className="space-y-3 px-1 text-[13px] leading-5 text-stone-600">
          <p className="flex items-start gap-2">
            <ShieldIcon className="mt-0.5 h-4 w-4 shrink-0 text-brand-700" />
            <span>
              {tr('发布前请读一读', 'Before you post, read the ')}
              <button type="button" onClick={() => setSheet('rules')} className="font-medium text-brand-700 underline-offset-2 active:underline">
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
      {sheet === 'rules' ? <WallRulesSheet onClose={() => setSheet(null)} /> : null}
      {sheet === 'category' ? <WallCategorySheet current={shown.category} onSelect={(next) => void switchCategory(next)} onClose={() => setSheet(null)} /> : null}
      {afterSupport ? <WallSupportSheet onClose={closeSupport} /> : null}
    </div>
  );
}
