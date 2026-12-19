import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { WallCategory, WallDetails, WallKind, WallPostStatus } from '@utmmsc/shared';
import { createSqliteD1, sqlite, type SqliteD1 } from './testing/sqlite-d1';
import { bumpWallPost, countOpenWallListings, deleteWallPost, insertWallPost, listRecentWallPostTexts, setWallPostResolved } from './wall-posts';

/**
 * The checks wall-posts.ts repeats inside its own statements, on real SQLite: the listing cap in the insert, the
 * reopen and the 擦亮, which keeps two requests at once from passing it together; the images a delete hands back for
 * removal from R2; and which posts the duplicate check compares with. Route tests cover the order of the checks.
 * wall-posts.ts 在自身语句中重复的检查，在真实 SQLite 上测试：写入、重新开放和擦亮中的进行中帖子上限（防止同时发出的两个请求一起越过上限）；
 * 删除时交回、需要从 R2 删除的图片；以及重复检查拿哪些帖子来比较。检查的先后顺序由接口测试覆盖。
 */

const NOW = '2026-10-24T12:00:00.000Z';
const HOUR = 60 * 60 * 1000;
const at = (hours: number) => new Date(Date.parse(NOW) + hours * HOUR).toISOString();
const key = (n: number) => `wall/${n.toString(16).padStart(32, '0')}.jpg`;

describe.skipIf(!sqlite)('wall posts on the real schema', () => {
  let d1: SqliteD1;
  let db: D1Database;
  let seq = 0;

  /** Stores a post as POST /wall/posts does once its checks pass, with `listingCap` repeated in the insert. */
  /** 按 POST /wall/posts 在检查通过后的写法保存一条帖子，并在写入中重复 `listingCap`。 */
  async function insert(
    memberId: string,
    fields: { category?: WallCategory; kind?: WallKind; status?: WallPostStatus; listingCap?: number | null; media?: { key: string; previewKey: string }[]; details?: WallDetails } = {},
  ) {
    seq += 1;
    const status = fields.status ?? 'published';
    return insertWallPost(db, memberId, {
      input: {
        clientId: `cid_posts_${seq.toString().padStart(6, '0')}`,
        category: fields.category ?? 'buddy',
        kind: fields.kind ?? 'meal',
        anonymous: false,
        title: null,
        body: `约饭 ${seq}`,
        to: null,
        details: fields.details ?? {},
        theme: 'clay',
        media: fields.media ?? [],
      },
      status,
      holds: status === 'pending' ? ['review'] : [],
      holdReason: status === 'pending' ? 'review' : null,
      expiresAt: null,
      now: NOW,
      // Nothing counts against the daily cap here: only the listing cap is in play.
      // 这里没有任何帖子计入每日上限：只检验进行中帖子上限。
      since: NOW,
      listingCap: fields.listingCap ?? null,
    });
  }

  async function created(memberId: string, fields: Parameters<typeof insert>[1] = {}): Promise<string> {
    const result = await insert(memberId, fields);
    if (result.status !== 'created') throw new Error(`insert ${result.status}`);
    return result.post.id;
  }

  beforeEach(() => {
    d1 = createSqliteD1();
    db = d1.db;
    for (const id of ['m1', 'm2']) {
      d1.rows(
        `INSERT INTO members (id, email, display_name, password_hash, role, enrollment_status, graduation_year, created_at, updated_at)
         VALUES (?, ?, 'A', 'x', 'student', 'student', 2026, ?, ?)`,
        id,
        `${id}@mail.utoronto.ca`,
        at(-48),
        at(-48),
      );
    }
  });

  afterEach(() => d1?.close());

  it('repeats the listing cap in the insert, so the post after the last slot is refused even when the route let it through', async () => {
    await created('m1', { listingCap: 3 });
    await created('m1', { listingCap: 3, status: 'pending' });
    // Closed, rejected and deleted posts, another category and another member do not count: each third post is
    // let in, then closed, so the next third one is let in too.
    // 已结束、未通过和已删除的帖子、其他分类和其他成员的帖子都不计入：每次第三条帖子都能进来，关闭后下一条第三条也能进来。
    const closers: [string, ...string[]][] = [
      ['UPDATE wall_posts SET resolved_at = ? WHERE id = ?', NOW],
      ['UPDATE wall_posts SET expires_at = ? WHERE id = ?', at(-1)],
      ["UPDATE wall_posts SET status = 'rejected' WHERE id = ?"],
      ['UPDATE wall_posts SET deleted_at = ? WHERE id = ?', NOW],
    ];
    for (const [sql, ...params] of closers) d1.rows(sql, ...params, await created('m1', { listingCap: 3 }));
    await created('m1', { category: 'market', kind: 'sell', listingCap: 10, details: { price: 1, area: 'utm' } });
    await created('m2', { listingCap: 3 });
    await created('m2', { listingCap: 3 });
    expect(await countOpenWallListings(db, 'm1', 'buddy', NOW)).toBe(2);
    // Two posts sent at once both saw 2 of 3; the insert lets only the first one in.
    // 同时发出的两条帖子都看到 3 条中的 2 条；写入只让第一条进来。
    expect((await insert('m1', { listingCap: 3 })).status).toBe('created');
    expect((await insert('m1', { listingCap: 3 })).status).toBe('refused');
    expect(await countOpenWallListings(db, 'm1', 'buddy', NOW)).toBe(3);
    expect(d1.rows("SELECT COUNT(*) AS n FROM wall_posts WHERE author_id = 'm1' AND category = 'buddy'")).toEqual([{ n: 7 }]);
    // Without a cap the same insert goes through.
    // 没有上限时同样的写入可以通过。
    expect((await insert('m1', { listingCap: null })).status).toBe('created');
  });

  it('counts the other open posts when asked to leave one out', async () => {
    const first = await created('m1');
    await created('m1');
    expect(await countOpenWallListings(db, 'm1', 'buddy', NOW)).toBe(2);
    expect(await countOpenWallListings(db, 'm1', 'buddy', NOW, first)).toBe(1);
  });

  it('refuses a reopen that would pass the cap in the update itself, and never a resolve or a reopen that changes nothing', async () => {
    const a = await created('m1');
    const b = await created('m1');
    const c = await created('m1');
    expect(await setWallPostResolved(db, 'm1', a, true, NOW, 2)).toBe(true);
    // b and c are open: reopening a would make three where the cap is two.
    // b 和 c 都在进行中：重新开放 a 会变成三条，而上限是两条。
    expect(await setWallPostResolved(db, 'm1', a, false, NOW, 2)).toBe(false);
    expect(d1.rows('SELECT resolved_at FROM wall_posts WHERE id = ?', a)).toEqual([{ resolved_at: NOW }]);
    expect(await setWallPostResolved(db, 'm1', b, false, NOW, 2)).toBe(true);
    expect(await setWallPostResolved(db, 'm1', a, true, NOW, 2)).toBe(true);
    expect(await setWallPostResolved(db, 'm1', a, false, NOW, null)).toBe(true);
    expect(await setWallPostResolved(db, 'm1', a, true, NOW, 2)).toBe(true);
    // A resolved post that has also expired stays closed when reopened, so the cap does not apply.
    // 已解决且已过期的帖子重新开放后仍是结束状态，因此不适用上限。
    d1.rows('UPDATE wall_posts SET expires_at = ? WHERE id = ?', at(-1), a);
    expect(await setWallPostResolved(db, 'm1', a, false, NOW, 2)).toBe(true);
    d1.rows('UPDATE wall_posts SET deleted_at = ? WHERE id = ?', NOW, c);
    expect(await setWallPostResolved(db, 'm1', c, true, NOW, 2)).toBe(false);
  });

  it('refuses to 擦亮 an expired post back over the cap in the update itself, and lets an open one through', async () => {
    const options = { category: 'housing' as const, kind: 'seek' as const, details: { area: 'utm' as const, start: '2026-11-01' } };
    const a = await created('m1', options);
    const b = await created('m1', options);
    const c = await created('m1', options);
    d1.rows('UPDATE wall_posts SET feed_at = ? WHERE author_id = ?', at(-24 * 8), 'm1');
    d1.rows('UPDATE wall_posts SET expires_at = ? WHERE id = ?', at(-1), a);
    const bump = (id: string, cap: number | null) => bumpWallPost(db, 'm1', id, NOW, at(45 * 24), at(-24 * 7), cap);
    expect(await bump(a, 2)).toBe(false);
    expect(await bump(b, 2)).toBe(true);
    expect(await bump(a, 3)).toBe(true);
    expect(d1.rows('SELECT expires_at FROM wall_posts WHERE id = ?', a)).toEqual([{ expires_at: at(45 * 24) }]);
    d1.rows('UPDATE wall_posts SET feed_at = ?, expires_at = ? WHERE id = ?', at(-24 * 8), at(-1), c);
    expect(await bump(c, null)).toBe(true);
  });

  it('hands back the images of a deleted post whatever its status', async () => {
    const statuses: WallPostStatus[] = ['published', 'pending', 'hidden', 'rejected'];
    const ids: string[] = [];
    for (const [i, status] of statuses.entries()) {
      for (const n of [4 * i + 1, 4 * i + 2, 4 * i + 3, 4 * i + 4]) {
        d1.rows('INSERT INTO wall_uploads (object_key, member_id, width, height, bytes, created_at) VALUES (?, ?, 100, 100, 10, ?)', key(n), 'm1', at(-1));
      }
      const media = [
        { key: key(4 * i + 1), previewKey: key(4 * i + 2) },
        { key: key(4 * i + 3), previewKey: key(4 * i + 4) },
      ];
      const id = await created('m1', { category: 'market', kind: 'sell', details: { price: 1, area: 'utm' }, media });
      d1.rows('UPDATE wall_posts SET status = ? WHERE id = ?', status, id);
      ids.push(id);
    }
    const [published, pending, hidden, rejected] = ids as [string, string, string, string];
    expect(await deleteWallPost(db, 'm2', published, NOW)).toEqual({ deleted: false, objectKeys: [] });
    expect(await deleteWallPost(db, 'm1', published, NOW)).toEqual({ deleted: true, objectKeys: [key(1), key(2), key(3), key(4)] });
    expect(await deleteWallPost(db, 'm1', published, at(1))).toEqual({ deleted: false, objectKeys: [] });
    expect(await deleteWallPost(db, 'm1', pending, NOW)).toEqual({ deleted: true, objectKeys: [key(5), key(6), key(7), key(8)] });
    expect(await deleteWallPost(db, 'm1', hidden, NOW)).toEqual({ deleted: true, objectKeys: [key(9), key(10), key(11), key(12)] });
    expect(await deleteWallPost(db, 'm1', rejected, NOW)).toEqual({ deleted: true, objectKeys: [key(13), key(14), key(15), key(16)] });
    expect(d1.rows("SELECT COUNT(*) AS n FROM wall_posts WHERE deleted_at IS NOT NULL AND pinned_at IS NULL AND author_id = 'm1'")).toEqual([{ n: 4 }]);
    expect(d1.rows('SELECT COUNT(*) AS n FROM wall_media')).toEqual([{ n: 8 }]);
  });

  it('compares a new post only with the member\'s recent posts that are still open and not rejected', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 6; i += 1) ids.push(await created('m1'));
    const [open, pending, rejected, resolved, expired, deleted] = ids;
    d1.rows("UPDATE wall_posts SET status = 'pending' WHERE id = ?", pending);
    d1.rows("UPDATE wall_posts SET status = 'rejected' WHERE id = ?", rejected);
    d1.rows('UPDATE wall_posts SET resolved_at = ? WHERE id = ?', NOW, resolved);
    d1.rows('UPDATE wall_posts SET expires_at = ? WHERE id = ?', at(-1), expired);
    d1.rows('UPDATE wall_posts SET deleted_at = ? WHERE id = ?', NOW, deleted);
    await created('m2');
    const old = await created('m1');
    d1.rows('UPDATE wall_posts SET created_at = ? WHERE id = ?', at(-24 * 8), old);
    const bodies = (await listRecentWallPostTexts(db, 'm1', at(-24 * 7), NOW)).map((post) => post.body).sort();
    const bodyOf = (id: string | undefined) => d1.rows<{ body: string }>('SELECT body FROM wall_posts WHERE id = ?', id)[0]?.body;
    expect(bodies).toEqual([bodyOf(open), bodyOf(pending)].sort());
  });
});
