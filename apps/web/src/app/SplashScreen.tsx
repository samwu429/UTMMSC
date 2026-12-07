import { useCallback, useEffect, useState } from 'react';
import { consumeUpdateReload, pageSessionStorage, type FlagStorage } from './pwa';

type Phase = 'play' | 'leave' | 'done';

/**
 * How long the opening animation shows before the app comes through. Everything is at rest by about 0.87 s (the
 * timings are in styles.css); nothing here waits for the network, so a launch is never held longer than this.
 * 开屏动画显示多久之后进入应用。所有元素约在 0.87 秒时静止（时间见 styles.css）；这里不等待任何网络请求，所以启动从不会被拖得比这更久。
 */
export const SPLASH_MS = 1000;
/** The fade lasts 200 ms; past this the splash is removed even without transitionend. */
/** 淡出持续 200 毫秒；超过这个时间，即使没有 transitionend 也会移除开屏。 */
const LEAVE_FALLBACK_MS = 400;

/** The logo's mark: the lower curve is its body, the thin upper curve the wing that flicks after the landing. */
/** 标志图形：下方弧线是身体，上方细弧是落地后扬起的翅膀。 */
const MARK_LOWER =
  'M0 33.84L0 108.67C0 108.67 19.65 96.18 54.59 93.81C73.16 92.55 92.21 96.61 108.74 105.28C116.98 109.61 125.5 115.43 131.98 122.18C147.64 138.51 155 156.67 155 156.67C155 156.67 151.64 109.09 124.65 78.84C105.31 57.18 75.3 40.83 42.98 35.51C16.65 31.18 0 33.84 0 33.84Z';
const MARK_UPPER = 'M28 0L28 20.67C28 20.67 67.81 22.01 99.81 42.01C139.81 67.01 147.67 98 147.67 98C147.67 98 143.52 61.67 111.98 31.84C78.31 0.01 28 0 28 0Z';
const MARK_VIEWBOX = '0 0 155 156.67';

/**
 * The name under the mark, cut from the official lockup (brand/logo.svg) into its own files so it can rise on its own.
 * 标志下方的名称，从正式标志组合（brand/logo.svg）中拆成单独的文件，以便单独升起。
 */
const WORDMARK = `${import.meta.env.BASE_URL}brand/wordmark.svg`;
const SUBTITLE = `${import.meta.env.BASE_URL}brand/wordmark-subtitle.svg`;

/**
 * Whether a launch skips the opening animation: the reload that follows an update (the member just saw the app), or
 * reduced motion. The update flag is always consumed, so the launch after this one plays it again.
 * 一次启动是否跳过开屏动画：更新之后的重新加载（成员刚刚还在看应用），或者开启了减少动态效果。更新标记总会被取走，所以下一次启动会照常播放。
 */
export function splashSkipped(storage: FlagStorage | null, prefersReducedMotion: () => boolean): boolean {
  const afterUpdate = consumeUpdateReload(storage);
  if (afterUpdate) return true;
  try {
    return prefersReducedMotion();
  } catch {
    return false;
  }
}

/**
 * Decided once per page and kept at module level, so a second render or StrictMode cannot read the update flag twice.
 * 每个页面只决定一次并保存在模块级，第二次渲染或 StrictMode 都不会再读一次更新标记。
 */
let skipDecision: boolean | null = null;
function skipSplash(): boolean {
  skipDecision ??= splashSkipped(pageSessionStorage(), () => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  return skipDecision;
}

/**
 * Plays the opening animation on every launch, then lets the app through; a tap lets it through at once. The app is
 * drawn underneath meanwhile; nothing here waits for the network, and update checks run in the background (pwa.ts).
 * It is drawn by the page itself, so it also plays where a video would not autoplay (iPhone Low Power Mode).
 * 每次打开都先播开屏动画，播完再进入应用；点一下立即进入。应用在下面同时绘制；这里不等待任何网络请求，更新检查在后台进行（pwa.ts）。
 * 动画由页面自己绘制，所以在视频无法自动播放的情况下（iPhone 低电量模式）也照常播放。
 */
export function SplashScreen() {
  const [skip] = useState(skipSplash);
  const [phase, setPhase] = useState<Phase>(skip ? 'done' : 'play');

  const leave = useCallback(() => setPhase((current) => (current === 'play' ? 'leave' : current)), []);

  useEffect(() => {
    if (skip) return;
    const timer = window.setTimeout(leave, SPLASH_MS);
    return () => window.clearTimeout(timer);
  }, [skip, leave]);

  // The fade normally ends in transitionend, which never comes when the page is hidden or the transition is
  // skipped, so the splash is removed anyway shortly after the fade should have finished.
  // 淡出通常以 transitionend 结束；页面被隐藏或过渡被跳过时它不会触发，因此在淡出本应结束后不久无论如何都移除开屏。
  useEffect(() => {
    if (phase !== 'leave') return;
    const timer = window.setTimeout(() => setPhase('done'), LEAVE_FALLBACK_MS);
    return () => window.clearTimeout(timer);
  }, [phase]);

  if (phase === 'done') return null;

  return (
    <div
      className={`splash fixed inset-0 z-[80] select-none overflow-hidden transition-opacity duration-200 ${phase === 'leave' ? 'pointer-events-none opacity-0' : 'opacity-100'}`}
      aria-hidden
      onPointerDown={leave}
      onTransitionEnd={(event) => {
        if (phase === 'leave' && event.target === event.currentTarget) setPhase('done');
      }}
    >
      <div className="splash-lockup">
        <div className="splash-hop">
          <div className="splash-grow">
            <div className="splash-body">
              <svg className="splash-mark" viewBox={MARK_VIEWBOX}>
                <path fill="#5D388A" d={MARK_LOWER} />
              </svg>
              <svg className="splash-mark splash-wing" viewBox={MARK_VIEWBOX}>
                <path fill="#5D388A" d={MARK_UPPER} />
              </svg>
            </div>
          </div>
        </div>
        <div className="splash-name">
          <div className="splash-word-mask">
            <img className="splash-word" src={WORDMARK} alt="" draggable={false} />
          </div>
          <div className="splash-rule" />
          <img className="splash-sub" src={SUBTITLE} alt="" draggable={false} />
        </div>
      </div>
    </div>
  );
}
