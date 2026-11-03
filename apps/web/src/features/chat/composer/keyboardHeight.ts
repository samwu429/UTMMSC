/**
 * Remembers the on-screen keyboard height, so the emoji and more panels open at the same height and the
 * composer does not jump when one replaces the other. Nothing touches window or storage at import time.
 * 记住屏幕键盘的高度，使表情面板和更多面板以相同高度打开，互相替换时输入栏不会跳动。导入时不访问 window 或存储。
 */

const STORAGE_KEY = 'utmmsc.chat.keyboardHeight';
/** A smaller gap between the layout and visual viewports is browser chrome, not a keyboard. */
/** 布局视口与可视视口之间的差距小于此值时，是浏览器界面而不是键盘。 */
export const KEYBOARD_MIN_PX = 120;
/**
 * The panel height before any keyboard was measured: no taller than most phone keyboards, and tall enough for two
 * full rows of 我的表情 on 320 to 430 px phones above the 34 px home-indicator safe area, which the panel's tab bar keeps.
 * 尚未测得键盘高度时的面板高度：不高于多数手机键盘，并且在 320 到 430px 宽的手机上，扣除面板标签栏保留的 34px 主屏幕指示条安全区后，
 * 仍能完整显示两行「我的表情」。
 */
export const DEFAULT_KEYBOARD_PX = 280;
/** No keyboard covers more than this share of the window. */
/** 键盘不会占据窗口超过这个比例。 */
const KEYBOARD_MAX_SHARE = 0.75;

/**
 * Custom property the room root sets to the keyboard height it currently leaves out. It changes in the same
 * frame as the root's height, so space sized against it stays put while the keyboard comes or goes.
 * 房间根元素设置的自定义属性，值为根元素当前让出的键盘高度。它与根元素的高度在同一帧内变化，按它计算的空间在键盘弹出或收起时保持不动。
 */
export const KEYBOARD_VAR = '--wx-keyboard';

/**
 * CSS height for the space under the input bar that takes over from the keyboard: the part of `height` the
 * keyboard does not cover yet, so the input bar stays where it is while the keyboard opens or closes.
 * 输入栏下方接替键盘的空间的 CSS 高度：`height` 中键盘尚未覆盖的部分，键盘弹出或收起时输入栏因此保持不动。
 */
export function besideKeyboard(height: number): string {
  return `max(0px, calc(${Math.max(0, Math.round(height))}px - var(${KEYBOARD_VAR}, 0px)))`;
}

let remembered: number | null = null;

function validHeight(value: number, windowHeight: number): boolean {
  return Number.isFinite(value) && value > KEYBOARD_MIN_PX && value < windowHeight * KEYBOARD_MAX_SHARE;
}

/** The keyboard height now, or null when no keyboard is showing or the page is pinch-zoomed. */
/** 当前的键盘高度；没有显示键盘或页面被双指缩放时为 null。 */
export function measureKeyboardHeight(): number | null {
  if (typeof window === 'undefined') return null;
  const viewport = window.visualViewport;
  if (!viewport || Math.abs(viewport.scale - 1) > 0.01) return null;
  const gap = Math.round(window.innerHeight - viewport.height);
  return validHeight(gap, window.innerHeight) ? gap : null;
}

/** Measures and stores the keyboard height when one is showing. */
/** 键盘显示时测量并保存其高度。 */
export function rememberKeyboardHeight(): number | null {
  const height = measureKeyboardHeight();
  if (height === null || height === remembered) return height;
  remembered = height;
  try {
    sessionStorage.setItem(STORAGE_KEY, String(height));
  } catch {
    // Kept in memory only.
    // 只保存在内存中。
  }
  return height;
}

/** The last measured keyboard height on this device, or a typical phone keyboard height. */
/** 本设备上次测得的键盘高度；没有时取常见手机键盘高度。 */
export function lastKeyboardHeight(): number {
  if (remembered !== null) return remembered;
  try {
    const stored = Number(sessionStorage.getItem(STORAGE_KEY));
    if (typeof window !== 'undefined' && validHeight(stored, window.innerHeight)) {
      remembered = stored;
      return stored;
    }
  } catch {
    // Storage is blocked; fall back to the default.
    // 存储被禁用；使用默认值。
  }
  return DEFAULT_KEYBOARD_PX;
}

/** True when focusing a text field here is likely to raise an on-screen keyboard. */
/** 在本设备上聚焦文本框很可能弹出屏幕键盘时为 true。 */
export function expectsSoftKeyboard(): boolean {
  if (typeof window === 'undefined') return false;
  if (remembered !== null) return true;
  return window.matchMedia?.('(pointer: coarse)').matches === true;
}

/** Input types that never raise the on-screen keyboard. */
/** 永远不会弹出屏幕键盘的输入框类型。 */
const KEYLESS_INPUTS = new Set(['button', 'checkbox', 'color', 'file', 'hidden', 'image', 'radio', 'range', 'reset', 'submit']);

/** True for an element that raises the on-screen keyboard when focused. */
/** 聚焦时会弹出屏幕键盘的元素为 true。 */
export function isTextField(target: EventTarget | null): boolean {
  if (typeof HTMLElement === 'undefined' || !(target instanceof HTMLElement)) return false;
  if (target instanceof HTMLInputElement) return !KEYLESS_INPUTS.has(target.type);
  return target instanceof HTMLTextAreaElement || target.isContentEditable;
}

/** True while an element that raises the on-screen keyboard has focus. */
/** 会弹出屏幕键盘的元素处于聚焦状态时为 true。 */
export function textFieldFocused(): boolean {
  return typeof document !== 'undefined' && isTextField(document.activeElement);
}

/**
 * Delays after a change of the visible area at which it is read again. iOS can send its last viewport event while the
 * keyboard is still sliding and none once it has stopped, so the final state is read again after the slide has surely
 * ended; otherwise the screen keeps a stale height or offset until the next touch.
 * 可见区域变化后再次读取的延迟。iOS 可能在键盘仍在滑动时就发出最后一个视口事件，停下后却不再发出，因此在滑动必然结束之后再读一次最终状态；
 * 否则界面会一直保持过时的高度或偏移，直到下一次触摸。
 */
export const VIEWPORT_SETTLE_MS = [100, 300, 600] as const;

export interface ViewportWatch {
  /** Reads the visible area now and again as after any change, for a change no event announces (a panel closing). */
  /** 立即读取可见区域，并像任何变化之后那样再读几次，用于没有事件通知的变化（例如面板收起）。 */
  poke(): void;
  stop(): void;
}

/**
 * Calls `onChange` whenever the visible area may have changed: the visual viewport resizes or scrolls, a text field
 * gains or loses focus, poke() runs, and with `pageScroll` the page scrolls; and again at each VIEWPORT_SETTLE_MS
 * after the latest of these. `settled` is true only for the last of those reads, when any keyboard slide is over.
 * 每当可见区域可能变化时调用 `onChange`：可视视口尺寸变化或滚动、文本框获得或失去焦点、调用 poke()，以及设置 `pageScroll` 时页面滚动；
 * 并在其中最近一次之后的每个 VIEWPORT_SETTLE_MS 再调用一次。只有其中最后一次读取（键盘滑动必然已结束）时 `settled` 为 true。
 */
export function watchViewport(onChange: (settled: boolean) => void, { pageScroll = false }: { pageScroll?: boolean } = {}): ViewportWatch {
  if (typeof window === 'undefined') return { poke: () => undefined, stop: () => undefined };
  const viewport = window.visualViewport ?? null;
  const last = VIEWPORT_SETTLE_MS.length - 1;
  let timers: ReturnType<typeof setTimeout>[] = [];
  const changed = () => {
    onChange(false);
    for (const timer of timers) clearTimeout(timer);
    timers = VIEWPORT_SETTLE_MS.map((ms, index) => setTimeout(() => onChange(index === last), ms));
  };
  const focusChanged = (event: Event) => {
    if (isTextField(event.target)) changed();
  };
  viewport?.addEventListener('resize', changed);
  viewport?.addEventListener('scroll', changed);
  if (pageScroll) window.addEventListener('scroll', changed, { passive: true });
  document.addEventListener('focusin', focusChanged);
  document.addEventListener('focusout', focusChanged);
  return {
    poke: changed,
    stop: () => {
      for (const timer of timers) clearTimeout(timer);
      timers = [];
      viewport?.removeEventListener('resize', changed);
      viewport?.removeEventListener('scroll', changed);
      if (pageScroll) window.removeEventListener('scroll', changed);
      document.removeEventListener('focusin', focusChanged);
      document.removeEventListener('focusout', focusChanged);
    },
  };
}

/**
 * Reports the keyboard height, or null when none is showing, whenever the visible area may have changed
 * (watchViewport). Heights are stored only while a text field has focus, so the shrinking frames of a closing
 * keyboard are never remembered. Once everything has settled with no text field focused there is no on-screen
 * keyboard, whatever a stale viewport still says, until a field is focused again. Returns the unsubscribe function.
 * 每当可见区域可能变化时（watchViewport）报告键盘高度，没有键盘时为 null。只有文本框聚焦时才保存高度，键盘收起过程中的高度不会被记住。
 * 一切稳定下来而没有文本框聚焦时就没有屏幕键盘，无论过时的视口数值怎么说，直到再次有文本框聚焦。返回取消订阅的函数。
 */
export function watchKeyboard(onChange: (height: number | null) => void): () => void {
  if (typeof window === 'undefined' || !window.visualViewport) return () => undefined;
  let gone = false;
  const update = (settled: boolean) => {
    if (textFieldFocused()) {
      gone = false;
      onChange(rememberKeyboardHeight());
      return;
    }
    if (settled) gone = true;
    onChange(gone ? null : measureKeyboardHeight());
  };
  const watch = watchViewport(update);
  update(false);
  return watch.stop;
}
