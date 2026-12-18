/**
 * Card colours of 表白墙, one per WallTheme: quiet paper tones with the text and accent that stay readable on each.
 * The member pages and the admin section both draw cards from this table, so a card looks the same everywhere.
 * 表白墙的卡片颜色，每种 WallTheme 一组：安静的纸张底色，以及在该底色上清晰可读的文字色和强调色。
 * 成员页面和管理板块都从这张表取色，因此同一张卡片在哪里看都一样。
 */
import type { WallTheme } from '@utmmsc/shared';

export interface WallThemeColors {
  /** Card background. */
  /** 卡片底色。 */
  bg: string;
  /** Body text. */
  /** 正文文字。 */
  text: string;
  /** The 致 line, icons and the filled heart. */
  /** 「致」一行、图标和实心的心。 */
  accent: string;
  /** Hairlines and the swatch ring. */
  /** 细分隔线和色块的外圈。 */
  line: string;
  zh: string;
  en: string;
}

export const WALL_THEME_COLORS: Record<WallTheme, WallThemeColors> = {
  plum: { bg: '#EFE6F5', text: '#3C165F', accent: '#5B2A86', line: 'rgba(60,22,95,0.14)', zh: '暮紫', en: 'Plum' },
  sage: { bg: '#E5EEE6', text: '#24452B', accent: '#3E7A4A', line: 'rgba(36,69,43,0.14)', zh: '鼠尾草', en: 'Sage' },
  sand: { bg: '#F5ECDD', text: '#5A4426', accent: '#9A6B2F', line: 'rgba(90,68,38,0.14)', zh: '细沙', en: 'Sand' },
  mist: { bg: '#E3EBF3', text: '#213B57', accent: '#3A6EA5', line: 'rgba(33,59,87,0.14)', zh: '雾蓝', en: 'Mist' },
  clay: { bg: '#F4E4DE', text: '#5C2D22', accent: '#A4503A', line: 'rgba(92,45,34,0.14)', zh: '陶土', en: 'Clay' },
  ink: { bg: '#2B2633', text: '#F3EEF8', accent: '#C9B6E4', line: 'rgba(243,238,248,0.16)', zh: '墨色', en: 'Ink' },
};

/** The brand paper behind the wall, the same as the opening animation. */
/** 表白墙背后的品牌纸色，与开屏动画相同。 */
export const WALL_PAPER = '#F7F4EE';

/**
 * Soft colours for anonymous commenters' circles, picked by alias so a name keeps its colour on a post. Alias 0
 * (楼主) always uses the brand purple.
 * 匿名评论者头像圆圈的柔和颜色，按编号选取，因此同一称呼在同一帖子里颜色不变。编号 0（楼主）始终使用品牌紫。
 */
const ALIAS_COLORS: readonly { bg: string; fg: string }[] = [
  { bg: '#F6E3C7', fg: '#8A5A12' },
  { bg: '#DDEED8', fg: '#2F6B2A' },
  { bg: '#D9E8F2', fg: '#245A80' },
  { bg: '#EADCF2', fg: '#6A3A8C' },
  { bg: '#F4DAD5', fg: '#93412F' },
  { bg: '#D8EFEA', fg: '#1F6A5E' },
  { bg: '#EFE8CF', fg: '#6E6020' },
  { bg: '#E3E0F4', fg: '#3F3C8C' },
];

export function wallAliasColors(alias: number): { bg: string; fg: string } {
  if (alias <= 0) return { bg: '#5B2A86', fg: '#FFFFFF' };
  return ALIAS_COLORS[(alias - 1) % ALIAS_COLORS.length] as { bg: string; fg: string };
}

/**
 * The same six cards for a dark page: deeper paper, lighter text, the accent lifted so a filled heart still shows.
 * The app is light-only today (styles.css sets color-scheme: light), so pages read wallThemeColors(theme, false);
 * the table is here so a dark mode changes one argument, not every card.
 * 同样六种卡片在深色页面上的颜色：更深的底色、更浅的文字，强调色提亮，实心的心依然清楚。目前应用只有浅色（styles.css 设置了
 * color-scheme: light），所以页面使用 wallThemeColors(theme, false)；这张表放在这里，将来加入深色模式时只需改一个参数，而不是每张卡片。
 */
export const WALL_THEME_COLORS_DARK: Record<WallTheme, WallThemeColors> = {
  plum: { bg: '#2E2238', text: '#EBDDF6', accent: '#C9A6EA', line: 'rgba(235,221,246,0.16)', zh: '暮紫', en: 'Plum' },
  sage: { bg: '#1F2E22', text: '#D9EBDC', accent: '#8CC79A', line: 'rgba(217,235,220,0.16)', zh: '鼠尾草', en: 'Sage' },
  sand: { bg: '#332A1D', text: '#F1E3CC', accent: '#E0B272', line: 'rgba(241,227,204,0.16)', zh: '细沙', en: 'Sand' },
  mist: { bg: '#1D2835', text: '#D8E5F2', accent: '#8EB8E6', line: 'rgba(216,229,242,0.16)', zh: '雾蓝', en: 'Mist' },
  clay: { bg: '#35221D', text: '#F3DCD4', accent: '#E79A82', line: 'rgba(243,220,212,0.16)', zh: '陶土', en: 'Clay' },
  ink: { bg: '#16131B', text: '#F3EEF8', accent: '#C9B6E4', line: 'rgba(243,238,248,0.14)', zh: '墨色', en: 'Ink' },
};

/** The dark page behind the wall. */
/** 深色模式下表白墙背后的底色。 */
export const WALL_PAPER_DARK = '#141216';

/** A card's colours, light or dark; an unknown theme from a newer server falls back to plum. */
/** 卡片的颜色（浅色或深色）；较新的服务器发来未知的主题时退回到暮紫。 */
export function wallThemeColors(theme: string, dark = false): WallThemeColors {
  const table = dark ? WALL_THEME_COLORS_DARK : WALL_THEME_COLORS;
  return table[theme as WallTheme] ?? table.plum;
}
