import { describe, expect, it } from 'vitest';
import { WALL_CATEGORIES, WALL_KINDS, wallDetailParts, wallTagLabel as sharedTag } from '@utmmsc/shared';
import {
  bumpDaysLeft,
  bumpLaterLabel,
  formatWallDay,
  formatWallDetailPart,
  formatWallRange,
  wallCardTime,
  wallDetailsLine,
  wallHoldsText,
  wallStampLabel,
  wallTagLabel,
} from './cardText';

const TODAY = '2026-12-18';

describe('wall card tag', () => {
  it('shows the chip and the kind, or the chip alone where the kind says the same in that language', () => {
    expect(wallTagLabel({ category: 'market', kind: 'sell' })).toEqual({ zh: '二手 · 出', en: 'Market · Selling' });
    expect(wallTagLabel({ category: 'lost', kind: 'found' })).toEqual({ zh: '失物 · 捡到', en: 'Lost · Found' });
    expect(wallTagLabel({ category: 'crush', kind: 'seek' })).toEqual({ zh: '表白 · 捞人', en: 'Crush · Looking for' });
    expect(wallTagLabel({ category: 'vent', kind: 'vent' })).toEqual({ zh: '树洞', en: 'Vent' });
    // Compared in each language, as the admin queue does, so English never repeats a word.
    // 两种语言分别比较，与管理端审核列表一致，英文因此不会重复同一个词。
    expect(wallTagLabel({ category: 'lost', kind: 'lost' })).toEqual({ zh: '失物 · 丢失', en: 'Lost' });
    expect(wallTagLabel({ category: 'crush', kind: 'confess' })).toEqual({ zh: '表白', en: 'Crush · Confession' });
    expect(wallTagLabel({ category: 'events', kind: 'event' })).toEqual({ zh: '活动', en: 'Events · Event' });
  });

  it('is the shared tag, so members and moderators see the same one', () => {
    for (const category of WALL_CATEGORIES) {
      for (const kind of WALL_KINDS[category]) expect(wallTagLabel({ category, kind }), `${category}/${kind}`).toEqual(sharedTag(category, kind));
    }
  });
});

describe('wall card dates', () => {
  it('writes a day without the year in the current year, and with it otherwise', () => {
    expect(formatWallDay('2026-12-21', TODAY, 'zh')).toBe('12月21日');
    expect(formatWallDay('2026-12-21', TODAY, 'en')).toBe('Dec 21');
    expect(formatWallDay('2027-01-05', TODAY, 'zh')).toBe('2027年1月5日');
    expect(formatWallDay('2027-01-05', TODAY, 'en')).toBe('Jan 5, 2027');
    expect(formatWallDay('not a day', TODAY, 'en')).toBe('not a day');
  });

  it('joins a range with an en dash, writing a shared year that is not this year only once', () => {
    expect(formatWallRange('2026-12-20', '2026-12-31', TODAY, 'zh')).toBe('12月20日–12月31日');
    expect(formatWallRange('2026-12-20', '2026-12-31', TODAY, 'en')).toBe('Dec 20–Dec 31');
    expect(formatWallRange('2027-01-01', '2027-04-30', TODAY, 'zh')).toBe('2027年1月1日–4月30日');
    expect(formatWallRange('2027-05-01', '2027-08-31', TODAY, 'en')).toBe('May 1–Aug 31, 2027');
    // Ends in different years each keep their own.
    // 两端年份不同时各自带上年份。
    expect(formatWallRange('2026-12-28', '2027-04-30', TODAY, 'zh')).toBe('12月28日–2027年4月30日');
    expect(formatWallRange('2026-12-28', '2027-04-30', TODAY, 'en')).toBe('Dec 28–Apr 30, 2027');
    expect(formatWallRange('2027-12-28', '2028-01-30', TODAY, 'en')).toBe('Dec 28, 2027–Jan 30, 2028');
  });

  it('puts a prefix before a date that has one', () => {
    expect(formatWallDetailPart({ type: 'date', from: '2026-12-28', prefix: { zh: '起租', en: 'From' } }, TODAY, 'zh')).toBe('起租 12月28日');
    expect(formatWallDetailPart({ type: 'date', from: '2026-12-28', prefix: { zh: '起租', en: 'From' } }, TODAY, 'en')).toBe('From Dec 28');
    expect(formatWallDetailPart({ type: 'text', zh: '主卧', en: 'Master bedroom' }, TODAY, 'en')).toBe('Master bedroom');
  });
});

describe('wall card details line', () => {
  it('joins the facts of a listing with a middle dot', () => {
    expect(wallDetailsLine(wallDetailParts('market', 'sell', { price: 40, area: 'erin_mills' }), TODAY, 'zh')).toBe('$40 · Erin Mills');
    expect(wallDetailsLine(wallDetailParts('market', 'buy', { price: 100, area: 'utm' }), TODAY, 'en')).toBe('Budget $100 · On campus');
    expect(wallDetailsLine(wallDetailParts('market', 'free', { area: 'utm' }), TODAY, 'zh')).toBe('免费 · 校内');
  });

  it('formats the dates inside the line in the reader’s language', () => {
    const sublet = wallDetailParts('housing', 'sublet', { start: '2027-05-01', end: '2027-08-31', rent: 850, room: 'master' });
    expect(wallDetailsLine(sublet, TODAY, 'zh')).toBe('2027年5月1日–8月31日 · $850/月 · 主卧');
    expect(wallDetailsLine(sublet, '2027-01-10', 'en')).toBe('May 1–Aug 31 · $850/mo · Master bedroom');
    const open = wallDetailParts('housing', 'seek', { start: '2026-12-28', rent: 700 });
    expect(wallDetailsLine(open, TODAY, 'zh')).toBe('起租 12月28日 · 预算 $700/月');
    const meal = wallDetailParts('buddy', 'meal', { date: '2026-12-19', time: '18:30', place: '食堂', spots: 2 });
    expect(wallDetailsLine(meal, TODAY, 'en')).toBe('Dec 19 · 18:30 · 食堂 · 2 more wanted');
  });

  it('is empty for a post with no facts', () => {
    expect(wallDetailsLine(wallDetailParts('crush', 'confess', {}), TODAY, 'zh')).toBe('');
  });
});

describe('wall card stamp', () => {
  it('says what the author marked, or that the time ran out, and nothing while open', () => {
    expect(wallStampLabel({ category: 'market', kind: 'sell', state: 'resolved' })).toEqual({ zh: '已出', en: 'Sold' });
    expect(wallStampLabel({ category: 'lost', kind: 'lost', state: 'resolved' })).toEqual({ zh: '已找到', en: 'Found' });
    expect(wallStampLabel({ category: 'housing', kind: 'sublet', state: 'expired' })).toEqual({ zh: '已过期', en: 'Expired' });
    expect(wallStampLabel({ category: 'events', kind: 'event', state: 'expired' })).toEqual({ zh: '已结束', en: 'Ended' });
    expect(wallStampLabel({ category: 'market', kind: 'sell', state: 'open' })).toBeNull();
    // A kind with no mark of its own still gets a stamp.
    // 没有专属标记的小类仍有印章。
    expect(wallStampLabel({ category: 'events', kind: 'notice', state: 'resolved' })).toEqual({ zh: '已完成', en: 'Done' });
  });
});

describe('wall 擦亮 countdown', () => {
  const now = Date.parse('2026-12-18T12:00:00Z');

  it('counts whole days up, at least one, and nothing once it is time', () => {
    expect(bumpDaysLeft(undefined, now)).toBeNull();
    expect(bumpDaysLeft('2026-12-18T11:00:00Z', now)).toBeNull();
    expect(bumpDaysLeft('2026-12-18T13:00:00Z', now)).toBe(1);
    expect(bumpDaysLeft('2026-12-21T12:00:00Z', now)).toBe(3);
    expect(bumpDaysLeft('2026-12-21T12:00:01Z', now)).toBe(4);
    expect(bumpDaysLeft('nonsense', now)).toBeNull();
  });

  it('says when 擦亮 opens', () => {
    expect(bumpLaterLabel(3)).toEqual({ zh: '3 天后可以擦亮', en: 'Bump available in 3 days' });
    expect(bumpLaterLabel(1).en).toBe('Bump available in 1 day');
  });
});

describe('wall review reasons and time', () => {
  it('lists why a post waits, in order', () => {
    expect(wallHoldsText(['contact', 'image'], 'zh')).toBe('含联系方式、图片待审核');
    expect(wallHoldsText(['contact', 'image'], 'en')).toBe('Contact details, Images');
    expect(wallHoldsText([], 'zh')).toBe('');
  });

  it('shows the bump time once bumped, else when it went up', () => {
    expect(wallCardTime({ createdAt: '2026-12-01T00:00:00Z', bumpedAt: null })).toEqual({ at: '2026-12-01T00:00:00Z', bumped: false });
    expect(wallCardTime({ createdAt: '2026-12-01T00:00:00Z', bumpedAt: '2026-12-09T00:00:00Z' })).toEqual({ at: '2026-12-09T00:00:00Z', bumped: true });
    expect(wallCardTime({ createdAt: '2026-12-01T00:00:00Z', bumpedAt: '2026-12-09T00:00:00Z', state: 'expired' })).toEqual({ at: '2026-12-09T00:00:00Z', bumped: true });
  });

  it('never shows 擦亮于 on a resolved post', () => {
    expect(wallCardTime({ createdAt: '2026-12-01T00:00:00Z', bumpedAt: '2026-12-09T00:00:00Z', state: 'resolved' })).toEqual({ at: '2026-12-01T00:00:00Z', bumped: false });
  });

  it('leaves a full 搭子 post’s spots out of its details line', () => {
    const meal = { date: '2026-12-19', time: '18:30', spots: 2 } as const;
    expect(wallDetailsLine(wallDetailParts('buddy', 'meal', meal, 'resolved'), TODAY, 'zh')).toBe('12月19日 · 18:30');
    expect(wallDetailsLine(wallDetailParts('buddy', 'meal', meal, 'open'), TODAY, 'zh')).toBe('12月19日 · 18:30 · 还差 2 人');
  });
});
