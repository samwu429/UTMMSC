import { useEffect, useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTr } from '../../../shared/i18n/locale';
import { useBackToClose } from '../../../shared/ui/overlayHistory';
import { OVERLAY_BOTTOM_INSET, useVisualViewportOverlay } from '../../chat/room/useVisualViewport';

export interface WallSheetProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** The action row, pinned under the content above the home indicator or the keyboard. */
  /** 操作行，固定在内容下方、主屏幕指示条或键盘之上。 */
  footer?: ReactNode;
  /** The label of the top-left control; 取消 by default. */
  /** 左上角控件的文字；默认为「取消」。 */
  closeLabel?: string;
}

/**
 * The wall's bottom sheet (投诉, 隐藏, 禁言作者, 表白墙公约): a title bar, scrolling content and an action row, fitted
 * to the visible part of the screen so a reason field stays above the keyboard. Back, Escape and a tap on the dimmed
 * backdrop close it; Tab stays inside, and focus returns to what opened it. The same shell as 好友动态's sheet,
 * kept here so the wall never loads the moments feed store.
 * 表白墙的底部面板（投诉、隐藏、禁言作者、表白墙公约）：标题栏、可滚动的内容和操作行，贴合屏幕的可见区域，理由输入框因此始终在键盘
 * 上方。返回、Escape 和轻触变暗的背景会关闭它；Tab 停留在面板内，关闭后焦点回到打开它的元素。与好友动态的面板外壳相同，放在这里是为了
 * 让表白墙从不加载好友动态的 store。
 */
export function WallSheet({ title, onClose, children, footer, closeLabel }: WallSheetProps) {
  const tr = useTr();
  const titleId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  const pressStartedOnBackdrop = useRef(false);

  useLayoutEffect(() => {
    closeRef.current = onClose;
  });

  useBackToClose(onClose);
  useVisualViewportOverlay(rootRef);

  useLayoutEffect(() => {
    const trigger = document.activeElement;
    const panel = panelRef.current;
    panel?.focus({ preventScroll: true });
    return () => {
      const focused = document.activeElement;
      if (!panel || (focused && focused !== document.body && !panel.contains(focused))) return;
      if (trigger instanceof HTMLElement && trigger !== document.body && trigger.isConnected) trigger.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const panel = panelRef.current;
      if (!panel) return;
      // Keep Tab inside the sheet while it is open.
      // 面板打开时让 Tab 停留在面板内部。
      const focusable = Array.from(panel.querySelectorAll<HTMLElement>('button:not([disabled]), textarea, input:not([disabled])')).filter((element) => element.tabIndex >= 0);
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first || !last) return;
      const active = document.activeElement;
      if (event.shiftKey && (active === first || active === panel)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !panel.contains(active))) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  return createPortal(
    <div
      ref={rootRef}
      className="wx-fade fixed inset-x-0 top-0 z-[60] flex h-full touch-none flex-col justify-end bg-black/40"
      onPointerDown={(event) => {
        pressStartedOnBackdrop.current = event.target === event.currentTarget;
      }}
      onClick={(event) => {
        // Only a tap that both starts and ends on the backdrop dismisses.
        // 只有在遮罩上按下并松开的点按才会关闭。
        if (event.target === event.currentTarget && pressStartedOnBackdrop.current) onClose();
        pressStartedOnBackdrop.current = false;
      }}
    >
      {/* The panel takes focus only so Tab starts inside it; it is not a control, so it draws no focus ring (the app's */}
      {/* :focus-visible rule would otherwise put one along its top edge). The buttons inside keep theirs. */}
      {/* 面板获得焦点只是为了让 Tab 从面板内开始；它不是控件，因此不画焦点框，否则全局 :focus-visible 规则会沿它的顶边画一条。 */}
      {/* 面板里的按钮仍保留各自的焦点框。 */}
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="wx-slide-up mx-auto flex max-h-full w-full max-w-2xl flex-col overflow-hidden rounded-t-2xl bg-[#F7F4EE] outline-none focus-visible:outline-none"
      >
        <div className="relative flex min-h-12 shrink-0 items-center border-b-[0.5px] border-black/10 px-1">
          <button type="button" onClick={onClose} className="min-h-11 rounded-lg px-3 text-[16px] text-stone-700 active:bg-black/5">
            {closeLabel ?? tr('取消', 'Cancel')}
          </button>
          <h2 id={titleId} className="pointer-events-none absolute inset-x-20 truncate text-center text-[17px] font-medium text-stone-900">
            {title}
          </h2>
        </div>
        <div className="min-h-0 flex-1 touch-pan-y overflow-y-auto overscroll-contain">{children}</div>
        {footer ? (
          <div className="shrink-0 px-4 pt-3" style={{ paddingBottom: `calc(12px + ${OVERLAY_BOTTOM_INSET})` }}>
            {footer}
          </div>
        ) : (
          <div className="shrink-0" style={{ height: OVERLAY_BOTTOM_INSET }} />
        )}
      </div>
    </div>,
    document.body,
  );
}

/** The sheet's main button: brand purple, or red for an action against someone's content. */
/** 面板的主按钮：品牌紫色；针对他人内容的操作为红色。 */
export function SheetButton({ label, busy, disabled, danger = false, onClick }: { label: string; busy: boolean; disabled: boolean; danger?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      disabled={disabled || busy}
      onClick={onClick}
      className={`flex min-h-12 w-full items-center justify-center rounded-xl text-[16px] font-medium text-white transition-opacity active:opacity-90 disabled:bg-stone-300 ${danger ? 'bg-wx-red' : 'bg-brand-700'}`}
    >
      {busy ? <span className="mr-2 h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent motion-reduce:animate-none" aria-hidden /> : null}
      {label}
    </button>
  );
}
