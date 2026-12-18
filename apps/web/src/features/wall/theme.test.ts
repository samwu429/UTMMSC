import { describe, expect, it } from 'vitest';
import { WALL_THEMES } from '@utmmsc/shared';
import { WALL_THEME_COLORS, WALL_THEME_COLORS_DARK, wallAliasColors, wallThemeColors } from './theme';

function luminance(hex: string): number {
  const value = hex.replace('#', '');
  const channels = [0, 2, 4].map((start) => parseInt(value.slice(start, start + 2), 16) / 255);
  const [r, g, b] = channels.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

describe('wall card colours', () => {
  it('has light and dark colours for every theme, with readable text and a visible accent', () => {
    for (const table of [WALL_THEME_COLORS, WALL_THEME_COLORS_DARK]) {
      for (const theme of WALL_THEMES) {
        const colors = table[theme];
        expect(contrast(colors.text, colors.bg), theme).toBeGreaterThanOrEqual(7);
        expect(contrast(colors.accent, colors.bg), theme).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it('falls back to plum for a theme it does not know', () => {
    expect(wallThemeColors('sunset')).toBe(WALL_THEME_COLORS.plum);
    expect(wallThemeColors('sage', true)).toBe(WALL_THEME_COLORS_DARK.sage);
  });

  it('keeps alias initials readable and 楼主 in the brand purple', () => {
    expect(wallAliasColors(0).bg).toBe('#5B2A86');
    for (let alias = 0; alias <= 9; alias += 1) {
      const colors = wallAliasColors(alias);
      expect(contrast(colors.fg, colors.bg), String(alias)).toBeGreaterThanOrEqual(4.5);
    }
    expect(wallAliasColors(1)).toEqual(wallAliasColors(9));
  });
});
