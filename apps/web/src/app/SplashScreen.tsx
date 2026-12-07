import { useCallback, useEffect, useState, type CSSProperties } from 'react';
import { consumeUpdateReload, pageSessionStorage, type FlagStorage } from './pwa';

type Phase = 'play' | 'leave' | 'done';

/**
 * How long the opening animation shows before the app comes through. Its last letter lands at about 1.1 s (the
 * timings are in styles.css); nothing here waits for the network, so a launch is never held longer than this.
 * 开屏动画显示多久之后进入应用。最后一个字母约在 1.1 秒时落定（时间见 styles.css）；这里不等待任何网络请求，所以启动从不会被拖得比这更久。
 */
export const SPLASH_MS = 1150;
/** The fade lasts 200 ms; past this the splash is removed even without transitionend. */
/** 淡出持续 200 毫秒；超过这个时间，即使没有 transitionend 也会移除开屏。 */
const LEAVE_FALLBACK_MS = 400;

/** The logo's mark: the lower and the upper curve, drawn in this order. */
/** 标志图形：下方和上方两道弧线，按此顺序画出。 */
const MARK_PATHS = [
  {
    delay: '150ms',
    d: 'M0 33.84L0 108.67C0 108.67 19.65 96.18 54.59 93.81C73.16 92.55 92.21 96.61 108.74 105.28C116.98 109.61 125.5 115.43 131.98 122.18C147.64 138.51 155 156.67 155 156.67C155 156.67 151.64 109.09 124.65 78.84C105.31 57.18 75.3 40.83 42.98 35.51C16.65 31.18 0 33.84 0 33.84Z',
  },
  { delay: '250ms', d: 'M28 0L28 20.67C28 20.67 67.81 22.01 99.81 42.01C139.81 67.01 147.67 98 147.67 98C147.67 98 143.52 61.67 111.98 31.84C78.31 0.01 28 0 28 0Z' },
];

/**
 * The confetti around the circle: soft mint, butter, sky, peach and lilac, so it reads as neither pink nor blue.
 * x and y are where each piece lands, as a share of the stage from its centre.
 * 圆形四周的彩点：柔和的薄荷绿、奶油黄、天蓝、蜜桃和淡紫，看上去既不偏粉也不偏蓝。x 和 y 是每片的落点，以舞台中心为原点、按舞台尺寸的比例计。
 */
const BITS = [
  { kind: 'dot', color: '#A8E6CF', size: 18, x: -0.58, y: -0.42, delay: 430 },
  { kind: 'dot', color: '#FFD98A', size: 13, x: 0.55, y: -0.5, delay: 470 },
  { kind: 'dot', color: '#A7D3F5', size: 15, x: 0.62, y: 0.18, delay: 450 },
  { kind: 'dot', color: '#FFC1A1', size: 11, x: -0.62, y: 0.25, delay: 500 },
  { kind: 'dot', color: '#C9B6F2', size: 10, x: -0.12, y: -0.66, delay: 520 },
  { kind: 'dot', color: '#A8E6CF', size: 9, x: 0.25, y: 0.62, delay: 540 },
  { kind: 'spark', color: '#F7C948', size: 23, x: -0.53, y: -0.06, delay: 560 },
  { kind: 'spark', color: '#8FD3C1', size: 18, x: 0.49, y: -0.27, delay: 610 },
] as const;

const SPARK = 'M12 0C13 7 17 11 24 12C17 13 13 17 12 24C11 17 7 13 0 12C7 11 11 7 12 0Z';
const WORD = 'UTMMSC';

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

function vars(values: Record<string, string | number>): CSSProperties {
  return values as CSSProperties;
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
      className={`splash fixed inset-0 z-[80] flex select-none flex-col items-center justify-center overflow-hidden transition-opacity duration-200 ${phase === 'leave' ? 'pointer-events-none opacity-0' : 'opacity-100'}`}
      aria-hidden
      onPointerDown={leave}
      onTransitionEnd={(event) => {
        if (phase === 'leave' && event.target === event.currentTarget) setPhase('done');
      }}
    >
      <div className="splash-stage">
        <div className="splash-glow" />
        <div className="splash-shadow" />
        <div className="splash-badge" />
        <div className="splash-hop">
          <svg className="splash-mark" viewBox="0 0 155 156.67">
            {MARK_PATHS.map((path) => (
              <path key={path.delay} fill="#5D388A" d={path.d} style={vars({ '--delay': path.delay })} />
            ))}
          </svg>
        </div>
        {BITS.map((bit) => (
          <i
            key={`${bit.x},${bit.y}`}
            className={`splash-bit ${bit.kind === 'dot' ? 'is-dot' : ''}`}
            style={vars({ '--color': bit.color, '--size': `${bit.size}px`, '--x': bit.x, '--y': bit.y, '--delay': `${bit.delay}ms` })}
          >
            {bit.kind === 'spark' ? (
              <svg viewBox="0 0 24 24">
                <path fill="currentColor" d={SPARK} />
              </svg>
            ) : null}
          </i>
        ))}
      </div>
      <div className="splash-word">
        {[...WORD].map((letter, index) => (
          <span key={index} style={vars({ '--delay': `${470 + index * 40}ms` })}>
            {letter}
          </span>
        ))}
      </div>
      <div className="splash-sub">国语学者联盟</div>
    </div>
  );
}
