import { useLayoutEffect, useRef } from 'react';
import { WALL_CATEGORIES, WALL_CATEGORY_LABELS, type WallCategory } from '@utmmsc/shared';
import { useTr } from '../../../shared/i18n/locale';

/** A chip of the row: 全部 or a category. */
/** 标签行中的一个标签：「全部」或某个分类。 */
function Chip({ label, selected, onSelect, chipRef }: { label: string; selected: boolean; onSelect(): void; chipRef?: (element: HTMLButtonElement | null) => void }) {
  return (
    <button
      ref={chipRef}
      type="button"
      role="tab"
      aria-selected={selected}
      onClick={onSelect}
      className={`min-h-9 shrink-0 rounded-full px-3.5 text-[14px] transition-[background-color,color,box-shadow] duration-200 motion-reduce:transition-none ${
        selected ? 'bg-stone-900 font-medium text-white' : 'bg-black/[0.05] text-stone-700 active:bg-black/[0.08]'
      }`}
    >
      {label}
    </button>
  );
}

/**
 * The chip row 全部 + the eight categories, scrolling sideways; the selected chip is brought into view whenever it
 * changes. Shared by the wall and the search page.
 * 「全部」加八个分类的标签行，可以横向滚动；选中的标签改变时会滚动到可见位置。表白墙和搜索页共用。
 */
export function WallChipRow({ category, onSelect, label }: { category: WallCategory | null; onSelect(category: WallCategory | null): void; label: string }) {
  const tr = useTr();
  const rowRef = useRef<HTMLDivElement>(null);
  const chips = useRef(new Map<string, HTMLButtonElement>());

  useLayoutEffect(() => {
    const row = rowRef.current;
    const chip = chips.current.get(category ?? 'all');
    if (!row || !chip) return;
    const target = chip.offsetLeft - (row.clientWidth - chip.offsetWidth) / 2;
    const left = Math.max(0, Math.min(target, row.scrollWidth - row.clientWidth));
    if (Math.abs(row.scrollLeft - left) < 1) return;
    const reduce = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (typeof row.scrollTo === 'function') row.scrollTo({ left, behavior: reduce ? 'auto' : 'smooth' });
    else row.scrollLeft = left;
  }, [category]);

  const refFor = (key: string) => (element: HTMLButtonElement | null) => {
    if (element) chips.current.set(key, element);
    else chips.current.delete(key);
  };

  return (
    <div ref={rowRef} role="tablist" aria-label={label} className="-mx-3 flex gap-2 overflow-x-auto px-3 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      <Chip label={tr('全部', 'All')} selected={category === null} onSelect={() => onSelect(null)} chipRef={refFor('all')} />
      {WALL_CATEGORIES.map((value) => (
        <Chip
          key={value}
          label={tr(WALL_CATEGORY_LABELS[value].chip.zh, WALL_CATEGORY_LABELS[value].chip.en)}
          selected={category === value}
          onSelect={() => onSelect(value)}
          chipRef={refFor(value)}
        />
      ))}
    </div>
  );
}
