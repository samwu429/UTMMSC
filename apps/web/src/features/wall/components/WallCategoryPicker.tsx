import { WALL_CATEGORIES, WALL_CATEGORY_LABELS, type WallCategory } from '@utmmsc/shared';
import { useTr } from '../../../shared/i18n/locale';
import { WALL_PAPER, wallThemeColors } from '../theme';
import { WallSheet } from './WallSheet';
import { wallPickerTheme, wallRingColor } from './composerModel';

/** The tile's own soft shadow, kept in the same box-shadow as the ring of the current category. */
/** 图块自己的浅阴影，与当前分类的外环写在同一个 box-shadow 中。 */
const TILE_SHADOW = '0 1px 2px rgba(42,16,68,0.06)';

/**
 * The eight category tiles, in chip order, each on its category's paper (wallPickerTheme: 表白 and 树洞, whose colour
 * the poster picks, get their own, so neighbouring tiles differ): the chip large, the full name small and one line of
 * what goes there. The current category has a ring with a gap of page paper. The composer's first step, and the
 * sheet behind its category chip.
 * 八个分类图块，按标签顺序排列，每个都使用该分类的纸色（wallPickerTheme：表白和树洞的颜色由发帖人选择，这里各给一种，相邻图块因此
 * 不同色）：分类名大字、完整名称小字，再加一行说明可以发什么。当前分类有一圈外环，中间隔着一圈页面底色。是发帖页的第一步，也是发帖页
 * 分类标签背后的面板。
 */
export function WallCategoryGrid({ selected = null, onSelect }: { selected?: WallCategory | null; onSelect(category: WallCategory): void }) {
  const tr = useTr();
  return (
    <ul className="grid grid-cols-2 gap-3">
      {WALL_CATEGORIES.map((category) => {
        const labels = WALL_CATEGORY_LABELS[category];
        const theme = wallPickerTheme(category);
        const colors = wallThemeColors(theme);
        const current = selected === category;
        return (
          <li key={category}>
            <button
              type="button"
              onClick={() => onSelect(category)}
              aria-current={current ? 'true' : undefined}
              className="flex h-full min-h-[112px] w-full flex-col items-start rounded-[14px] px-4 pb-3 pt-3.5 text-left transition-transform duration-150 active:scale-[0.98] motion-reduce:transition-none motion-reduce:active:scale-100"
              style={{
                backgroundColor: colors.bg,
                color: colors.text,
                boxShadow: current ? `0 0 0 2px ${WALL_PAPER}, 0 0 0 4px ${wallRingColor(theme)}, ${TILE_SHADOW}` : TILE_SHADOW,
              }}
            >
              <span className="text-[22px] font-semibold leading-7">{tr(labels.chip.zh, labels.chip.en)}</span>
              <span className="mt-0.5 text-[13px] font-medium leading-5" style={{ color: colors.accent }}>
                {tr(labels.name.zh, labels.name.en)}
              </span>
              <span className="mt-1 text-[12px] leading-4 opacity-75">{tr(labels.scope.zh, labels.scope.en)}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** 选择分类 as a sheet, from the composer's category chip; the current category is ringed. */
/** 以面板形式「选择分类」，从发帖页的分类标签打开；当前分类带外圈。 */
export function WallCategorySheet({ current, onSelect, onClose }: { current: WallCategory; onSelect(category: WallCategory): void; onClose(): void }) {
  const tr = useTr();
  return (
    <WallSheet title={tr('选择分类', 'Choose a category')} onClose={onClose}>
      <div className="px-4 pb-4 pt-4">
        <WallCategoryGrid selected={current} onSelect={onSelect} />
      </div>
    </WallSheet>
  );
}
