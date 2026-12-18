import { useRef } from 'react';
import { useTr } from '../../../shared/i18n/locale';
import { prefersReducedMotion } from '../../../shared/media/reducedMotion';
import { useWallLike, useWallStore } from '../state/wallStore';
import { HeartIcon } from './icons';

/** The heart swells and settles back when 心动 is turned on. */
/** 打开「心动」时，心会轻轻胀大再回落。 */
const BEAT: Keyframe[] = [{ transform: 'scale(1)' }, { transform: 'scale(1.28)', offset: 0.4 }, { transform: 'scale(1)' }];
const BEAT_TIMING: KeyframeAnimationOptions = { duration: 320, easing: 'cubic-bezier(0.2, 0.9, 0.3, 1.2)' };

export interface HeartButtonProps {
  postId: string;
  /** The card's accent, for the filled heart. */
  /** 卡片的强调色，用于实心的心。 */
  accent: string;
  /** False on a post that is not on the wall: the count shows, nothing can be tapped. */
  /** 帖子不在墙上时为 false：只显示计数，不能点按。 */
  interactive: boolean;
  /** big: the detail page's bar. */
  /** big：详情页底栏中使用。 */
  size?: 'card' | 'big';
}

/**
 * 心动: an outline heart that fills in the card's accent, optimistic and last-tap-wins through the wall store.
 * The count is all anyone sees; who liked is never shown. Reduced motion keeps the colour change only.
 * 心动：空心的心，点按后以卡片的强调色填满，通过表白墙 store 乐观更新，以最后一次点按为准。任何人只能看到数量，从不显示是谁心动了。
 * 减少动态效果时只保留颜色变化。
 */
export function HeartButton({ postId, accent, interactive, size = 'card' }: HeartButtonProps) {
  const tr = useTr();
  const { liked, likeCount } = useWallLike(postId);
  const iconRef = useRef<HTMLSpanElement>(null);
  const icon = size === 'big' ? 'h-6 w-6' : 'h-5 w-5';
  const label = likeCount > 0 ? String(likeCount) : tr('心动', 'Like');

  if (!interactive) {
    return (
      <span className="flex min-h-11 items-center gap-1.5 px-2 text-[13px] opacity-70">
        <HeartIcon className={icon} />
        <span className="tabular-nums">{likeCount}</span>
        <span className="sr-only">{tr('次心动', 'likes')}</span>
      </span>
    );
  }

  function tap() {
    const turningOn = !liked;
    useWallStore.getState().toggleLike(postId);
    const element = iconRef.current;
    if (!turningOn || !element || typeof element.animate !== 'function' || prefersReducedMotion()) return;
    element.animate(BEAT, BEAT_TIMING);
  }

  return (
    <button
      type="button"
      onClick={tap}
      aria-pressed={liked}
      aria-label={liked ? tr(`已心动，${likeCount} 次心动`, `Liked, ${likeCount} likes`) : tr(`心动，${likeCount} 次心动`, `Like, ${likeCount} likes`)}
      className={`flex min-h-11 min-w-11 items-center gap-1.5 rounded-full px-2 transition-[transform,background-color] duration-150 active:scale-95 active:bg-black/5 motion-reduce:transition-none motion-reduce:active:scale-100 ${
        size === 'big' ? 'text-[15px]' : 'text-[13px]'
      }`}
    >
      <span ref={iconRef} className="inline-flex" style={{ color: liked ? accent : undefined }}>
        <HeartIcon filled={liked} className={icon} />
      </span>
      <span aria-hidden className={`tabular-nums ${liked ? 'font-medium' : ''}`} style={{ color: liked ? accent : undefined }}>
        {label}
      </span>
    </button>
  );
}
