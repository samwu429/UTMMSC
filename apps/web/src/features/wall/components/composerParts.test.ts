import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { useLocaleStore } from '../../../shared/i18n/locale';
import { WALL_PAPER, WALL_THEME_COLORS } from '../theme';
import { WallCategoryGrid } from './WallCategoryPicker';
import { WallKindControl, WallThemeSwatches } from './WallComposerParts';
import { WallFieldList } from './WallFields';

/**
 * The composer's parts on the markup itself: the money row keeps $, the number and /月 together, a refused field is
 * named the way its row is, the kinds never squeeze below their text, the chosen colour has a ring, and the picker
 * tiles do not all share one paper.
 * 直接在渲染结果上检查发帖页的各部分：金额一行让 $、数字和「/月」挨在一起，被拒绝的字段用该行自己的名称，小类按钮不会窄于文字，
 * 选中的颜色有外环，分类图块不会都是同一种纸色。
 */

// Noon in Toronto on 18 December 2026.
// 2026 年 12 月 18 日多伦多当地中午。
const NOW = new Date('2026-12-18T17:00:00Z');
const noop = () => {};

// Markup rendered on its own reads the store's initial state, so both are set.
// 单独渲染的结果读取的是 store 的初始状态，因此两者都要设置。
function setLocale(locale: 'zh' | 'en') {
  useLocaleStore.getInitialState().locale = locale;
  useLocaleStore.setState({ locale });
}

afterEach(() => {
  setLocale('zh');
});

describe('the field rows', () => {
  it('shows $ inside the value, right against the number and /月, in an input that does not fill the row', () => {
    const html = renderToStaticMarkup(createElement(WallFieldList, { category: 'housing', kind: 'sublet', details: { rent: '850' }, invalid: null, now: NOW, onChange: noop }));
    expect(html).toContain('value="$850"');
    expect(html).toContain('/月');
    const money = /<input[^>]*value="\$850"[^>]*>/.exec(html)?.[0] ?? '';
    expect(money).toContain('w-[7.5rem]');
    expect(money).not.toContain('w-full');
  });

  it('leaves an empty price empty, with the free hint only when selling', () => {
    const sell = renderToStaticMarkup(createElement(WallFieldList, { category: 'market', kind: 'sell', details: {}, invalid: null, now: NOW, onChange: noop }));
    expect(sell).toContain('value=""');
    expect(sell).toContain('placeholder="填 0 表示免费"');
    const buy = renderToStaticMarkup(createElement(WallFieldList, { category: 'market', kind: 'buy', details: {}, invalid: null, now: NOW, onChange: noop }));
    expect(buy).toContain('placeholder="$0"');
  });

  it('names a refused field the way its row is labelled, in both languages', () => {
    const zh = renderToStaticMarkup(createElement(WallFieldList, { category: 'housing', kind: 'seek', details: { rent: '0' }, invalid: 'rent', now: NOW, onChange: noop }));
    expect(zh).toContain('每月预算');
    expect(zh).toContain('每月预算填写不正确');
    expect(zh).not.toContain('租金');
    setLocale('en');
    const en = renderToStaticMarkup(createElement(WallFieldList, { category: 'housing', kind: 'seek', details: { rent: '0' }, invalid: 'rent', now: NOW, onChange: noop }));
    expect(en).toContain('Check the monthly budget.');
  });

  it('says an end before the move-in date must come after it', () => {
    const html = renderToStaticMarkup(
      createElement(WallFieldList, { category: 'housing', kind: 'sublet', details: { start: '2027-05-01', end: '2027-04-30' }, invalid: 'end', now: NOW, onChange: noop }),
    );
    expect(html).toContain('结束日期要晚于起租日期');
  });

  it('greys an empty date and darkens a chosen one', () => {
    const html = renderToStaticMarkup(createElement(WallFieldList, { category: 'housing', kind: 'sublet', details: { start: '2027-05-01' }, invalid: null, now: NOW, onChange: noop }));
    const dates = html.match(/<input[^>]*type="date"[^>]*>/g) ?? [];
    expect(dates).toHaveLength(2);
    expect(dates[0]).toContain('text-stone-900');
    expect(dates[1]).toContain('text-stone-400');
  });
});

describe('the kind control', () => {
  it('never makes a kind narrower than its label, so long English ones scroll instead of overlapping', () => {
    setLocale('en');
    const html = renderToStaticMarkup(createElement(WallKindControl, { category: 'ask', kind: 'question', onChange: noop }));
    expect(html).toContain('Recommendation');
    const buttons = html.match(/<button[^>]*role="radio"[^>]*>/g) ?? [];
    expect(buttons).toHaveLength(3);
    for (const button of buttons) {
      expect(button).toContain('min-w-fit');
      expect(button).toContain('whitespace-nowrap');
    }
    expect(html).toContain('overflow-x-auto');
  });
});

describe('colours', () => {
  it('rings the chosen swatch with a gap of page paper, and marks it with a check', () => {
    const html = renderToStaticMarkup(createElement(WallThemeSwatches, { theme: 'mist', onChange: noop }));
    const chosen = /<button[^>]*aria-checked="true"[^>]*>/.exec(html)?.[0] ?? '';
    expect(chosen).toContain(`0 0 0 2px ${WALL_PAPER}`);
    expect(chosen).toContain(`0 0 0 4px ${WALL_THEME_COLORS.mist.accent}`);
    const others = html.match(/<button[^>]*aria-checked="false"[^>]*>/g) ?? [];
    expect(others).toHaveLength(5);
    for (const other of others) expect(other).not.toContain('0 0 0 4px');
    expect(html.match(/<path d="m5.5 12.5 4 4 9-9"/g)).toHaveLength(1);
  });

  it('gives 表白, 树洞 and 租房 three different papers in the picker', () => {
    const html = renderToStaticMarkup(createElement(WallCategoryGrid, { onSelect: noop }));
    const backgrounds = [...html.matchAll(/background-color:(#[0-9A-Fa-f]{6})/g)].map((match) => match[1]);
    expect(backgrounds).toHaveLength(8);
    const [crush, vent] = backgrounds;
    const housing = backgrounds[6];
    expect(new Set([crush, vent, housing]).size).toBe(3);
  });
});
