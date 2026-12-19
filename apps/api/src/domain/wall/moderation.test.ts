import { describe, expect, it } from 'vitest';
import {
  WALL_AUTO_HIDE_REPORTS,
  WALL_CATEGORIES,
  WALL_CATEGORY_SPECS,
  WALL_DAILY_POSTS,
  WALL_KINDS,
  WALL_REPORT_REASONS,
  WALL_URGENT_HIDES_PER_DAY,
  WALL_URGENT_REPORT_REASONS,
  wallFieldsFor,
  wallResolvedLabel,
  type WallKind,
} from '@utmmsc/shared';
import {
  decodeWallCursor,
  decodeWallHotCursor,
  decodeWallReportsCursor,
  encodeWallCursor,
  encodeWallHotCursor,
  encodeWallReportsCursor,
} from './cursor';
import { WallInputError } from './input';
import { wallPostPlacement } from './lifecycle';
import {
  effectiveWallMute,
  planWallMove,
  shouldAutoHide,
  WALL_REPORT_CLEARING_ACTIONS,
  wallMovedHolds,
  wallPostsLeft,
  wallReporterEligible,
  wallReporterJoinedBy,
  type WallAutoHideFacts,
  type WallMoveHoldFacts,
  type WallMoveSource,
} from './moderation';
import { planWallCommentNotices } from './notices';

const NOW = '2026-10-24T12:00:00.000Z';

describe('wallPostPlacement', () => {
  it('publishes without holds, and holds with any, the legacy reason being contact first, then review', () => {
    expect(wallPostPlacement([])).toEqual({ status: 'published', holdReason: null });
    expect(wallPostPlacement(['contact'])).toEqual({ status: 'pending', holdReason: 'contact' });
    expect(wallPostPlacement(['review'])).toEqual({ status: 'pending', holdReason: 'review' });
    expect(wallPostPlacement(['link', 'keyword', 'image', 'category'])).toEqual({ status: 'pending', holdReason: 'review' });
    expect(wallPostPlacement(['contact', 'link', 'review'])).toEqual({ status: 'pending', holdReason: 'contact' });
  });
});

/** A report that hides nothing: not urgent, from an eligible member, alone on an item nobody cleared. */
/** 不会隐藏任何内容的投诉：非紧急、来自计入的成员、内容上只有这一条投诉且没有人处理过。 */
const QUIET: WallAutoHideFacts = {
  reason: 'harassment',
  reporterEligible: true,
  urgentHidesLastDay: 0,
  dismissedBefore: false,
  eligibleOpenReports: 1,
  cleared: false,
};

describe('shouldAutoHide', () => {
  it('hides at the third distinct eligible report, unless a moderator cleared the item', () => {
    expect(shouldAutoHide({ ...QUIET, eligibleOpenReports: WALL_AUTO_HIDE_REPORTS - 1 })).toBeNull();
    expect(shouldAutoHide({ ...QUIET, eligibleOpenReports: WALL_AUTO_HIDE_REPORTS })).toBe('reports');
    expect(shouldAutoHide({ ...QUIET, eligibleOpenReports: WALL_AUTO_HIDE_REPORTS + 4 })).toBe('reports');
    expect(shouldAutoHide({ ...QUIET, eligibleOpenReports: WALL_AUTO_HIDE_REPORTS, cleared: true })).toBeNull();
    // The count is of eligible reporters only, so a report from a new member still adds up once others agree.
    // 计数只包括计入的投诉人，因此新成员的投诉在其他人也投诉时仍然可以凑够数。
    expect(shouldAutoHide({ ...QUIET, reporterEligible: false, eligibleOpenReports: WALL_AUTO_HIDE_REPORTS })).toBe('reports');
  });

  it('hides on one urgent report from an eligible member, and only those four reasons do', () => {
    for (const reason of WALL_REPORT_REASONS) {
      expect(shouldAutoHide({ ...QUIET, reason }), reason).toBe(WALL_URGENT_REPORT_REASONS.includes(reason) ? 'urgent' : null);
    }
    // An urgent report hides even what a moderator approved: 这是关于我 must always work.
    // 紧急投诉连管理员通过的内容也会隐藏：「这是关于我」必须始终有效。
    expect(shouldAutoHide({ ...QUIET, reason: 'about_me', cleared: true })).toBe('urgent');
  });

  it('stops urgent hides by a new member, at the daily cap, and after a dismissed report on the same item', () => {
    const urgent: WallAutoHideFacts = { ...QUIET, reason: 'privacy' };
    expect(shouldAutoHide({ ...urgent, reporterEligible: false })).toBeNull();
    expect(shouldAutoHide({ ...urgent, urgentHidesLastDay: WALL_URGENT_HIDES_PER_DAY - 1 })).toBe('urgent');
    expect(shouldAutoHide({ ...urgent, urgentHidesLastDay: WALL_URGENT_HIDES_PER_DAY })).toBeNull();
    expect(shouldAutoHide({ ...urgent, dismissedBefore: true })).toBeNull();
    // Stopped as urgent, it still counts toward the threshold like any report.
    // 作为紧急投诉被拦下后，它仍像普通投诉一样计入阈值。
    expect(shouldAutoHide({ ...urgent, dismissedBefore: true, eligibleOpenReports: WALL_AUTO_HIDE_REPORTS })).toBe('reports');
    expect(shouldAutoHide({ ...urgent, urgentHidesLastDay: 9, eligibleOpenReports: WALL_AUTO_HIDE_REPORTS, cleared: true })).toBeNull();
  });

  it('counts restores and dismissals as clearing an item of reports, but not an approval before it was published', () => {
    // Every 租房 post is approved before it shows, so an approval must not stop 诈骗 reports from taking one down.
    // 每条租房帖都要先审核通过才会显示，因此审核通过不能阻止「诈骗」投诉把它撤下。
    expect([...WALL_REPORT_CLEARING_ACTIONS].sort()).toEqual(['dismiss_reports', 'restore_comment', 'restore_post']);
    expect(WALL_REPORT_CLEARING_ACTIONS).not.toContain('approve_post');
  });

  it('counts a reporter from WALL_REPORTER_MIN_DAYS after they joined', () => {
    const now = new Date('2026-10-24T12:00:00.000Z');
    expect(wallReporterJoinedBy(now)).toBe('2026-10-10T12:00:00.000Z');
    expect(wallReporterEligible('2026-10-10T12:00:00.000Z', now)).toBe(true);
    expect(wallReporterEligible('2026-10-10T12:00:00.001Z', now)).toBe(false);
    expect(wallReporterEligible('2025-01-01T00:00:00.000Z', now)).toBe(true);
    expect(wallReporterEligible('not a date', now)).toBe(false);
  });
});

describe('planWallMove', () => {
  const NOW_FEED = '2026-10-24T12:00:00.000Z';
  const source = (over: Partial<WallMoveSource> = {}): WallMoveSource => ({ anonymous: false, mediaCount: 0, details: {}, feedAt: NOW_FEED, expiresAt: null, ...over });
  /** The refusal of a move as { code, message }, or null when the move is planned. */
  /** 移动被拒绝时的 { code, message }；移动可以进行时为 null。 */
  const refusal = (post: WallMoveSource, to: { category: (typeof WALL_CATEGORIES)[number]; kind: WallKind }) => {
    try {
      planWallMove(post, to);
      return null;
    } catch (error) {
      if (!(error instanceof WallInputError)) throw error;
      return { code: error.code, message: error.message };
    }
  };

  it('refuses an anonymous post into a signed_only category, and more images than the category takes', () => {
    for (const category of WALL_CATEGORIES) {
      const to = { category, kind: WALL_KINDS[category][0] as WallKind };
      const signedOnly = WALL_CATEGORY_SPECS[category].identity === 'signed_only';
      expect(refusal(source({ anonymous: true }), to)?.code ?? null, category).toBe(signedOnly ? 'wall_move_identity' : null);
      expect(refusal(source(), to), category).toBeNull();
      const max = WALL_CATEGORY_SPECS[category].maxImages;
      expect(refusal(source({ mediaCount: max }), to), category).toBeNull();
      expect(refusal(source({ mediaCount: max + 1 }), to)?.code, category).toBe('wall_move_media');
    }
    expect(refusal(source({ mediaCount: 1 }), { category: 'crush', kind: 'confess' })).toEqual({ code: 'wall_move_media', message: '表白帖不能带图片，这条帖子不能移过去' });
    expect(refusal(source({ mediaCount: 5 }), { category: 'lost', kind: 'found' })).toEqual({ code: 'wall_move_media', message: '失物帖最多 4 张图片，这条帖子不能移过去' });
    expect(refusal(source({ anonymous: true }), { category: 'market', kind: 'sell' })).toEqual({ code: 'wall_move_identity', message: '二手帖需要实名，匿名帖不能移过去' });
  });

  it('keeps only the fields the new category and kind take, without checking required ones', () => {
    const details = { price: 40, area: 'utm' as const, place: 'DV', date: '2026-10-20', handedTo: 'Campus Police', course: 'MAT135H5' };
    for (const category of WALL_CATEGORIES) {
      for (const kind of WALL_KINDS[category] as readonly WallKind[]) {
        const plan = planWallMove(source({ details }), { category, kind });
        const takes = wallFieldsFor(category, kind).map((each) => each.field);
        expect(Object.keys(plan.details).sort(), `${category} ${kind}`).toEqual(takes.filter((field) => field in details).sort());
      }
    }
    expect(planWallMove(source({ details }), { category: 'lost', kind: 'lost' }).details).toEqual({ place: 'DV', date: '2026-10-20' });
    expect(planWallMove(source({ details }), { category: 'housing', kind: 'sublet' }).details).toEqual({ area: 'utm' });
    expect(planWallMove(source({ details }), { category: 'crush', kind: 'confess' }).details).toEqual({});
  });

  it('counts the new expiry from the feed time, and keeps the stored one of a post never on the wall', () => {
    expect(planWallMove(source(), { category: 'market', kind: 'sell' }).expiresAt).toBe('2026-11-23T12:00:00.000Z');
    expect(planWallMove(source({ expiresAt: '2026-11-23T12:00:00.000Z' }), { category: 'vent', kind: 'vent' }).expiresAt).toBeNull();
    // A meetup with a date ends the day after it, whatever the feed time.
    // 填写了日期的搭子在该日期的第二天结束，与排序时间无关。
    expect(planWallMove(source({ details: { date: '2026-10-30' } }), { category: 'buddy', kind: 'meal' }).expiresAt).toBe('2026-11-01T05:00:00.000Z');
    expect(planWallMove(source({ feedAt: null, expiresAt: null }), { category: 'market', kind: 'sell' }).expiresAt).toBeNull();
  });

  it('clears the resolved mark exactly when the new kind has no resolved wording', () => {
    for (const category of WALL_CATEGORIES) {
      for (const kind of WALL_KINDS[category] as readonly WallKind[]) {
        expect(planWallMove(source(), { category, kind }).clearResolved, `${category} ${kind}`).toBe(wallResolvedLabel(category, kind) === null);
      }
    }
  });
});

describe('wallMovedHolds', () => {
  const facts = (over: Partial<WallMoveHoldFacts> = {}): WallMoveHoldFacts => ({
    from: { category: 'housing', kind: 'sublet' },
    to: { category: 'market', kind: 'sell' },
    anonymous: false,
    text: '转租一间房',
    imageCount: 0,
    holds: ['category'],
    author: { imagesReviewed: false, canModerate: false },
    ...over,
  });

  it('drops the hold of a reviewed kind on leaving it, and adds it on entering one', () => {
    expect(wallMovedHolds(facts())).toEqual([]);
    expect(wallMovedHolds(facts({ from: { category: 'market', kind: 'sell' }, to: { category: 'housing', kind: 'sublet' }, holds: ['link'], text: '看房 https://example.com' }))).toEqual([
      'link',
      'category',
    ]);
    // 捞人 is the one reviewed kind of 表白, for an anonymous post too.
    // 「捞人」是「表白」中唯一需要审核的小类，匿名帖也一样。
    const crush = { anonymous: true, holds: [], text: '在图书馆见过你', author: null } as const;
    expect(wallMovedHolds(facts({ ...crush, from: { category: 'crush', kind: 'confess' }, to: { category: 'crush', kind: 'seek' } }))).toEqual(['category']);
    expect(wallMovedHolds(facts({ ...crush, from: { category: 'crush', kind: 'seek' }, to: { category: 'crush', kind: 'wish' }, holds: ['category'] }))).toEqual([]);
  });

  it('checks contact details against the new category, and keeps the text holds', () => {
    const phone = '电话 13812345678';
    // A signed listing may carry the poster's own number; a signed 表白 may not.
    // 实名的信息类帖子可以带发帖人自己的号码；实名表白不可以。
    expect(wallMovedHolds(facts({ from: { category: 'crush', kind: 'confess' }, to: { category: 'market', kind: 'sell' }, text: phone, holds: ['contact'] }))).toEqual([]);
    expect(wallMovedHolds(facts({ from: { category: 'market', kind: 'sell' }, to: { category: 'crush', kind: 'confess' }, text: phone, holds: [] }))).toEqual(['contact']);
    expect(wallMovedHolds(facts({ from: { category: 'vent', kind: 'vent' }, to: { category: 'crush', kind: 'confess' }, anonymous: true, text: phone, holds: ['contact'], author: null }))).toEqual(['contact']);
  });

  it('keeps review exactly when the post had it', () => {
    expect(wallMovedHolds(facts({ holds: ['category', 'review'] }))).toEqual(['review']);
    expect(wallMovedHolds(facts({ holds: ['category'] }))).not.toContain('review');
  });

  it('reads the author from the post\'s own holds where they tell, and from the facts given otherwise', () => {
    const images = { imageCount: 2, from: { category: 'market', kind: 'sell' }, to: { category: 'lost', kind: 'found' } } as const;
    // Neither category forces an image review, so the old hold says whether the author's images were reviewed.
    // 两个分类都不强制审核图片，因此原来的图片审核原因说明了作者的图片是否需要审核。
    expect(wallMovedHolds(facts({ ...images, holds: ['image'], author: { imagesReviewed: false, canModerate: false } }))).toEqual(['image']);
    expect(wallMovedHolds(facts({ ...images, holds: [], author: { imagesReviewed: true, canModerate: false } }))).toEqual([]);
    // 树洞 reviews every image, so leaving it falls back to the author's facts as at creation.
    // 「树洞」审核每一张图片，因此移出时以发帖时作者的情况为准。
    const fromVent = { imageCount: 1, from: { category: 'vent', kind: 'vent' }, to: { category: 'lost', kind: 'found' }, holds: ['image'] } as const;
    expect(wallMovedHolds(facts({ ...fromVent, author: { imagesReviewed: true, canModerate: false } }))).toEqual(['image']);
    expect(wallMovedHolds(facts({ ...fromVent, author: { imagesReviewed: false, canModerate: false } }))).toEqual([]);
    // An anonymous post's images are always reviewed, whoever wrote it.
    // 匿名帖的图片一律先审核，与作者是谁无关。
    expect(wallMovedHolds(facts({ ...fromVent, to: { category: 'ask', kind: 'question' }, anonymous: true, author: null }))).toEqual(['image']);
  });

  it('lets an officer\'s post into 活动 without the category hold, judged by the old hold where it tells', () => {
    const toEvents = { from: { category: 'market', kind: 'sell' }, to: { category: 'events', kind: 'event' }, holds: [] } as const;
    expect(wallMovedHolds(facts({ ...toEvents, author: { imagesReviewed: false, canModerate: true } }))).toEqual([]);
    expect(wallMovedHolds(facts({ ...toEvents, author: { imagesReviewed: false, canModerate: false } }))).toEqual(['category']);
    // From one 活动 kind to another, the old hold beats the author's role read now.
    // 从「活动」的一个小类移到另一个时，原来的审核原因优先于现在读取的作者身份。
    const withinEvents = { from: { category: 'events', kind: 'event' }, to: { category: 'events', kind: 'notice' } } as const;
    expect(wallMovedHolds(facts({ ...withinEvents, holds: ['category'], author: { imagesReviewed: false, canModerate: true } }))).toEqual(['category']);
    expect(wallMovedHolds(facts({ ...withinEvents, holds: ['link'], text: 'https://example.com', author: { imagesReviewed: false, canModerate: false } }))).toEqual(['link']);
  });
});

describe('caps and thresholds', () => {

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

  it('round-trips a reports-tab cursor with its urgency, and refuses a plain or tampered one', () => {
    for (const urgent of [true, false]) {
      const cursor = { at: NOW, id: 'wps_abc', urgent };
      expect(decodeWallReportsCursor(encodeWallReportsCursor(cursor))).toEqual(cursor);
    }
    expect(decodeWallReportsCursor(encodeWallCursor({ at: NOW, id: 'wps_abc' }))).toBeNull();
    expect(decodeWallReportsCursor(encodeWallHotCursor(2))).toBeNull();
    expect(decodeWallCursor(encodeWallReportsCursor({ at: NOW, id: 'wps_abc', urgent: true }))).toBeNull();
    const forged = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
    expect(decodeWallReportsCursor(forged(['reports', 2, encodeWallCursor({ at: NOW, id: 'x' })]))).toBeNull();
    expect(decodeWallReportsCursor(forged(['reports', 1, 'not a cursor']))).toBeNull();
    expect(decodeWallReportsCursor(forged(['reports', 1, encodeWallCursor({ at: '2026-10-24', id: 'x' })]))).toBeNull();
    expect(decodeWallReportsCursor('%%%')).toBeNull();
    expect(decodeWallReportsCursor(undefined)).toBeNull();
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
