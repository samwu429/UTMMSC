import { useCallback, useLayoutEffect, useRef, type RefObject } from 'react';
import { KEYBOARD_VAR, isTextField, measureKeyboardHeight, textFieldFocused, watchViewport } from '../composer/keyboardHeight';

export interface ViewportPin {
  schedule: () => void;
  /** Reads the visible area again now and once any keyboard slide is over, for a change no event announces. */
  /** 立即并在键盘滑动必然结束之后再次读取可见区域，用于没有事件通知的变化。 */
  remeasure: () => void;
  release: () => void;
}

/** Full layout height in CSS; browsers without dvh ignore the second value and keep 100%. */
/** 用 CSS 表示的完整布局高度；不支持 dvh 的浏览器会忽略第二个值，保留 100%。 */
function fillLayoutHeight(root: HTMLElement): void {
  root.style.height = '100%';
  root.style.height = '100dvh';
}

/**
 * Keeps a fixed element on the visible part of the screen, following the visual viewport as the keyboard
 * comes and goes, until release() runs. Without visualViewport the element falls back to 100dvh. Once a change
 * has settled with no text field focused there is no on-screen keyboard, so the element takes the top and the
 * whole height, whatever offset or height iOS left behind until the next touch; with `lockedPage` (the page under
 * it never scrolls) a page scroll left behind is undone as well.
 * 让固定定位的元素保持在屏幕的可见区域内，键盘弹出或收起时跟随可见视口，直到调用 release()。不支持 visualViewport 时退回 100dvh。
 * 变化稳定下来而没有文本框聚焦时就没有屏幕键盘，因此元素占据顶部和完整高度，无论 iOS 遗留了什么偏移或高度（以前要等到下一次触摸）；
 * 设置 `lockedPage`（下方页面从不滚动）时，遗留的页面滚动也会被撤销。
 */
export function pinToVisualViewport(root: HTMLElement, { lockedPage = false }: { lockedPage?: boolean } = {}): ViewportPin {
  root.style.position = 'fixed';
  root.style.left = '0';
  root.style.right = '0';
  const viewport = window.visualViewport ?? null;
  let frame = 0;
  let settledRead = false;
  // Set by a settled read with no field focused and kept until a field is focused again, so later reads (the page
  // reset's own scroll, a panel closing) never put the stale values back.
  // 由没有文本框聚焦的稳定读取设置，并一直保留到再次有文本框聚焦，因此之后的读取（页面重置自身的滚动、面板收起）
  // 绝不会把过时的数值写回去。
  let keyboardGone = false;

  const apply = () => {
    frame = 0;
    const settled = settledRead;
    settledRead = false;
    // While pinch-zoomed the visible area is only part of the page, so the root keeps the full layout height.
    // 双指缩放时可见区域只是页面的一部分，因此根元素保持完整的布局高度。
    if (!viewport || Math.abs(viewport.scale - 1) > 0.01) {
      root.style.top = '0px';
      fillLayoutHeight(root);
      root.style.setProperty(KEYBOARD_VAR, '0px');
      return;
    }
    if (textFieldFocused()) keyboardGone = false;
    else if (settled) keyboardGone = true;
    if (keyboardGone) {
      // Settled with no field focused: no keyboard is up, so iOS's pan and any stale height are dropped. The page
      // scroll is reset only on the settled read, never while a field is focused, where iOS is still revealing it.
      // 稳定下来且没有文本框聚焦：没有键盘，因此去掉 iOS 的平移和任何过时的高度。只在稳定读取时重置页面滚动，
      // 文本框聚焦时 iOS 仍在露出它，绝不重置。
      if (settled && lockedPage && (window.scrollX !== 0 || window.scrollY !== 0)) window.scrollTo(0, 0);
      root.style.top = '0px';
      // Any gap left now is stale, however small, since no keyboard is up.
      // 此时留下的任何空隙都是过时的，无论多小，因为没有键盘。
      if (viewport.height >= window.innerHeight - 1) root.style.height = `${viewport.height}px`;
      else fillLayoutHeight(root);
      root.style.setProperty(KEYBOARD_VAR, '0px');
      return;
    }
    // iOS pans the visual viewport inside the layout viewport while the keyboard is up; follow it.
    // 键盘弹出时 iOS 会在布局视口内平移可见视口；根元素随之移动。
    root.style.top = `${Math.max(0, viewport.offsetTop)}px`;
    root.style.height = `${viewport.height}px`;
    root.style.setProperty(KEYBOARD_VAR, `${measureKeyboardHeight() ?? 0}px`);
  };
  const schedule = (settled = false) => {
    if (settled) settledRead = true;
    if (!frame) frame = requestAnimationFrame(apply);
  };

  apply();
  const watch = watchViewport(schedule, { pageScroll: lockedPage });
  return {
    schedule: () => schedule(),
    remeasure: watch.poke,
    release: () => {
      if (frame) cancelAnimationFrame(frame);
      watch.stop();
      root.style.removeProperty(KEYBOARD_VAR);
    },
  };
}

/**
 * Pins the root to the visible part of the screen, so the header stays put and the composer sits right
 * above the keyboard on iOS Safari, the iOS home-screen app and Android Chrome. Without visualViewport the
 * root falls back to 100dvh. The page itself is locked while mounted, so it never scrolls or bounces. Returns a
 * stable function that reads the visible area again, for changes no event announces, such as a panel closing.
 * 把根元素固定在屏幕的可见区域内：在 iOS Safari、iOS 主屏幕应用和 Android Chrome 上，标题栏保持不动，输入栏紧贴键盘上方。
 * 不支持 visualViewport 时退回 100dvh。挂载期间锁定页面本身，页面不会滚动或回弹。返回一个固定不变的函数，用于在没有事件通知的变化
 * （例如面板收起）之后重新读取可见区域。
 */
export function useVisualViewport(rootRef: RefObject<HTMLElement>): () => void {
  const pinRef = useRef<ViewportPin | null>(null);
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const body = document.body;
    const html = document.documentElement;
    const saved = {
      bodyOverflow: body.style.overflow,
      bodyOverscroll: body.style.overscrollBehavior,
      htmlOverscroll: html.style.overscrollBehavior,
    };
    body.style.overflow = 'hidden';
    body.style.overscrollBehavior = 'none';
    html.style.overscrollBehavior = 'none';

    const pin = pinToVisualViewport(root, { lockedPage: true });
    pinRef.current = pin;
    const onFocusIn = (event: FocusEvent) => {
      if (!isTextField(event.target)) return;
      // iOS scrolls the page to reveal a focused field even though the root is fixed; undo that.
      // 即使根元素是固定定位，iOS 仍会滚动页面来露出获得焦点的输入框；在此撤销。
      window.scrollTo(0, 0);
      pin.schedule();
    };

    document.addEventListener('focusin', onFocusIn);
    return () => {
      document.removeEventListener('focusin', onFocusIn);
      pinRef.current = null;
      pin.release();
      body.style.overflow = saved.bodyOverflow;
      body.style.overscrollBehavior = saved.bodyOverscroll;
      html.style.overscrollBehavior = saved.htmlOverscroll;
    };
  }, [rootRef]);
  return useCallback(() => pinRef.current?.remeasure(), []);
}

/**
 * Bottom padding for the scrolling list of an overlay pinned by useVisualViewportOverlay: the home indicator
 * area, which needs no room while the keyboard covers it.
 * 由 useVisualViewportOverlay 固定的浮层中滚动列表的底部留白：即主屏幕指示条区域，键盘盖住它时无需留出空间。
 */
export const OVERLAY_BOTTOM_INSET = `max(0px, calc(var(--safe-bottom) - var(${KEYBOARD_VAR}, 0px)))`;

/**
 * Fits a full-screen overlay to the visible part of the screen, so its bottom rows can be scrolled into view
 * above the keyboard. Unlike useVisualViewport it leaves page scrolling to the screen underneath, which
 * either locks the page already (the room) or keeps its own scroll position (chat info).
 * 让全屏浮层贴合屏幕的可见区域，底部的行都能滚动到键盘上方。与 useVisualViewport 不同，页面滚动交给下层界面处理：
 * 下层界面要么已经锁定页面（聊天室），要么保留自己的滚动位置（聊天信息页）。
 */
export function useVisualViewportOverlay(rootRef: RefObject<HTMLElement>): void {
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    return pinToVisualViewport(root).release;
  }, [rootRef]);
}
