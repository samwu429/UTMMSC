import { describe, expect, it } from 'vitest';
import { WALL_AUTO_HIDE_REPORTS, WALL_DAILY_POSTS } from '@utmmsc/shared';
import { decodeWallCursor, decodeWallHotCursor, encodeWallCursor, encodeWallHotCursor } from './cursor';
import { effectiveWallMute, shouldAutoHide, wallPostPlacement, wallPostsLeft } from './moderation';
import { planWallCommentNotices } from './notices';

const NOW = '2026-10-24T12:00:00.000Z';

describe('wallPostPlacement', () => {
  it('holds contact details first, then everything while 发布前审核 is on', () => {
    expect(wallPostPlacement({ hasContact: false, reviewMode: 'off' })).toEqual({ status: 'published', holdReason: null });
    expect(wallPostPlacement({ hasContact: true, reviewMode: 'off' })).toEqual({ status: 'pending', holdReason: 'contact' });
    expect(wallPostPlacement({ hasContact: false, reviewMode: 'all' })).toEqual({ status: 'pending', holdReason: 'review' });
    expect(wallPostPlacement({ hasContact: true, reviewMode: 'all' })).toEqual({ status: 'pending', holdReason: 'contact' });
  });
});

describe('caps and thresholds', () => {
  it('hides at the third distinct report', () => {
    expect(shouldAutoHide(WALL_AUTO_HIDE_REPORTS - 1)).toBe(false);
    expect(shouldAutoHide(WALL_AUTO_HIDE_REPORTS)).toBe(true);
  });

  it('counts the posts left in the rolling day', () => {
    expect(wallPostsLeft(0)).toBe(WALL_DAILY_POSTS);
    expect(wallPostsLeft(WALL_DAILY_POSTS + 3)).toBe(0);
  });
});

describe('effectiveWallMute', () => {
  it('picks the active mute that ends last, a mute until lifted beating any date', () => {
    expect(effectiveWallMute([], NOW)).toBeNull();
    expect(effectiveWallMute([{ until: '2026-10-24T11:00:00.000Z', reason: '过期', createdAt: '2026-10-20T00:00:00.000Z' }], NOW)).toBeNull();
    const rows = [
      { until: '2026-10-25T00:00:00.000Z', reason: '一天', createdAt: '2026-10-24T00:00:00.000Z' },
      { until: '2026-10-31T00:00:00.000Z', reason: '一周', createdAt: '2026-10-23T00:00:00.000Z' },
    ];
    expect(effectiveWallMute(rows, NOW)).toEqual({ until: '2026-10-31T00:00:00.000Z', reason: '一周' });
    expect(effectiveWallMute([...rows, { until: null, reason: '永久', createdAt: '2026-10-01T00:00:00.000Z' }], NOW)).toEqual({ until: 'forever', reason: '永久' });
  });
});

describe('planWallCommentNotices', () => {
  it('tells the post author about a comment, never about their own', () => {
    expect(planWallCommentNotices({ actorId: 'a', postAuthorId: 'author', replyToAuthorId: null })).toEqual([{ recipientId: 'author', kind: 'comment' }]);
    expect(planWallCommentNotices({ actorId: 'author', postAuthorId: 'author', replyToAuthorId: null })).toEqual([]);
  });

  it('sends a reply to the member answered and the post author a comment, never twice to one member', () => {
    expect(planWallCommentNotices({ actorId: 'a', postAuthorId: 'author', replyToAuthorId: 'b' })).toEqual([
      { recipientId: 'b', kind: 'reply' },
      { recipientId: 'author', kind: 'comment' },
    ]);
    expect(planWallCommentNotices({ actorId: 'a', postAuthorId: 'author', replyToAuthorId: 'author' })).toEqual([{ recipientId: 'author', kind: 'reply' }]);
    expect(planWallCommentNotices({ actorId: 'a', postAuthorId: 'author', replyToAuthorId: 'a' })).toEqual([{ recipientId: 'author', kind: 'comment' }]);
    expect(planWallCommentNotices({ actorId: 'author', postAuthorId: 'author', replyToAuthorId: 'b' })).toEqual([{ recipientId: 'b', kind: 'reply' }]);
  });
});

describe('wall cursors', () => {
  it('round-trips a keyset cursor and refuses a tampered one', () => {
    const cursor = { at: NOW, id: 'wps_abc' };
    expect(decodeWallCursor(encodeWallCursor(cursor))).toEqual(cursor);
    expect(decodeWallCursor('not a cursor')).toBeNull();
  });

  it('round-trips a hot page and refuses anything else', () => {
    expect(decodeWallHotCursor(encodeWallHotCursor(3))).toBe(3);
    expect(decodeWallHotCursor(encodeWallCursor({ at: NOW, id: 'x' }))).toBeNull();
    expect(decodeWallHotCursor(encodeWallHotCursor(0))).toBeNull();
    expect(decodeWallHotCursor(encodeWallHotCursor(5000))).toBeNull();
    expect(decodeWallHotCursor('%%%')).toBeNull();
    expect(decodeWallHotCursor(null)).toBeNull();
  });
});
