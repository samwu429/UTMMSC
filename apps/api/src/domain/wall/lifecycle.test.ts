import { describe, expect, it } from 'vitest';
import { WALL_ACTIVE_LISTINGS, WALL_CATEGORIES, type WallDetails } from '@utmmsc/shared';
import {
  wallBumpAvailableAt,
  wallBumpDue,
  wallBumpDueBy,
  wallBumpExpiresAt,
  wallDuplicateKey,
  wallDuplicateSince,
  wallImagesReviewed,
  wallListingCap,
  WALL_DUPLICATE_FIELDS,
  WALL_NEW_MEMBER_IMAGE_DAYS,
} from './lifecycle';

const DAY = 86_400_000;
const NOW = new Date('2026-10-24T12:00:00.000Z');
const ago = (days: number) => new Date(NOW.getTime() - days * DAY).toISOString();

describe('wallImagesReviewed', () => {
  it('reviews image posts until one was published, and for every member who joined in the last two weeks', () => {
    expect(wallImagesReviewed({ hasPublishedImagePost: false, memberCreatedAt: ago(400), now: NOW })).toBe(true);
    expect(wallImagesReviewed({ hasPublishedImagePost: true, memberCreatedAt: ago(400), now: NOW })).toBe(false);
    expect(wallImagesReviewed({ hasPublishedImagePost: true, memberCreatedAt: ago(WALL_NEW_MEMBER_IMAGE_DAYS - 1), now: NOW })).toBe(true);
    expect(wallImagesReviewed({ hasPublishedImagePost: true, memberCreatedAt: ago(WALL_NEW_MEMBER_IMAGE_DAYS), now: NOW })).toBe(false);
    expect(wallImagesReviewed({ hasPublishedImagePost: true, memberCreatedAt: '2026-01-01', now: NOW })).toBe(false);
    expect(wallImagesReviewed({ hasPublishedImagePost: true, memberCreatedAt: 'not a date', now: NOW })).toBe(true);
  });
});

describe('擦亮 timing', () => {
  it('is due WALL_BUMP_DAYS after the feed time, to the millisecond', () => {
    const feedAt = ago(7);
    expect(wallBumpAvailableAt(feedAt)).toBe(NOW.toISOString());
    expect(wallBumpDue(feedAt, NOW)).toBe(true);
    expect(wallBumpDue(new Date(Date.parse(feedAt) + 1).toISOString(), NOW)).toBe(false);
    expect(wallBumpDueBy(NOW)).toBe(feedAt);
  });

  it('starts the expiry again from the bump, or none for a category that never expires', () => {
    expect(wallBumpExpiresAt('market', NOW)).toBe(new Date(NOW.getTime() + 30 * DAY).toISOString());
    expect(wallBumpExpiresAt('housing', NOW)).toBe(new Date(NOW.getTime() + 45 * DAY).toISOString());
    expect(wallBumpExpiresAt('crush', NOW)).toBeNull();
  });
});

describe('caps and duplicates', () => {
  it('caps open posts only in the listing categories that have a cap', () => {
    for (const category of WALL_CATEGORIES) expect(wallListingCap(category), category).toBe(WALL_ACTIVE_LISTINGS[category] ?? null);
    expect(wallListingCap('market')).toBe(10);
    expect(wallListingCap('lost')).toBeNull();
  });

  it('compares posts on their whole text, ignoring case, width and whitespace', () => {
    const key = wallDuplicateKey({ title: '宜家 台灯', body: 'Almost NEW\n\n九成新', details: { place: 'DV' } });
    expect(wallDuplicateKey({ title: '宜家台灯', body: 'almost new 九成新', details: { place: 'ＤＶ' } })).toBe(key);
    expect(wallDuplicateKey({ title: '宜家台灯', body: 'almost new 九成新' })).not.toBe(key);
    expect(wallDuplicateKey({ to: '三楼', body: '你好' })).not.toBe(wallDuplicateKey({ body: '你好' }));
    // Each part is compared on its own, so text cannot slide from one field into the next.
    // 每一部分分别比较，因此文字不会从一个字段滑到下一个字段。
    expect(wallDuplicateKey({ title: '台灯', body: '九成新' })).not.toBe(wallDuplicateKey({ title: '台灯九成', body: '新' }));
    expect(wallDuplicateSince(NOW)).toBe(ago(7));
  });

  it('tells posts apart by every structured field, so a new date, price or rent is a new post', () => {
    const flat = (change: WallDetails = {}) =>
      wallDuplicateKey({ title: '转租', body: '近学校', details: { area: 'utm', rent: 900, start: '2026-11-01', end: '2027-04-30', room: 'master', ...change } });
    expect(flat()).toBe(flat());
    const changes: WallDetails[] = [{ rent: 950 }, { start: '2026-11-02' }, { end: '2027-05-01' }, { area: 'erin_mills' }, { room: 'second' }];
    for (const change of changes) {
      expect(flat(change), JSON.stringify(change)).not.toBe(flat());
    }
    const meal = (change: WallDetails = {}) =>
      wallDuplicateKey({ body: '周六打羽毛球，缺两个人', details: { date: '2026-12-19', time: '下午两点', place: 'RAWC', spots: 2, ...change } });
    for (const change of [{ date: '2026-12-26' }, { time: '下午三点' }, { place: 'Erin Mills' }, { spots: 1 }]) {
      expect(meal(change), JSON.stringify(change)).not.toBe(meal());
    }
    expect(wallDuplicateKey({ title: '台灯', body: '', details: { price: 15 } })).not.toBe(wallDuplicateKey({ title: '台灯', body: '', details: { price: 12 } }));
    expect(wallDuplicateKey({ body: '求助', details: { course: 'MAT135' } })).not.toBe(wallDuplicateKey({ body: '求助', details: { course: 'MAT136' } }));
    expect(wallDuplicateKey({ title: '捡到卡', body: '', details: { handedTo: 'Campus Police' } })).not.toBe(wallDuplicateKey({ title: '捡到卡', body: '' }));
    expect(WALL_DUPLICATE_FIELDS).toEqual(['date', 'time', 'price', 'rent', 'start', 'end', 'spots', 'course', 'area', 'room', 'place', 'handedTo']);
  });
});
