import { describe, expect, it } from 'vitest';
import { WALL_CATEGORIES, type WallMedia, type WallPost, type WallQueueItem } from '@utmmsc/shared';
import { canMoveTo, movedPost, wallMoveBlock, wallMoveBlockLabel, wallMoveChoices, wallMoveDroppedFields } from './wallMove';
import { belongsIn, countChanges, decideItem, itemKey, replaceItem, syncPost, type WallQueuePage } from './wallQueue';

/**
 * 移到其他分类: which categories a post may go to (never an anonymous post into a signed-only category, never more
 * images than the category takes), what it loses there, and how the move shows on every list.
 * 「移到其他分类」：帖子可以去哪些分类（匿名帖从不去只能实名的分类，图片数从不超过该分类的上限），移过去会失去什么，以及移动如何显示在每个列表上。
 */

const NOW = new Date('2026-12-18T15:00:00.000Z');

function post(extra: Partial<WallPost> = {}): WallPost {
  return {
    id: 'wp_1',
    category: 'ask',
    kind: 'question',
    anonymous: true,
    author: null,
    title: null,
    body: '有人收 MAT135 的课本吗',
    to: null,
    details: { course: 'MAT135H5' },
    media: [],
    theme: 'mist',
    createdAt: '2026-12-10T10:00:00.000Z',
    bumpedAt: null,
    state: 'open',
    resolvedAt: null,
    expiresAt: null,
    pinned: false,
    likeCount: 0,
    likedByMe: false,
    commentCount: 0,
    isMine: false,
    canDelete: false,
    canReport: false,
    canInteract: true,
    canLike: true,
    canModerate: true,
    canResolve: false,
    canBump: false,
    status: 'published',
    ...extra,
  };
}

function photos(count: number): WallMedia[] {
  return Array.from({ length: count }, (_, index) => ({
    key: `wall/${String(index).padStart(32, 'a')}.jpg`,
    previewKey: `wall/${String(index).padStart(32, 'b')}.jpg`,
    width: 800,
    height: 600,
  }));
}

describe('where a post may go', () => {
  it('keeps an anonymous post out of the signed-only categories, and nothing else', () => {
    const blocked = wallMoveChoices(post({ anonymous: true })).filter((choice) => choice.block !== null);
    expect(blocked).toEqual([
      { category: 'market', block: 'signed_only' },
      { category: 'buddy', block: 'signed_only' },
      { category: 'housing', block: 'signed_only' },
      { category: 'events', block: 'signed_only' },
    ]);
    expect(wallMoveChoices(post({ anonymous: false })).every((choice) => choice.block === null)).toBe(true);
  });

  it('keeps a post out of categories with fewer image slots than it has images', () => {
    expect(wallMoveBlock(post({ anonymous: false, media: photos(1) }), 'crush')).toBe('media');
    expect(wallMoveBlock(post({ anonymous: false, media: photos(1) }), 'buddy')).toBe('media');
    expect(wallMoveBlock(post({ anonymous: false, media: photos(4) }), 'vent')).toBeNull();
    expect(wallMoveBlock(post({ anonymous: false, media: photos(5) }), 'vent')).toBe('media');
    expect(wallMoveBlock(post({ anonymous: false, media: photos(9) }), 'market')).toBeNull();
    expect(wallMoveBlock(post({ anonymous: false, media: photos(9) }), 'housing')).toBeNull();
    // An anonymous post with images is blocked for identity first, which is the reason shown.
    // 带图片的匿名帖首先因身份受阻，显示的也是这个原因。
    expect(wallMoveBlock(post({ anonymous: true, media: photos(5) }), 'buddy')).toBe('signed_only');
  });

  it('lists every category in chip order', () => {
    expect(wallMoveChoices(post()).map((choice) => choice.category)).toEqual([...WALL_CATEGORIES]);
  });

  it('takes a kind of the target category, somewhere allowed and not where the post already is', () => {
    const asked = post();
    expect(canMoveTo(asked, { category: 'ask', kind: 'question' })).toBe(false);
    expect(canMoveTo(asked, { category: 'ask', kind: 'favour' })).toBe(true);
    expect(canMoveTo(asked, { category: 'lost', kind: 'lost' })).toBe(true);
    expect(canMoveTo(asked, { category: 'lost', kind: 'sell' })).toBe(false);
    expect(canMoveTo(asked, { category: 'market', kind: 'sell' })).toBe(false);
    expect(canMoveTo(post({ anonymous: false }), { category: 'market', kind: 'sell' })).toBe(true);
  });

  it('says why a category is not offered, in both languages', () => {
    expect(wallMoveBlockLabel('signed_only', 'market', 0)).toEqual(['只能实名，匿名帖不能移过去', 'Signed only; an anonymous post cannot go here']);
    expect(wallMoveBlockLabel('media', 'crush', 2)).toEqual(['不能带图片，这条有 2 张', 'Takes no images; this post has 2']);
    expect(wallMoveBlockLabel('media', 'vent', 6)).toEqual(['最多 4 张图片，这条有 6 张', 'Takes 4 images at most; this post has 6']);
  });
});

describe('what a move drops', () => {
  it('names the fields the new category and kind do not take', () => {
    const sale = post({ category: 'market', kind: 'sell', anonymous: false, details: { price: 40, area: 'erin_mills' } });
    expect(wallMoveDroppedFields(sale, { category: 'market', kind: 'free' })).toEqual(['price']);
    expect(wallMoveDroppedFields(sale, { category: 'housing', kind: 'sublet' })).toEqual(['price']);
    expect(wallMoveDroppedFields(sale, { category: 'vent', kind: 'vent' })).toEqual(['price', 'area']);
    expect(wallMoveDroppedFields(post(), { category: 'lost', kind: 'lost' })).toEqual(['course']);
    expect(wallMoveDroppedFields(post({ details: {} }), { category: 'crush', kind: 'confess' })).toEqual([]);
  });
});

describe('the post after a move', () => {
  it('files it under the new category and kind with the fields it takes, its colour, and title and text kept', () => {
    const sale = post({ category: 'market', kind: 'sell', anonymous: false, title: '宜家书桌', theme: 'sand', details: { price: 40, area: 'erin_mills' }, status: 'pending' });
    const moved = movedPost(sale, { category: 'housing', kind: 'roommate' }, NOW);
    expect(moved).toMatchObject({ category: 'housing', kind: 'roommate', title: '宜家书桌', body: sale.body, theme: 'plum', details: { area: 'erin_mills' }, anonymous: false });
    expect(moved.details).not.toHaveProperty('price');
    // A pending post has no expiry until it is approved.
    // 待审核的帖子在通过之前没有过期时间。
    expect(moved.expiresAt).toBeNull();
    expect(moved.canLike).toBe(false);
  });

  it('keeps the colour of a post moved into a category where the poster picks one', () => {
    expect(movedPost(post({ theme: 'mist' }), { category: 'vent', kind: 'rant' }, NOW).theme).toBe('mist');
  });

  it('counts the expiry again for a published post, from when it reached the wall or was last bumped', () => {
    const moved = movedPost(post(), { category: 'lost', kind: 'found' }, NOW);
    expect(moved.expiresAt).toBe('2027-01-09T10:00:00.000Z');
    expect(moved.state).toBe('open');
    const bumped = movedPost(post({ bumpedAt: '2026-11-01T00:00:00.000Z', createdAt: '2026-10-01T00:00:00.000Z' }), { category: 'lost', kind: 'found' }, NOW);
    expect(bumped.expiresAt).toBe('2026-12-01T00:00:00.000Z');
    expect(bumped.state).toBe('expired');
    expect(movedPost(post({ category: 'market', kind: 'sell', expiresAt: '2027-01-01T00:00:00.000Z' }), { category: 'crush', kind: 'confess' }, NOW).expiresAt).toBeNull();
  });

  it('counts the expiry again for a hidden post too, which was on the wall before, as the server does', () => {
    // A 二手 post that reached the wall 40 days ago and was then hidden by reports: past its 30 days, so expired.
    // 40 天前上墙、之后因投诉被隐藏的二手帖：超过了 30 天，因此已过期。
    const old = { createdAt: '2026-11-08T10:00:00.000Z', status: 'hidden' as const, anonymous: false };
    const sale = post({ ...old, category: 'market', kind: 'sell', details: { price: 40, area: 'utm' }, expiresAt: '2026-12-08T10:00:00.000Z', state: 'expired' });
    const toVent = movedPost(sale, { category: 'vent', kind: 'rant' }, NOW);
    expect(toVent).toMatchObject({ expiresAt: null, state: 'open' });
    // The other way: a 求助 post from 40 days ago never expired, but in 二手 it would have.
    // 反过来：40 天前的求助帖从不过期，但放到二手里就已过期了。
    const question = post({ ...old, expiresAt: null, state: 'open' });
    const toMarket = movedPost(question, { category: 'market', kind: 'buy' }, NOW);
    expect(toMarket.expiresAt).toBe('2026-12-08T10:00:00.000Z');
    expect(toMarket.state).toBe('expired');
  });

  it('keeps the expiry of a post that never reached the wall', () => {
    for (const status of ['pending', 'rejected'] as const) {
      const moved = movedPost(post({ status, createdAt: '2026-11-08T10:00:00.000Z', expiresAt: null }), { category: 'market', kind: 'buy' }, NOW);
      expect(moved.expiresAt).toBeNull();
      expect(moved.state).toBe('open');
    }
  });

  it('clears the resolved mark where the new kind has no such wording, and keeps it where it does', () => {
    const solved = post({ resolvedAt: '2026-12-12T00:00:00.000Z', state: 'resolved' });
    expect(movedPost(solved, { category: 'vent', kind: 'vent' }, NOW)).toMatchObject({ resolvedAt: null, state: 'open' });
    expect(movedPost(solved, { category: 'lost', kind: 'lost' }, NOW)).toMatchObject({ resolvedAt: '2026-12-12T00:00:00.000Z', state: 'resolved' });
  });
});

describe('a move on the lists', () => {
  function item(extra: Partial<WallQueueItem> = {}): WallQueueItem {
    return { targetType: 'post', post: post(), comment: null, status: 'published', holds: [], autoHidden: false, hiddenReason: null, reports: null, muted: false, access: 'all', ...extra };
  }
  const reports = { count: 1, urgent: false, reasons: { spam: 1 }, notes: [], latestAt: '2026-12-12T00:00:00.000Z' };

  it('keeps the item in every list it was in, with no change to the waiting counts', () => {
    const reported = item({ reports });
    const moved = decideItem(reported, 'move', '分错类了', { category: 'lost', kind: 'lost' }, NOW);
    expect(moved.post).toMatchObject({ category: 'lost', kind: 'lost', details: {} });
    expect(moved).toMatchObject({ status: 'published', reports, holds: [] });
    expect(belongsIn('reports', moved)).toBe(true);
    expect(countChanges(reported, moved)).toEqual({ pendingWallPosts: 0, openWallReports: 0 });
    const held = item({ status: 'pending', holds: ['category'], post: post({ status: 'pending', holds: ['category'] }) });
    expect(belongsIn('pending', decideItem(held, 'move', null, { category: 'ask', kind: 'favour' }, NOW))).toBe(true);
    // Without a target nothing changes.
    // 没有目标时什么都不变。
    expect(decideItem(reported, 'move')).toBe(reported);
  });

  it('shows the new category on the post\'s comments in the same list', () => {
    const comment = item({
      targetType: 'comment',
      status: 'visible',
      reports,
      comment: {
        id: 'wc_1',
        postId: 'wp_1',
        voice: { kind: 'anonymous', alias: 1 },
        replyTo: null,
        replyToCommentId: null,
        body: '我有',
        createdAt: '2026-12-11T00:00:00.000Z',
        isMine: false,
        canDelete: false,
        canReport: false,
        canModerate: true,
      },
    });
    const list: WallQueuePage = { items: [item({ reports }), comment], nextCursor: null, mediaToken: 'tok' };
    const moved = decideItem(list.items[0]!, 'move', null, { category: 'market', kind: 'buy' }, NOW);
    // An anonymous post cannot go to 二手, but the lists do not decide that: the sheet and the server do.
    // 匿名帖不能移到「二手」，但这不由列表决定，而由弹出层和服务器决定。
    const after = syncPost(replaceItem(list, 'reports', itemKey(moved), moved), moved.post);
    expect(after.items.map((each) => [itemKey(each), each.post.category, each.post.kind])).toEqual([
      ['post:wp_1', 'market', 'buy'],
      ['comment:wc_1', 'market', 'buy'],
    ]);
    expect(syncPost(after, moved.post)).toBe(after);
  });
});
