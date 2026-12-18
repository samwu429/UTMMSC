import type { ReactNode } from 'react';

/**
 * Line icons of 表白墙, drawn in currentColor at 1.75 stroke like the rest of the app. The heart, comment, more and
 * back icons come from 好友动态 (features/moments/icons.tsx), which draw no identity.
 * 表白墙的线性图标，与应用其他部分一样使用 currentColor 和 1.75 的线宽。心、评论、更多和返回图标来自好友动态
 * （features/moments/icons.tsx），它们不涉及任何身份。
 */

export { BackIcon, CommentIcon, HeartIcon, MoreIcon } from '../../moments/icons';

function Stroke({ className, children }: { className: string; children: ReactNode }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {children}
    </svg>
  );
}

export function BellIcon({ className = 'h-6 w-6' }: { className?: string }) {
  return (
    <Stroke className={className}>
      <path d="M6.5 16.5V11a5.5 5.5 0 0 1 11 0v5.5l1.5 1.5H5l1.5-1.5Z" />
      <path d="M10 20a2 2 0 0 0 4 0" />
    </Stroke>
  );
}

export function PenIcon({ className = 'h-5 w-5' }: { className?: string }) {
  return (
    <Stroke className={className}>
      <path d="M4.5 19.5 5.4 15 15.6 4.8a1.9 1.9 0 0 1 2.7 0l.9.9a1.9 1.9 0 0 1 0 2.7L9 18.6l-4.5.9Z" />
      <path d="m14 6.5 3.5 3.5" />
    </Stroke>
  );
}

/** 我的表白: a folded note. */
/** 「我的表白」：折角的便笺。 */
export function NoteIcon({ className = 'h-6 w-6' }: { className?: string }) {
  return (
    <Stroke className={className}>
      <path d="M5.5 4h9.5l3.5 3.5V20h-13V4Z" />
      <path d="M15 4v3.5h3.5M8.5 11h7M8.5 14.5h5" />
    </Stroke>
  );
}

export function LockIcon({ className = 'h-3.5 w-3.5' }: { className?: string }) {
  return (
    <Stroke className={className}>
      <rect x="5" y="10.5" width="14" height="10" rx="2" />
      <path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" />
    </Stroke>
  );
}

export function PinIcon({ className = 'h-3 w-3' }: { className?: string }) {
  return (
    <Stroke className={className}>
      <path d="M9 4h6l-1 5 3 3H7l3-3-1-5ZM12 12v8" />
    </Stroke>
  );
}

export function ShieldIcon({ className = 'h-4 w-4' }: { className?: string }) {
  return (
    <Stroke className={className}>
      <path d="M12 3.5 5 6v5.5c0 4.2 3 7.6 7 9 4-1.4 7-4.8 7-9V6l-7-2.5Z" />
    </Stroke>
  );
}
