import { describe, expect, it } from 'vitest';
import {
  WALL_CATEGORIES,
  WALL_CATEGORY_LABELS,
  WALL_CATEGORY_SPECS,
  WALL_KINDS,
  WALL_KIND_LABELS,
  defaultWallKind,
  findWallHoldWords,
  readWallCourseCode,
  readWallDetails,
  wallDayDiff,
  wallDefaultAnonymous,
  wallDetailParts,
  wallExpiredLabel,
  wallExpiresAt,
  wallFieldsFor,
  wallIdentityAllowed,
  wallPostHolds,
  wallPostText,
  wallResolvedLabel,
  wallStateOf,
  wallThemeFor,
  wallToday,
  type WallHoldInput,
} from './categories';
import { WALL_HOLD_REASONS, wallMediaName, WALL_MEDIA_KEY_PATTERN } from './types';

// Noon in Toronto on 2026-12-18 (17:00 UTC), so "today" is unambiguous.
// 多伦多时间 2026-12-18 中午（UTC 17:00），这样「今天」没有歧义。
const NOW = new Date('2026-12-18T17:00:00Z');

describe('categories and kinds', () => {
  it('labels every category and kind in both languages', () => {
    for (const category of WALL_CATEGORIES) {
      const label = WALL_CATEGORY_LABELS[category];
      expect(label.chip.zh && label.chip.en && label.name.zh && label.name.en && label.scope.zh && label.scope.en).toBeTruthy();
      for (const kind of WALL_KINDS[category]) {
        const kindLabel = (WALL_KIND_LABELS[category] as Record<string, { zh: string; en: string }>)[kind];
        expect(kindLabel?.zh, `${category}.${kind}`).toBeTruthy();
        expect(kindLabel?.en, `${category}.${kind}`).toBeTruthy();
      }
    }
  });

  it('starts a new post with the first kind', () => {
    expect(defaultWallKind('market')).toBe('sell');
    expect(defaultWallKind('crush')).toBe('confess');
  });

  it('lets each category decide who may post anonymously', () => {
    expect(wallIdentityAllowed('crush', true)).toBe(true);
    expect(wallIdentityAllowed('lost', true)).toBe(true);
    for (const category of ['market', 'buddy', 'housing', 'events'] as const) {
      expect(wallIdentityAllowed(category, true)).toBe(false);
      expect(wallIdentityAllowed(category, false)).toBe(true);
    }
    expect(wallDefaultAnonymous('vent')).toBe(true);
    expect(wallDefaultAnonymous('ask')).toBe(true);
    expect(wallDefaultAnonymous('lost')).toBe(false);
    expect(wallDefaultAnonymous('market')).toBe(false);
  });

  it('keeps images out of 表白 and 搭子 and gives listings no 热门', () => {
    expect(WALL_CATEGORY_SPECS.crush.maxImages).toBe(0);
    expect(WALL_CATEGORY_SPECS.buddy.maxImages).toBe(0);
    expect(WALL_CATEGORY_SPECS.market.maxImages).toBe(9);
    for (const category of WALL_CATEGORIES) {
      const spec = WALL_CATEGORY_SPECS[category];
      if (spec.listing) expect(spec.expiryDays, category).not.toBeNull();
      if (spec.identity === 'signed_only') expect(spec.commentVoice, category).toBe('signed');
    }
  });

  it('uses the poster colour only in 表白 and 树洞', () => {
    expect(wallThemeFor('crush', 'sage')).toBe('sage');
    expect(wallThemeFor('vent', 'ink')).toBe('ink');
    expect(wallThemeFor('market', 'plum')).toBe('sand');
  });
});

describe('fields', () => {
  it('lists the fields per kind, with what is required', () => {
    expect(wallFieldsFor('market', 'sell')).toEqual([
      { field: 'price', required: true },
      { field: 'area', required: true },
    ]);
    expect(wallFieldsFor('market', 'free')).toEqual([{ field: 'area', required: true }]);
    expect(wallFieldsFor('lost', 'lost').map((f) => f.field)).toEqual(['date', 'place']);
    expect(wallFieldsFor('lost', 'found').map((f) => f.field)).toEqual(['date', 'place', 'handedTo']);
    expect(wallFieldsFor('housing', 'sublet').filter((f) => f.required).map((f) => f.field)).toEqual(['rent', 'area', 'start', 'end']);
    expect(wallFieldsFor('housing', 'seek').filter((f) => f.required).map((f) => f.field)).toEqual(['area', 'start']);
    expect(wallFieldsFor('events', 'event')).toContainEqual({ field: 'date', required: true });
    expect(wallFieldsFor('events', 'notice')).toContainEqual({ field: 'date', required: false });
    expect(wallFieldsFor('crush', 'confess')).toEqual([]);
  });

  it('reads course codes', () => {
    expect(readWallCourseCode(' mat 135h5 ')).toBe('MAT135H5');
    expect(readWallCourseCode('csc108')).toBe('CSC108');
    expect(readWallCourseCode('MAT102H5F')).toBe('MAT102H5F');
    expect(readWallCourseCode('ＭＡＴ１３５')).toBe('MAT135');
    expect(readWallCourseCode('math')).toBeNull();
    expect(readWallCourseCode('MAT1355')).toBeNull();
  });

  it('cleans a market post and drops fields the category does not take', () => {
    const read = readWallDetails('market', 'sell', { price: 40, area: 'erin_mills', course: 'MAT135', place: 'x', extra: 1 }, NOW);
    expect(read).toEqual({ ok: true, details: { price: 40, area: 'erin_mills' } });
  });

  it('names the field that is missing or wrong', () => {
    expect(readWallDetails('market', 'sell', { area: 'utm' }, NOW)).toEqual({ ok: false, field: 'price' });
    expect(readWallDetails('market', 'sell', { price: 40.5, area: 'utm' }, NOW)).toEqual({ ok: false, field: 'price' });
    expect(readWallDetails('market', 'sell', { price: 40, area: 'mars' }, NOW)).toEqual({ ok: false, field: 'area' });
    expect(readWallDetails('market', 'buy', { price: 0, area: 'utm' }, NOW)).toEqual({ ok: false, field: 'price' });
    expect(readWallDetails('market', 'free', { price: 10, area: 'utm' }, NOW)).toEqual({ ok: true, details: { area: 'utm' } });
    expect(readWallDetails('ask', 'question', { course: 'not a course' }, NOW)).toEqual({ ok: false, field: 'course' });
    expect(readWallDetails('ask', 'question', [], NOW)).toEqual({ ok: false, field: 'details' });
    expect(readWallDetails('buddy', 'ride', { spots: 10 }, NOW)).toEqual({ ok: false, field: 'spots' });
  });

  it('accepts an empty optional field and an absent details object', () => {
    expect(readWallDetails('ask', 'question', { course: '' }, NOW)).toEqual({ ok: true, details: {} });
    expect(readWallDetails('vent', 'rant', undefined, NOW)).toEqual({ ok: true, details: {} });
    expect(readWallDetails('buddy', 'meal', { time: '  晚上\n7 点 ', place: '' }, NOW)).toEqual({ ok: true, details: { time: '晚上 7 点' } });
  });

  it('keeps dates in range for each category', () => {
    expect(wallToday(NOW)).toBe('2026-12-18');
    expect(wallToday(new Date('2026-12-19T03:00:00Z'))).toBe('2026-12-18');
    expect(wallDayDiff('2026-12-18', '2026-12-20')).toBe(2);
    expect(readWallDetails('lost', 'lost', { place: 'IB 110', date: '2026-12-17' }, NOW).ok).toBe(true);
    expect(readWallDetails('lost', 'lost', { place: 'IB 110', date: '2026-12-25' }, NOW)).toEqual({ ok: false, field: 'date' });
    expect(readWallDetails('lost', 'lost', { place: 'IB 110', date: '2026-02-30' }, NOW)).toEqual({ ok: false, field: 'date' });
    expect(readWallDetails('buddy', 'ride', { date: '2026-12-16' }, NOW)).toEqual({ ok: false, field: 'date' });
    expect(readWallDetails('buddy', 'ride', { date: '2026-12-21' }, NOW).ok).toBe(true);
    expect(readWallDetails('housing', 'sublet', { area: 'utm', rent: 850, start: '2027-05-01', end: '2027-04-30' }, NOW)).toEqual({ ok: false, field: 'end' });
    expect(readWallDetails('housing', 'sublet', { area: 'utm', rent: 850, start: '2027-05-01', end: '2027-08-31', room: 'master' }, NOW)).toEqual({
      ok: true,
      details: { rent: 850, area: 'utm', room: 'master', start: '2027-05-01', end: '2027-08-31' },
    });
  });

  it('builds the short facts line', () => {
    expect(wallDetailParts('market', 'sell', { price: 40, area: 'erin_mills' })).toEqual([
      { type: 'text', zh: '$40', en: '$40' },
      { type: 'text', zh: 'Erin Mills', en: 'Erin Mills' },
    ]);
    expect(wallDetailParts('market', 'free', { area: 'utm' })[0]).toEqual({ type: 'text', zh: '免费', en: 'Free' });
    expect(wallDetailParts('housing', 'sublet', { start: '2027-05-01', end: '2027-08-31', rent: 850, room: 'master', area: 'utm' })).toEqual([
      { type: 'date', from: '2027-05-01', to: '2027-08-31' },
      { type: 'text', zh: '$850/月', en: '$850/mo' },
      { type: 'text', zh: '主卧', en: 'Master bedroom' },
      { type: 'text', zh: '校内', en: 'On campus' },
    ]);
    expect(wallDetailParts('housing', 'seek', { start: '2027-01-01', area: 'utm' })[0]).toEqual({ type: 'date', from: '2027-01-01', prefix: { zh: '起租', en: 'From' } });
    expect(wallDetailParts('buddy', 'ride', { spots: 2 })).toEqual([{ type: 'text', zh: '还差 2 人', en: '2 more wanted' }]);
    expect(wallDetailParts('crush', 'confess', {})).toEqual([]);
  });
});

describe('state and expiry', () => {
  it('expires listings after their days and meetups the day after their date', () => {
    expect(wallExpiresAt('market', {}, NOW)).toBe(new Date(NOW.getTime() + 30 * 86_400_000).toISOString());
    expect(wallExpiresAt('crush', {}, NOW)).toBeNull();
    expect(wallExpiresAt('buddy', {}, NOW)).toBe(new Date(NOW.getTime() + 14 * 86_400_000).toISOString());
    expect(wallExpiresAt('buddy', { date: '2026-12-21' }, NOW)).toBe('2026-12-23T05:00:00.000Z');
    expect(wallExpiresAt('events', { date: '2026-12-31' }, NOW)).toBe('2027-01-02T05:00:00.000Z');
  });

  it('reads resolved before expired', () => {
    expect(wallStateOf({ resolvedAt: null, expiresAt: null }, NOW)).toBe('open');
    expect(wallStateOf({ resolvedAt: null, expiresAt: '2026-12-18T16:59:59Z' }, NOW)).toBe('expired');
    expect(wallStateOf({ resolvedAt: null, expiresAt: '2026-12-18T17:00:01Z' }, NOW)).toBe('open');
    expect(wallStateOf({ resolvedAt: '2026-12-01T00:00:00Z', expiresAt: '2026-12-02T00:00:00Z' }, NOW)).toBe('resolved');
  });

  it('words the stamps per kind', () => {
    expect(wallResolvedLabel('market', 'sell')?.done.zh).toBe('已出');
    expect(wallResolvedLabel('lost', 'found')?.done.zh).toBe('已归还');
    expect(wallResolvedLabel('crush', 'seek')?.mark.zh).toBe('标记为已找到');
    expect(wallResolvedLabel('crush', 'confess')).toBeNull();
    expect(wallResolvedLabel('vent', 'rant')).toBeNull();
    expect(wallResolvedLabel('events', 'event')).toBeNull();
    expect(wallExpiredLabel('events').zh).toBe('已结束');
    expect(wallExpiredLabel('market').zh).toBe('已过期');
  });
});

describe('holds', () => {
  const base: WallHoldInput = {
    category: 'ask',
    kind: 'question',
    anonymous: true,
    text: 'MAT135 期末难吗',
    imageCount: 0,
    imagesReviewed: false,
    reviewMode: 'off',
    canModerate: false,
  };

  it('publishes a plain question at once', () => {
    expect(wallPostHolds(base)).toEqual([]);
  });

  it('lets a signed listing carry the poster contact but never a link', () => {
    const market = { ...base, category: 'market' as const, kind: 'sell' as const, anonymous: false };
    expect(wallPostHolds({ ...market, text: '宜家书桌 微信 abc_12345' })).toEqual([]);
    expect(wallPostHolds({ ...market, text: '详情见 https://example.com/x' })).toEqual(['link']);
    expect(wallPostHolds({ ...base, anonymous: true, text: '有问题加微信 abc_12345' })).toEqual(['contact']);
    expect(wallPostHolds({ ...base, anonymous: false, text: '有问题加微信 abc_12345' })).toEqual(['contact']);
  });

  it('holds contract cheating and money-moving words but not 约饭', () => {
    expect(findWallHoldWords('专业代 写 论文')).toEqual(['代写']);
    expect(findWallHoldWords('Essay Help available')).toEqual(['essayhelp']);
    expect(findWallHoldWords('周五约饭吗')).toEqual([]);
    expect(wallPostHolds({ ...base, text: '有没有人换汇' })).toEqual(['keyword']);
  });

  it('reviews images where the category or the member needs it, and always on anonymous posts', () => {
    expect(wallPostHolds({ ...base, anonymous: false, imageCount: 1 })).toEqual([]);
    expect(wallPostHolds({ ...base, anonymous: false, imageCount: 1, imagesReviewed: true })).toEqual(['image']);
    expect(wallPostHolds({ ...base, category: 'vent', kind: 'life', imageCount: 2 })).toEqual(['image']);
    // The answer for an anonymous post never depends on the author's history.
    // 匿名帖子的结果永远不取决于作者的历史。
    expect(wallPostHolds({ ...base, imageCount: 1 })).toEqual(['image']);
    expect(wallPostHolds({ ...base, imageCount: 1, imagesReviewed: true })).toEqual(['image']);
  });

  it('always reviews housing, 捞人, 避雷 and events, except events from moderators', () => {
    expect(wallPostHolds({ ...base, category: 'housing', kind: 'sublet', anonymous: false })).toEqual(['category']);
    expect(wallPostHolds({ ...base, category: 'crush', kind: 'seek' })).toEqual(['category']);
    expect(wallPostHolds({ ...base, category: 'crush', kind: 'confess' })).toEqual([]);
    expect(wallPostHolds({ ...base, category: 'vent', kind: 'warning' })).toEqual(['category']);
    expect(wallPostHolds({ ...base, category: 'events', kind: 'event', anonymous: false })).toEqual(['category']);
    expect(wallPostHolds({ ...base, category: 'events', kind: 'event', anonymous: false, canModerate: true })).toEqual([]);
    expect(wallPostHolds({ ...base, category: 'housing', kind: 'seek', anonymous: false, canModerate: true })).toEqual(['category']);
  });

  it('lists every reason in the fixed order', () => {
    const holds = wallPostHolds({ ...base, category: 'vent', kind: 'warning', text: '代写 www.example.com 微信 abc_12345', imageCount: 1, reviewMode: 'all' });
    expect(holds).toEqual(['contact', 'link', 'keyword', 'image', 'category', 'review']);
    expect(holds).toEqual([...WALL_HOLD_REASONS]);
  });

  it('checks every text field of a post', () => {
    expect(wallPostText({ to: '致 你', title: '书桌', body: '', details: { place: 'DV 一楼', handedTo: 'Campus Police', time: '7pm' } })).toBe('致 你\n书桌\nDV 一楼\nCampus Police\n7pm');
    expect(wallPostHolds({ ...base, category: 'lost', kind: 'found', anonymous: true, text: wallPostText({ body: '', details: { place: '微信 abc_12345' } }) })).toEqual(['contact']);
  });
});

describe('media keys', () => {
  it('maps keys to URL names', () => {
    const key = `wall/${'a'.repeat(32)}.jpg`;
    expect(WALL_MEDIA_KEY_PATTERN.test(key)).toBe(true);
    expect(WALL_MEDIA_KEY_PATTERN.test(`moments/x/${'a'.repeat(32)}.jpg`)).toBe(false);
    expect(wallMediaName(key)).toBe(`${'a'.repeat(32)}.jpg`);
  });
});
