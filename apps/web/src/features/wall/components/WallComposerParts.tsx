import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import {
  WALL_CATEGORY_LABELS,
  WALL_KINDS,
  WALL_THEMES,
  wallKindLabel,
  type WallCategory,
  type WallHoldReason,
  type WallKind,
  type WallTheme,
} from '@utmmsc/shared';
import { useTr } from '../../../shared/i18n/locale';
import { wallHoldsText } from '../cardText';
import { WALL_BANNERS, WALL_CATEGORY_RULES } from '../copy';
import { WALL_PAPER, wallThemeColors } from '../theme';
import { wallRingColor } from './composerModel';
import { ShieldIcon } from './icons';

/**
 * The smaller parts of the 表白墙 composer: the category chip that switches category, the kind control, the colour
 * swatches of 表白 and 树洞, and the notes under the form (warnings, the category's rule line or safety banner, the
 * review preview).
 * 表白墙发帖页中较小的部分：切换分类的分类标签、小类选择、表白和树洞的颜色色块，以及表单下方的说明（提醒、分类的规则或安全提示、
 * 审核预告）。
 */

/** The category as a chip with a chevron; a tap opens 选择分类. */
/** 带下拉箭头的分类标签；轻触打开「选择分类」。 */
export function WallCategoryChip({ category, onOpen }: { category: WallCategory; onOpen(): void }) {
  const tr = useTr();
  const labels = WALL_CATEGORY_LABELS[category];
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-haspopup="dialog"
      aria-label={tr(`分类：${labels.name.zh}，轻触切换`, `Category: ${labels.name.en}. Tap to change`)}
      className="flex min-h-9 shrink-0 items-center gap-1 rounded-full bg-stone-900 pl-3.5 pr-2.5 text-[14px] font-medium text-white active:bg-stone-700"
    >
      {tr(labels.chip.zh, labels.chip.en)}
      <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="m7 10 5 5 5-5" />
      </svg>
    </button>
  );
}

/**
 * The kinds of the category (WALL_KIND_LABELS) as one segmented control. The kinds share the track evenly while
 * their labels fit; a label never gets narrower than its text (Recommendation, Looking for), and when they no longer
 * fit side by side the track scrolls sideways, keeping the chosen kind in view.
 * 该分类的小类（WALL_KIND_LABELS），做成一个分段控件。文字放得下时各小类平分整条轨道；每个按钮都不会窄于自己的文字（英文的
 * Recommendation、Looking for），放不下时轨道可以左右滑动，并让选中的小类保持在视野内。
 */
export function WallKindControl({ category, kind, onChange }: { category: WallCategory; kind: WallKind; onChange(kind: WallKind): void }) {
  const tr = useTr();
  const kinds = WALL_KINDS[category] as readonly WallKind[];
  const trackRef = useRef<HTMLDivElement>(null);
  // Brings the chosen kind into view when it changes or the category does (the track is the buttons' offsetParent).
  // 选中的小类或分类改变时，把选中的小类滚到视野内（轨道是按钮的 offsetParent）。
  useLayoutEffect(() => {
    const track = trackRef.current;
    const chosen = track?.querySelector<HTMLElement>('[aria-checked="true"]');
    if (!track || !chosen || track.scrollWidth <= track.clientWidth) return;
    const start = chosen.offsetLeft - 4;
    const end = chosen.offsetLeft + chosen.offsetWidth + 4;
    if (start < track.scrollLeft) track.scrollLeft = start;
    else if (end > track.scrollLeft + track.clientWidth) track.scrollLeft = end - track.clientWidth;
  }, [category, kind]);
  return (
    <div
      ref={trackRef}
      role="radiogroup"
      aria-label={tr('小类', 'Type')}
      className="relative flex min-w-0 flex-1 overflow-x-auto rounded-full bg-black/[0.05] p-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      {kinds.map((value) => {
        const checked = kind === value;
        const label = wallKindLabel(category, value);
        return (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={checked}
            onClick={() => onChange(value)}
            className={`min-h-8 min-w-fit flex-1 shrink-0 whitespace-nowrap rounded-full px-2 text-[14px] transition-[background-color,color,box-shadow] duration-200 motion-reduce:transition-none ${
              checked ? 'bg-white font-medium text-stone-900 shadow-[0_1px_3px_rgba(0,0,0,0.08)]' : 'text-stone-600 active:text-stone-900'
            }`}
          >
            {tr(label.zh, label.en)}
          </button>
        );
      })}
    </div>
  );
}

/**
 * 卡片颜色: the six swatches, only in the categories whose colour the poster picks. The chosen one has a ring with a
 * gap of page paper (drawn in the one box-shadow, which a Tailwind ring would otherwise fight) and a check mark.
 * 「卡片颜色」：六个色块，只在由发帖人选择颜色的分类中显示。选中的色块有一圈外环，中间隔着一圈页面底色（都画在同一个 box-shadow 中，
 * 否则会和 Tailwind 的 ring 互相覆盖），并显示对勾。
 */
export function WallThemeSwatches({ theme, onChange }: { theme: WallTheme; onChange(theme: WallTheme): void }) {
  const tr = useTr();
  const labelId = useId();
  return (
    <div>
      <p id={labelId} className="mb-2 px-1 text-[13px] text-stone-600">
        {tr('卡片颜色', 'Card colour')}
      </p>
      <div role="radiogroup" aria-labelledby={labelId} className="flex flex-wrap gap-3 px-1">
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
              onClick={() => onChange(value)}
              className="flex h-11 w-11 items-center justify-center rounded-full transition-[transform,box-shadow] duration-150 active:scale-95 motion-reduce:transition-none"
              style={{
                backgroundColor: swatch.bg,
                boxShadow: checked ? `inset 0 0 0 1px ${swatch.line}, 0 0 0 2px ${WALL_PAPER}, 0 0 0 4px ${wallRingColor(value)}` : `inset 0 0 0 1px ${swatch.line}`,
              }}
            >
              {checked ? (
                <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke={swatch.accent} strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d="m5.5 12.5 4 4 9-9" />
                </svg>
              ) : (
                <span aria-hidden className="h-3 w-3 rounded-full opacity-50" style={{ backgroundColor: swatch.accent }} />
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** A calm notice: a warning (muted, the daily limit, contact details) or information (review). */
/** 安静的提示：警告（被禁言、每日上限、联系方式）或说明（审核）。 */
export function ComposerBanner({ tone, children }: { tone: 'warn' | 'info'; children: ReactNode }) {
  return (
    <div role={tone === 'warn' ? 'alert' : 'status'} className={`rounded-xl px-4 py-3 text-[14px] leading-5 ${tone === 'warn' ? 'bg-amber-50 text-amber-900' : 'bg-white/70 text-stone-700'}`}>
      {children}
    </div>
  );
}

/**
 * The category's own words (copy.ts): the safety banner of 二手 and 租房 in full on a white card, else the rule line
 * with the shield.
 * 分类自己的说明（copy.ts）：二手和租房的安全提示完整显示在白色卡片上，其他分类显示带盾牌图标的规则说明。
 */
export function WallCategoryNote({ category }: { category: WallCategory }) {
  const tr = useTr();
  const banner = WALL_BANNERS[category];
  if (banner) {
    return <div className="rounded-xl bg-white/80 px-4 py-3 text-[13px] leading-5 text-stone-700 shadow-[0_1px_2px_rgba(0,0,0,0.04)]">{tr(banner.zh, banner.en)}</div>;
  }
  const rule = WALL_CATEGORY_RULES[category];
  if (!rule) return null;
  return (
    <p className="flex items-start gap-2 px-1 text-[13px] leading-5 text-stone-600">
      <ShieldIcon className="mt-0.5 h-4 w-4 shrink-0 text-brand-700" />
      <span>{tr(rule.zh, rule.en)}</span>
    </p>
  );
}

/** 这条会先给管理员审核：{reasons}, the answer the API will give (wallPostHolds), before 发布. */
/** 「这条会先给管理员审核：{原因}」，在「发布」之前给出与接口相同的结果（wallPostHolds）。 */
export function WallHoldPreview({ holds }: { holds: readonly WallHoldReason[] }) {
  const tr = useTr();
  if (holds.length === 0) return null;
  return (
    <ComposerBanner tone="info">
      {tr(`这条会先给管理员审核：${wallHoldsText(holds, 'zh')}`, `A moderator reviews this first: ${wallHoldsText(holds, 'en')}`)}
    </ComposerBanner>
  );
}
