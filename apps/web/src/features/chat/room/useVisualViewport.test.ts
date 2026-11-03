import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KEYBOARD_VAR, VIEWPORT_SETTLE_MS, isTextField, watchKeyboard, watchViewport } from '../composer/keyboardHeight';
import { pinToVisualViewport } from './useVisualViewport';

// Stand-ins for the browser pieces the viewport code reads, since these tests run in Node.
// 视口相关代码所读取的浏览器部件的替身，因为这些测试在 Node 中运行。
class FakeHTMLElement extends EventTarget {
  isContentEditable = false;
}
class FakeTextArea extends FakeHTMLElement {}
class FakeInput extends FakeHTMLElement {
  constructor(public type = 'text') {
    super();
  }
}
class FakeButton extends FakeHTMLElement {}

interface FakeViewport extends EventTarget {
  height: number;
  offsetTop: number;
  scale: number;
}

const INNER_HEIGHT = 800;
const KEYBOARD = 336;
const FRAME = 16;
const LAST_SETTLE_MS = VIEWPORT_SETTLE_MS[VIEWPORT_SETTLE_MS.length - 1] as number;

let viewport: FakeViewport;
let page: EventTarget & { innerHeight: number; scrollX: number; scrollY: number; visualViewport: FakeViewport; scrollTo: ReturnType<typeof vi.fn> };
let doc: EventTarget & { activeElement: unknown };
let textarea: FakeTextArea;

beforeEach(() => {
  vi.useFakeTimers();
  viewport = Object.assign(new EventTarget(), { height: INNER_HEIGHT, offsetTop: 0, scale: 1 });
  page = Object.assign(new EventTarget(), {
    innerHeight: INNER_HEIGHT,
    scrollX: 0,
    scrollY: 0,
    visualViewport: viewport,
    // Like iOS: putting the page back also puts the visual viewport back, and announces the scroll.
    // 与 iOS 一样：把页面滚回去也会让可视视口回到原处，并发出滚动事件。
    scrollTo: vi.fn((x: number, y: number) => {
      page.scrollX = x;
      page.scrollY = y;
      viewport.offsetTop = 0;
      page.dispatchEvent(new Event('scroll'));
    }),
  });
  doc = Object.assign(new EventTarget(), { activeElement: null as unknown });
  textarea = new FakeTextArea();
  vi.stubGlobal('window', page);
  vi.stubGlobal('document', doc);
  vi.stubGlobal('HTMLElement', FakeHTMLElement);
  vi.stubGlobal('HTMLTextAreaElement', FakeTextArea);
  vi.stubGlobal('HTMLInputElement', FakeInput);
  vi.stubGlobal('requestAnimationFrame', (callback: () => void) => setTimeout(callback, FRAME));
  vi.stubGlobal('cancelAnimationFrame', (id: ReturnType<typeof setTimeout>) => clearTimeout(id));
  vi.stubGlobal('sessionStorage', { getItem: () => null, setItem: () => undefined });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Sends a focus event from `target` to the document, as the browser bubbles it. */
/** 从 `target` 向 document 发送焦点事件，如同浏览器的冒泡。 */
function focusEvent(type: 'focusin' | 'focusout', target: EventTarget): void {
  const event = new Event(type);
  Object.defineProperty(event, 'target', { value: target });
  doc.dispatchEvent(event);
}

function focusInput(): void {
  doc.activeElement = textarea;
  focusEvent('focusin', textarea);
}

function blurInput(): void {
  doc.activeElement = null;
  focusEvent('focusout', textarea);
}

/** An element whose inline style records what the pin writes. */
/** 内联样式会记录固定逻辑所写内容的元素。 */
function fakeRoot(): HTMLElement & { vars: Record<string, string> } {
  const vars: Record<string, string> = {};
  const style = {
    setProperty: (name: string, value: string) => {
      vars[name] = value;
    },
    removeProperty: (name: string) => {
      delete vars[name];
    },
  };
  return { style, vars } as unknown as HTMLElement & { vars: Record<string, string> };
}

/** The keyboard is fully up for the focused input and iOS has panned the visible area down to it. */
/** 键盘已为聚焦的输入框完全弹出，iOS 已把可见区域平移到它所在处。 */
function keyboardUp(): void {
  focusInput();
  viewport.height = INNER_HEIGHT - KEYBOARD;
  viewport.offsetTop = 120;
  page.scrollY = 120;
  viewport.dispatchEvent(new Event('resize'));
  viewport.dispatchEvent(new Event('scroll'));
}

/** The input loses focus and iOS sends its last viewport event while the keyboard is still sliding down. */
/** 输入框失焦，iOS 在键盘仍在下滑时发出最后一个视口事件。 */
function keyboardSlidingDown(): void {
  blurInput();
  viewport.height = INNER_HEIGHT - 160;
  viewport.offsetTop = 60;
  viewport.dispatchEvent(new Event('resize'));
}

/** Waits until every re-read after the latest change, and its animation frame, has run. */
/** 等待最近一次变化之后的每次重新读取及其动画帧都已执行。 */
function settle(): void {
  vi.advanceTimersByTime(LAST_SETTLE_MS + FRAME);
}

describe('isTextField', () => {
  it('counts text inputs, text areas and editable elements, never buttons, checkboxes or other keyless inputs', () => {
    expect(isTextField(new FakeTextArea())).toBe(true);
    expect(isTextField(new FakeInput('text'))).toBe(true);
    expect(isTextField(new FakeInput('search'))).toBe(true);
    expect(isTextField(Object.assign(new FakeHTMLElement(), { isContentEditable: true }))).toBe(true);
    expect(isTextField(new FakeInput('checkbox'))).toBe(false);
    expect(isTextField(new FakeInput('file'))).toBe(false);
    expect(isTextField(new FakeButton())).toBe(false);
    expect(isTextField(null)).toBe(false);
  });
});

describe('watchViewport', () => {
  it('reports each change at once and again after it, restarting the wait on every change; only the last read is settled', () => {
    const reads: boolean[] = [];
    const watch = watchViewport((settled) => reads.push(settled));
    viewport.dispatchEvent(new Event('resize'));
    vi.advanceTimersByTime(VIEWPORT_SETTLE_MS[0] - 1);
    viewport.dispatchEvent(new Event('scroll'));
    // The second change restarted the wait, so the first change's re-reads never run.
    // 第二次变化重新开始了等待，因此第一次变化的重新读取不会执行。
    vi.advanceTimersByTime(LAST_SETTLE_MS);
    expect(reads).toEqual([false, false, ...VIEWPORT_SETTLE_MS.map((_, index) => index === VIEWPORT_SETTLE_MS.length - 1)]);
    watch.stop();
  });

  it('follows text fields gaining or losing focus and poke(), but not other elements, and the page scroll only when asked', () => {
    const onChange = vi.fn();
    const watch = watchViewport(onChange);
    focusEvent('focusout', new FakeButton());
    focusEvent('focusout', new FakeInput('checkbox'));
    page.dispatchEvent(new Event('scroll'));
    expect(onChange).not.toHaveBeenCalled();
    focusEvent('focusout', new FakeTextArea());
    focusEvent('focusin', new FakeInput());
    watch.poke();
    expect(onChange).toHaveBeenCalledTimes(3);
    watch.stop();

    const pageWatcher = vi.fn();
    const pageWatch = watchViewport(pageWatcher, { pageScroll: true });
    page.dispatchEvent(new Event('scroll'));
    expect(pageWatcher).toHaveBeenCalledTimes(1);
    pageWatch.stop();
  });

  it('stops listening and drops pending re-reads when stopped', () => {
    const onChange = vi.fn();
    const watch = watchViewport(onChange, { pageScroll: true });
    viewport.dispatchEvent(new Event('resize'));
    watch.stop();
    vi.advanceTimersByTime(LAST_SETTLE_MS * 2);
    viewport.dispatchEvent(new Event('resize'));
    page.dispatchEvent(new Event('scroll'));
    focusEvent('focusout', new FakeTextArea());
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});

describe('watchKeyboard', () => {
  it('reports the keyboard gone once things settle with no field focused, even when iOS leaves a stale height', () => {
    const heights: (number | null)[] = [];
    const stop = watchKeyboard((height) => heights.push(height));
    keyboardUp();
    expect(heights[heights.length - 1]).toBe(KEYBOARD);
    keyboardSlidingDown();
    // The last event came mid-slide, while a keyboard-sized gap was still there, and the height is never updated.
    // 最后一个事件在滑动途中发出，那时仍有键盘大小的空隙，之后高度再也没有更新。
    expect(heights[heights.length - 1]).toBe(160);
    vi.advanceTimersByTime(LAST_SETTLE_MS);
    expect(heights[heights.length - 1]).toBeNull();
    // Later changes keep the keyboard gone until a field is focused again.
    // 之后的变化会一直认为键盘已离开，直到再次有文本框聚焦。
    viewport.dispatchEvent(new Event('resize'));
    vi.advanceTimersByTime(VIEWPORT_SETTLE_MS[0]);
    expect(heights.slice(-2)).toEqual([null, null]);
    keyboardUp();
    expect(heights[heights.length - 1]).toBe(KEYBOARD);
    stop();
  });

  it('keeps reporting a keyboard that is really up while its field stays focused', () => {
    const heights: (number | null)[] = [];
    const stop = watchKeyboard((height) => heights.push(height));
    keyboardUp();
    vi.advanceTimersByTime(LAST_SETTLE_MS);
    expect(heights[heights.length - 1]).toBe(KEYBOARD);
    stop();
  });
});

describe('pinToVisualViewport on a locked page', () => {
  it('puts the room back at the top with its full height after the keyboard closes, with no further event or touch', () => {
    const root = fakeRoot();
    const pin = pinToVisualViewport(root, { lockedPage: true });
    keyboardUp();
    vi.advanceTimersByTime(FRAME);
    expect(root.style.top).toBe('120px');
    expect(root.style.height).toBe(`${INNER_HEIGHT - KEYBOARD}px`);
    expect(root.vars[KEYBOARD_VAR]).toBe(`${KEYBOARD}px`);

    keyboardSlidingDown();
    vi.advanceTimersByTime(FRAME);
    // Mid-slide the screen follows what iOS reports, so iOS's own slide back is not cut short.
    // 滑动途中界面跟随 iOS 报告的数值，因此不会打断 iOS 自己的回弹动画。
    expect(root.style.height).toBe(`${INNER_HEIGHT - 160}px`);
    expect(root.style.top).toBe('60px');
    expect(page.scrollTo).not.toHaveBeenCalled();

    // The final values arrive without an event, the page still scrolled; this used to stay until the member dragged.
    // 最终数值到来时没有事件，页面仍处于滚动状态；以前这种状态会一直保留，直到成员拖动屏幕。
    viewport.height = INNER_HEIGHT;
    page.scrollY = 60;
    settle();
    expect(root.style.top).toBe('0px');
    expect(root.style.height).toBe(`${INNER_HEIGHT}px`);
    expect(root.vars[KEYBOARD_VAR]).toBe('0px');
    expect(page.scrollY).toBe(0);
    // The reset's own scroll event leads to one more round of reads, which find nothing left to undo.
    // 重置自身的滚动事件会带来又一轮读取，而这些读取发现已无需撤销任何东西。
    settle();
    expect(page.scrollTo).toHaveBeenCalledTimes(1);
    pin.release();
    expect(root.vars[KEYBOARD_VAR]).toBeUndefined();
  });

  it('fills the screen once things settle even when iOS leaves the viewport height stale, and keeps it filled', () => {
    const root = fakeRoot();
    const pin = pinToVisualViewport(root, { lockedPage: true });
    keyboardUp();
    keyboardSlidingDown();
    settle();
    const filled = () => [root.style.top, root.style.height, root.vars[KEYBOARD_VAR]];
    expect(filled()).toEqual(['0px', '100dvh', '0px']);
    // The page reset's own scroll and a panel closing start more reads; none of them may put the stale values back.
    // 页面重置自身的滚动和面板收起都会带来更多读取；其中任何一次都不能把过时的数值写回去。
    for (let elapsed = 0; elapsed <= LAST_SETTLE_MS; elapsed += FRAME) {
      vi.advanceTimersByTime(FRAME);
      expect(filled()).toEqual(['0px', '100dvh', '0px']);
    }
    pin.remeasure();
    vi.advanceTimersByTime(FRAME);
    expect(filled()).toEqual(['0px', '100dvh', '0px']);
    pin.release();
  });

  it('treats even a small gap left after the keyboard closed as stale', () => {
    const root = fakeRoot();
    const pin = pinToVisualViewport(root, { lockedPage: true });
    keyboardUp();
    blurInput();
    viewport.height = INNER_HEIGHT - 100;
    viewport.offsetTop = 40;
    viewport.dispatchEvent(new Event('resize'));
    settle();
    expect(root.style.top).toBe('0px');
    expect(root.style.height).toBe('100dvh');
    pin.release();
  });

  it('follows the keyboard again as soon as a field is focused after the screen was put back', () => {
    const root = fakeRoot();
    const pin = pinToVisualViewport(root, { lockedPage: true });
    keyboardUp();
    keyboardSlidingDown();
    settle();
    expect(root.style.height).toBe('100dvh');
    keyboardUp();
    vi.advanceTimersByTime(FRAME);
    expect(root.style.top).toBe('120px');
    expect(root.style.height).toBe(`${INNER_HEIGHT - KEYBOARD}px`);
    expect(root.vars[KEYBOARD_VAR]).toBe(`${KEYBOARD}px`);
    pin.release();
  });

  it('undoes a page scroll that comes with no viewport event', () => {
    const root = fakeRoot();
    const pin = pinToVisualViewport(root, { lockedPage: true });
    page.scrollY = 90;
    page.dispatchEvent(new Event('scroll'));
    settle();
    expect(page.scrollTo).toHaveBeenCalledWith(0, 0);
    pin.release();
  });

  it('does nothing once released, even with re-reads still pending', () => {
    const root = fakeRoot();
    const pin = pinToVisualViewport(root, { lockedPage: true });
    keyboardUp();
    pin.release();
    const before = [root.style.top, root.style.height];
    keyboardSlidingDown();
    page.scrollY = 60;
    page.dispatchEvent(new Event('scroll'));
    settle();
    expect([root.style.top, root.style.height]).toEqual(before);
    expect(page.scrollTo).not.toHaveBeenCalled();
    expect(root.vars[KEYBOARD_VAR]).toBeUndefined();
  });

  it('never resets the page or the pan while a field is focused: the keyboard opening, or only a shortcut bar', () => {
    const root = fakeRoot();
    const pin = pinToVisualViewport(root, { lockedPage: true });
    focusInput();
    // Early in the slide the keyboard is still too short to count, while iOS already scrolls the field into view.
    // 滑动初期键盘仍太矮不算数，而 iOS 已经在把输入框滚动到可见处。
    viewport.height = INNER_HEIGHT - 60;
    viewport.offsetTop = 60;
    page.scrollY = 60;
    viewport.dispatchEvent(new Event('resize'));
    settle();
    expect(page.scrollTo).not.toHaveBeenCalled();
    expect(root.style.top).toBe('60px');
    expect(root.style.height).toBe(`${INNER_HEIGHT - 60}px`);
    pin.release();
  });

  it('undoes a page scroll left behind when a panel closes, which no viewport event announces', () => {
    const root = fakeRoot();
    const pin = pinToVisualViewport(root, { lockedPage: true });
    page.scrollY = 120;
    viewport.offsetTop = 120;
    pin.remeasure();
    settle();
    expect(page.scrollTo).toHaveBeenCalledWith(0, 0);
    expect(root.style.top).toBe('0px');
    pin.release();
  });

  it('leaves the page alone while pinch-zoomed and tidies it once the zoom is back to 1', () => {
    const root = fakeRoot();
    viewport.scale = 2;
    viewport.height = INNER_HEIGHT / 2;
    const pin = pinToVisualViewport(root, { lockedPage: true });
    expect(root.style.height).toBe('100dvh');
    expect(root.vars[KEYBOARD_VAR]).toBe('0px');
    page.scrollY = 200;
    viewport.dispatchEvent(new Event('scroll'));
    settle();
    expect(page.scrollTo).not.toHaveBeenCalled();
    expect(root.style.top).toBe('0px');

    viewport.scale = 1;
    viewport.height = INNER_HEIGHT;
    viewport.dispatchEvent(new Event('resize'));
    settle();
    expect(page.scrollTo).toHaveBeenCalledWith(0, 0);
    expect(root.style.height).toBe(`${INNER_HEIGHT}px`);
    pin.release();
  });
});

describe('pinToVisualViewport for an overlay', () => {
  it('never listens to or resets the page scroll, but drops a stale pan once things settle', () => {
    const root = fakeRoot();
    page.scrollY = 500;
    const pin = pinToVisualViewport(root);
    keyboardUp();
    vi.advanceTimersByTime(FRAME);
    expect(root.style.top).toBe('120px');
    keyboardSlidingDown();
    viewport.height = INNER_HEIGHT;
    settle();
    expect(page.scrollTo).not.toHaveBeenCalled();
    expect(page.scrollY).toBe(120);
    expect(root.style.top).toBe('0px');
    expect(root.style.height).toBe(`${INNER_HEIGHT}px`);
    pin.release();
  });
});
