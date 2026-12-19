import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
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
  /** Where back returns, beside the chevron (发现, 表白墙, 我的帖子, 消息); empty for the chevron alone. */
  /** 返回到哪里，显示在箭头旁（发现、表白墙、我的帖子、消息）；为空时只显示箭头。 */
  backLabel: string;
  onBack(): void;
  trailing?: ReactNode;
  /** The composer's 取消 in place of the chevron. */
  /** 发帖页用「取消」代替箭头。 */
  leading?: ReactNode;
  /**
   * Fades the bar's title out while the page shows the same title large below it, so it is never read twice.
   * 页面下方正以大字显示同一标题时，顶栏标题淡出，避免同一标题出现两次。
   */
  titleHidden?: boolean;
}

/**
 * The bar's three columns. Each side is at least as wide as what it holds and otherwise takes an equal share, so the
 * title stays centred; the title takes what is left and truncates, so a long back label (Notifications) or category
 * name (Crushes & shout-outs) never draws over the other.
 * 顶栏的三列。两侧至少与其内容一样宽，其余情况平分空间，标题因此保持居中；标题使用剩下的宽度并截断，较长的返回文字（Notifications）
 * 或分类名（Crushes & shout-outs）因此不会互相覆盖。
 */
export const WALL_BAR_COLUMNS = 'grid-cols-[minmax(max-content,1fr)_minmax(0,auto)_minmax(max-content,1fr)]';

/**
 * The fixed 44px bar of the wall pages, on the wall's paper with a soft blur so cards pass under it gently.
 * 表白墙各页面固定的 44px 顶栏，使用表白墙的纸色并带轻微模糊，卡片从下面经过时很柔和。
 */
export function WallTopBar({ title, backLabel, onBack, trailing, leading, titleHidden = false }: WallTopBarProps) {
  const tr = useTr();
  return (
    <header className="fixed inset-x-0 top-0 z-30 border-b-[0.5px] border-black/[0.06] backdrop-blur-md" style={BAR}>
      <div className={`mx-auto grid h-11 max-w-2xl items-center text-stone-900 ${WALL_BAR_COLUMNS}`}>
        <div className="flex items-center justify-self-start">
          {leading ?? (
            <button
              type="button"
              onClick={onBack}
              aria-label={backLabel ? tr(`返回${backLabel}`, `Back to ${backLabel}`) : tr('返回', 'Back')}
              className="flex h-11 min-w-11 items-center gap-0.5 pl-1.5 pr-3 text-[17px] leading-none active:opacity-60"
            >
              <BackIcon className="h-6 w-6 shrink-0" />
              {/* Capped, so the back label can never take the title's room. */}
              {/* 设上限，返回文字因此不会占用标题的空间。 */}
              {backLabel ? <span aria-hidden className="max-w-[8.5rem] truncate">{backLabel}</span> : null}
            </button>
          )}
        </div>
        <h1 className="pointer-events-none flex min-w-0 items-center justify-center px-1">
          <span className={`truncate text-[17px] font-semibold transition-opacity duration-200 motion-reduce:transition-none ${titleHidden ? 'opacity-0' : 'opacity-100'}`}>
            {title}
          </span>
        </h1>
        <div className="flex items-center justify-self-end pr-1">{trailing}</div>
      </div>
    </header>
  );
}

/**
 * True while the sticky bar under the top bar is stuck with the page scrolled beneath it, so it draws its bottom edge
 * and shadow then and lies flat on the paper at the top of the page. Pass the returned ref to the sticky element.
 * 吸顶栏吸住且页面在它下面滚动时为 true，吸顶栏这时画出底边和阴影；在页面顶部时平铺在纸面上。把返回的 ref 交给吸顶元素。
 */
export function useWallStuck(): [(node: HTMLElement | null) => void, boolean] {
  const [node, setNode] = useState<HTMLElement | null>(null);
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    if (!node) return;
    const view = node.ownerDocument.defaultView;
    if (!view) return;
    const update = () => {
      // A sticky element's computed top is its offset in px, safe area included; it sits there once stuck.
      // 吸顶元素计算后的 top 是以像素表示的偏移（包含安全区）；吸住后它就停在那里。
      const top = parseFloat(view.getComputedStyle(node).top) || 0;
      setStuck(view.scrollY > 0 && node.getBoundingClientRect().top <= top + 0.5);
    };
    update();
    view.addEventListener('scroll', update, { passive: true });
    view.addEventListener('resize', update);
    return () => {
      view.removeEventListener('scroll', update);
      view.removeEventListener('resize', update);
    };
  }, [node]);
  return [setNode, stuck];
}

/** The sticky bar's bottom edge and soft shadow, drawn only while content passes under it. */
/** 吸顶栏的底边和柔和阴影，只在有内容从下面经过时显示。 */
export const WALL_STUCK_CLASS = 'shadow-[0_0.5px_0_rgba(0,0,0,0.08),0_6px_12px_-8px_rgba(0,0,0,0.18)]';

/** A 44px round control for the bar: 搜索, 消息, 我的帖子, ···. */
/** 顶栏中 44px 的圆形控件：「搜索」「消息」「我的帖子」「···」。 */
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
