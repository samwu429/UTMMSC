import type { CSSProperties, ReactNode } from 'react';
import { useTr } from '../../../shared/i18n/locale';
import { WALL_PAPER } from '../theme';
import { BackIcon } from './icons';

/** Height of the wall's top bar under the status bar. */
/** 状态栏下方表白墙顶栏的高度。 */
export const WALL_BAR_HEIGHT = 44;

/** The page root of every wall page: the paper, room for the fixed bar, and the side safe areas. */
/** 每个表白墙页面的根元素：纸色底、为固定顶栏留出的空间，以及两侧的安全区。 */
export const WALL_ROOT: CSSProperties = {
  backgroundColor: WALL_PAPER,
  paddingTop: `calc(var(--safe-top) + ${WALL_BAR_HEIGHT}px)`,
  paddingLeft: 'var(--safe-left)',
  paddingRight: 'var(--safe-right)',
};

const BAR: CSSProperties = {
  paddingTop: 'var(--safe-top)',
  paddingLeft: 'var(--safe-left)',
  paddingRight: 'var(--safe-right)',
  backgroundColor: 'rgba(247, 244, 238, 0.92)',
};

export interface WallTopBarProps {
  title: string;
  /** Where back returns, beside the chevron (发现, 表白墙, 我的表白, 消息); empty for the chevron alone. */
  /** 返回到哪里，显示在箭头旁（发现、表白墙、我的表白、消息）；为空时只显示箭头。 */
  backLabel: string;
  onBack(): void;
  trailing?: ReactNode;
  /** The composer's 取消 in place of the chevron. */
  /** 写表白页面用「取消」代替箭头。 */
  leading?: ReactNode;
  /**
   * Fades the bar's title out while the page shows the same title large below it, so it is never read twice.
   * 页面下方正以大字显示同一标题时，顶栏标题淡出，避免同一标题出现两次。
   */
  titleHidden?: boolean;
}

/**
 * The fixed 44px bar of the wall pages, on the wall's paper with a soft blur so cards pass under it gently.
 * 表白墙各页面固定的 44px 顶栏，使用表白墙的纸色并带轻微模糊，卡片从下面经过时很柔和。
 */
export function WallTopBar({ title, backLabel, onBack, trailing, leading, titleHidden = false }: WallTopBarProps) {
  const tr = useTr();
  return (
    <header className="fixed inset-x-0 top-0 z-30 border-b-[0.5px] border-black/[0.06] backdrop-blur-md" style={BAR}>
      <div className="relative mx-auto flex h-11 max-w-2xl items-center text-stone-900">
        {leading ?? (
          <button
            type="button"
            onClick={onBack}
            aria-label={backLabel ? tr(`返回${backLabel}`, `Back to ${backLabel}`) : tr('返回', 'Back')}
            className="relative z-10 flex h-11 min-w-11 items-center gap-0.5 pl-1.5 pr-3 text-[17px] leading-none active:opacity-60"
          >
            <BackIcon className="h-6 w-6 shrink-0" />
            {backLabel ? <span aria-hidden>{backLabel}</span> : null}
          </button>
        )}
        <h1 className="pointer-events-none absolute inset-y-0 left-24 right-24 flex items-center justify-center">
          <span className={`truncate text-[17px] font-semibold transition-opacity duration-200 motion-reduce:transition-none ${titleHidden ? 'opacity-0' : 'opacity-100'}`}>
            {title}
          </span>
        </h1>
        {trailing ? <div className="relative z-10 ml-auto flex items-center pr-1">{trailing}</div> : null}
      </div>
    </header>
  );
}

/** A 44px round control for the bar: 消息, 我的, ···. */
/** 顶栏中 44px 的圆形控件：「消息」「我的」「···」。 */
export function BarButton({ label, onClick, children, badge }: { label: string; onClick(): void; children: ReactNode; badge?: number }) {
  return (
    <button type="button" onClick={onClick} aria-label={label} className="relative flex h-11 w-11 items-center justify-center rounded-full active:bg-black/5">
      {children}
      {badge && badge > 0 ? (
        <span
          aria-hidden
          className="absolute right-1 top-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-wx-red px-1 text-[11px] font-medium leading-none text-white shadow-[0_0_0_1.5px_#F7F4EE]"
        >
          {badge > 99 ? '99+' : badge}
        </span>
      ) : null}
    </button>
  );
}

/** Three placeholder cards while page 1 loads. */
/** 第一页加载时显示的三张占位卡片。 */
export function WallSkeleton() {
  const tr = useTr();
  return (
    <div role="status" aria-label={tr('加载中', 'Loading')} className="space-y-3 motion-safe:animate-pulse">
      {[0, 1, 2].map((index) => (
        <div key={index} aria-hidden className="rounded-[14px] bg-white/70 px-5 py-5">
          <div className="h-3 w-24 rounded bg-stone-200/80" />
          <div className="mt-4 h-4 w-full rounded bg-stone-200/70" />
          <div className="mt-2.5 h-4 w-5/6 rounded bg-stone-200/70" />
          <div className="mt-2.5 h-4 w-2/3 rounded bg-stone-200/70" />
        </div>
      ))}
    </div>
  );
}

/** A calm empty or error state: a line, an optional hint, and an optional action. */
/** 安静的空状态或错误状态：一句话、可选的提示，以及可选的操作。 */
export function WallMessage({ title, hint, action, onAction }: { title: string; hint?: string | null; action?: string; onAction?: () => void }) {
  return (
    <div className="flex flex-col items-center px-8 pb-16 pt-16 text-center">
      <p className="text-[16px] leading-6 text-stone-700">{title}</p>
      {hint ? <p className="mt-1.5 text-[14px] leading-5 text-stone-500">{hint}</p> : null}
      {action && onAction ? (
        <button type="button" onClick={onAction} className="mt-5 min-h-11 rounded-full bg-white px-6 text-[15px] font-medium text-brand-700 shadow-sm active:bg-stone-50">
          {action}
        </button>
      ) : null}
    </div>
  );
}
