import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../../env';
import { createSqliteD1, sqlite, type SqliteD1 } from './testing/sqlite-d1';
import {
  canSeeWallMedia,
  countWallUploadsSince,
  insertWallUpload,
  ownsUnusedWallUploads,
  runWallMaintenance,
  sweepWallUploadBacklog,
  sweepWallUploads,
  WALL_DAILY_UPLOADS,
  WALL_SWEEP_BATCH,
  WALL_SWEEP_PASSES,
} from './wall-media';
import { insertWallPost } from './wall-posts';

/** A bucket that records each delete call, or fails every one; `during` runs inside the call, before it settles. */
/** 记录每次删除调用的存储桶，或者让每次删除都失败；`during` 在调用之中、结束之前执行。 */
function fakeBucket(options: { fail?: boolean; during?: () => Promise<void> } = {}) {
  const deletes: string[][] = [];
  const bucket = {
    delete: async (keys: string | string[]) => {
      await options.during?.();
      if (options.fail) throw new Error('R2 unavailable');
      deletes.push(Array.isArray(keys) ? [...keys] : [keys]);
    },
  };
  return { bucket: bucket as unknown as R2Bucket, deletes };
}

const NOW = new Date('2026-10-24T12:00:00.000Z');
const HOUR = 60 * 60 * 1000;
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();
const key = (n: number) => `wall/${n.toString(16).padStart(32, '0')}.jpg`;
const sorted = (calls: string[][]) => calls.map((keys) => [...keys].sort());

describe.skipIf(!sqlite)('wall uploads on the real schema', () => {
  let d1: SqliteD1;
  let db: D1Database;
  let clientSeq = 0;

  function upload(n: number, createdAt: string, memberId = 'm1') {
    d1.rows('INSERT INTO wall_uploads (object_key, member_id, width, height, bytes, created_at) VALUES (?, ?, 1200, 900, 5000, ?)', key(n), memberId, createdAt);
  }

  function uploadRows(): { object_key: string; member_id: string; width: number; height: number; bytes: number; created_at: string }[] {
    return d1.rows('SELECT object_key, member_id, width, height, bytes, created_at FROM wall_uploads ORDER BY object_key');
  }

  const uploadKeys = () => uploadRows().map((row) => row.object_key);

  /** Publishes a 二手 post by `memberId` with the given images, as POST /wall/posts does once its checks pass. */
  /** 按 POST /wall/posts 在检查通过后的写法，由 `memberId` 发布一条带给定图片的二手帖。 */
  async function publish(memberId: string, media: { key: string; previewKey: string }[], status: 'published' | 'pending' = 'published') {
    clientSeq += 1;
    const now = new Date().toISOString();
    return insertWallPost(db, memberId, {
      input: {
        clientId: `cid_media_${clientSeq.toString().padStart(6, '0')}`,
        category: 'market',
        kind: 'sell',
        anonymous: false,
        title: `台灯 ${clientSeq}`,
        body: '',
        to: null,
        details: { price: 10 },
        theme: 'sand',
        media,
      },
      status,
      holds: status === 'pending' ? ['image'] : [],
      holdReason: status === 'pending' ? 'review' : null,
      expiresAt: null,
      now,
      since: new Date(Date.parse(now) - 24 * HOUR).toISOString(),
      listingCap: null,
    });
  }

  beforeEach(() => {
    d1 = createSqliteD1();
    db = d1.db;
    for (const id of ['m1', 'm2', 'mod']) {
      d1.rows(
        `INSERT INTO members (id, email, display_name, password_hash, role, enrollment_status, graduation_year, created_at, updated_at)
         VALUES (?, ?, 'A', 'x', 'student', 'student', 2026, ?, ?)`,
        id,
        `${id}@mail.utoronto.ca`,
        ago(HOUR),
        ago(HOUR),
      );
    }
  });

  afterEach(() => d1?.close());

  it('stores each image with the sizes recorded at upload, in order, and keeps the upload rows', async () => {
    upload(1, ago(HOUR));
    upload(2, ago(HOUR));
    upload(3, ago(HOUR));
    upload(4, ago(HOUR));
    d1.rows("UPDATE wall_uploads SET width = 640, height = 480 WHERE object_key = ?", key(3));
    const result = await publish('m1', [
      { key: key(1), previewKey: key(2) },
      { key: key(3), previewKey: key(4) },
    ]);
    expect(result.status).toBe('created');
    if (result.status !== 'created') return;
    expect(result.post.media).toEqual([
      { key: key(1), previewKey: key(2), width: 1200, height: 900 },
      { key: key(3), previewKey: key(4), width: 640, height: 480 },
    ]);
    expect(d1.rows('SELECT media_count FROM wall_posts WHERE id = ?', result.post.id)).toEqual([{ media_count: 2 }]);
    expect(uploadKeys()).toEqual([key(1), key(2), key(3), key(4)]);
    expect(await ownsUnusedWallUploads(db, 'm1', [key(1)])).toBe(false);
  });

  it('stores nothing when an image is another member\'s upload, unknown, or already on a post', async () => {
    upload(1, ago(HOUR));
    upload(2, ago(HOUR));
    upload(3, ago(HOUR), 'm2');
    upload(4, ago(HOUR), 'm2');
    expect(await ownsUnusedWallUploads(db, 'm1', [key(1), key(2)])).toBe(true);
    expect(await ownsUnusedWallUploads(db, 'm1', [key(1), key(3)])).toBe(false);
    expect(await ownsUnusedWallUploads(db, 'm1', [key(1), key(9)])).toBe(false);
    expect(await ownsUnusedWallUploads(db, 'm1', [])).toBe(true);
    expect((await publish('m1', [{ key: key(3), previewKey: key(4) }])).status).toBe('media');
    expect((await publish('m1', [{ key: key(1), previewKey: key(9) }])).status).toBe('media');
    expect((await publish('m1', [{ key: key(1), previewKey: key(2) }])).status).toBe('created');
    expect((await publish('m1', [{ key: key(1), previewKey: key(2) }])).status).toBe('media');
    // Nothing of a refused post is left behind: no row, no hold, no image, no alias.
    // 被拒绝的帖子不会留下任何东西：没有帖子行、审核原因、图片或称呼。
    expect(d1.rows('SELECT COUNT(*) AS n FROM wall_posts')).toEqual([{ n: 1 }]);
    expect(d1.rows('SELECT COUNT(*) AS n FROM wall_media')).toEqual([{ n: 1 }]);
    expect(d1.rows('SELECT COUNT(*) AS n FROM wall_aliases')).toEqual([{ n: 1 }]);
  });

  it('opens images of published posts with a member grant, every post with a moderator grant, and one image with an own grant', async () => {
    for (let n = 1; n <= 10; n += 1) upload(n, ago(HOUR), n === 7 || n === 8 ? 'm2' : 'm1');
    const published = await publish('m1', [{ key: key(1), previewKey: key(2) }]);
    const pending = await publish('m1', [
      { key: key(3), previewKey: key(4) },
      { key: key(5), previewKey: key(6) },
    ], 'pending');
    const signedGone = await publish('m2', [{ key: key(7), previewKey: key(8) }]);
    if (published.status !== 'created' || pending.status !== 'created' || signedGone.status !== 'created') throw new Error('publish failed');
    const member = { scope: 'published' } as const;
    const moderator = { scope: 'any' } as const;
    for (const n of [1, 2]) {
      expect(await canSeeWallMedia(db, key(n), member)).toBe(true);
      expect(await canSeeWallMedia(db, key(n), moderator)).toBe(true);
    }
    // A pending post: no member grant opens it, the author's included; a moderator grant does.
    // 待审核的帖子：成员授权（包括作者本人的）打不开；管理员授权可以。
    for (const n of [3, 4, 5, 6]) {
      expect(await canSeeWallMedia(db, key(n), member)).toBe(false);
      expect(await canSeeWallMedia(db, key(n), moderator)).toBe(true);
    }
    // An own grant opens exactly its image and that image's preview.
    // 本人授权只能打开它那一张图片及其预览图。
    const own = { scope: 'own', key: key(3) } as const;
    expect(await canSeeWallMedia(db, key(3), own)).toBe(true);
    expect(await canSeeWallMedia(db, key(4), own)).toBe(true);
    for (const n of [1, 2, 5, 6, 7, 9]) expect(await canSeeWallMedia(db, key(n), own), `key ${n}`).toBe(false);
    // A preview key named as the grant opens nothing: the grant names the full image.
    // 以预览图的键作为授权什么也打不开：授权指明的是原图。
    expect(await canSeeWallMedia(db, key(4), { scope: 'own', key: key(4) })).toBe(false);
    // An upload no post uses opens for nobody.
    // 尚未被帖子使用的上传对谁都打不开。
    for (const grant of [member, moderator, { scope: 'own', key: key(9) } as const]) expect(await canSeeWallMedia(db, key(9), grant)).toBe(false);
    // A signed post whose author is disabled is hidden from member and moderator grants alike.
    // 作者账号已停用的实名帖，对成员授权和管理员授权都隐藏。
    expect(await canSeeWallMedia(db, key(7), member)).toBe(true);
    d1.rows("UPDATE members SET status = 'disabled' WHERE id = 'm2'");
    expect(await canSeeWallMedia(db, key(7), member)).toBe(false);
    expect(await canSeeWallMedia(db, key(7), moderator)).toBe(false);
    // Deleted: no grant of any kind.
    // 已删除：任何授权都不行。
    d1.rows('UPDATE wall_posts SET deleted_at = ? WHERE id IN (?, ?)', NOW.toISOString(), published.post.id, pending.post.id);
    for (const grant of [member, moderator, own]) {
      for (const n of [1, 2, 3, 4]) expect(await canSeeWallMedia(db, key(n), grant)).toBe(false);
    }
  });

  it('caps uploads at WALL_DAILY_UPLOADS in 24 hours, used ones included, in the insert itself', async () => {
    const since = ago(24 * HOUR);
    for (let n = 1; n < WALL_DAILY_UPLOADS; n += 1) upload(n, ago(HOUR));
    upload(900, ago(25 * HOUR));
    upload(901, ago(HOUR), 'm2');
    expect(await countWallUploadsSince(db, 'm1', since)).toBe(WALL_DAILY_UPLOADS - 1);
    // Two used uploads still count.
    // 已被使用的两次上传仍然计入。
    expect((await publish('m1', [{ key: key(1), previewKey: key(2) }])).status).toBe('created');
    const next = (n: number, memberId = 'm1') => insertWallUpload(db, { key: key(n), memberId, width: 10, height: 10, bytes: 10, now: NOW.toISOString(), since });
    expect(await next(1000)).toBe(true);
    expect(await countWallUploadsSince(db, 'm1', since)).toBe(WALL_DAILY_UPLOADS);
    expect(await next(1001)).toBe(false);
    expect(uploadKeys()).not.toContain(key(1001));
    expect(await next(1002, 'm2')).toBe(true);
  });

  it('deletes abandoned objects in one call and drops their rows, keeping every key a post uses', async () => {
    upload(1, ago(30 * HOUR));
    upload(2, ago(30 * HOUR));
    upload(3, ago(30 * HOUR));
    upload(4, ago(48 * HOUR), 'm2');
    expect((await publish('m1', [{ key: key(1), previewKey: key(2) }])).status).toBe('created');
    const { bucket, deletes } = fakeBucket();
    expect(await sweepWallUploads(db, bucket, NOW)).toEqual({ checked: 4, deleted: 2, kept: 2 });
    expect(sorted(deletes)).toEqual([[key(3), key(4)]]);
    expect(uploadKeys()).toEqual([]);
    expect(d1.rows('SELECT object_key, preview_key FROM wall_media')).toEqual([{ object_key: key(1), preview_key: key(2) }]);
  });

  it('leaves uploads younger than a day alone', async () => {
    upload(1, ago(23 * HOUR));
    upload(2, ago(24 * HOUR));
    const { bucket, deletes } = fakeBucket();
    expect(await sweepWallUploads(db, bucket, NOW)).toEqual({ checked: 0, deleted: 0, kept: 0 });
    expect(deletes).toEqual([]);
    expect(uploadKeys()).toEqual([key(1), key(2)]);
  });

  it('takes at most one batch per pass, oldest first', async () => {
    for (let i = 0; i < WALL_SWEEP_BATCH + 5; i += 1) upload(i + 1, ago((200 - i) * HOUR));
    const { bucket, deletes } = fakeBucket();
    expect(await sweepWallUploads(db, bucket, NOW)).toEqual({ checked: WALL_SWEEP_BATCH, deleted: WALL_SWEEP_BATCH, kept: 0 });
    expect(deletes).toHaveLength(1);
    expect(uploadKeys()).toHaveLength(5);
  });

  it('runs passes until a backlog is cleared, at most WALL_SWEEP_PASSES per run', async () => {
    for (let i = 0; i < 2 * WALL_SWEEP_BATCH + 5; i += 1) upload(i + 1, ago((300 - i) * HOUR));
    const { bucket, deletes } = fakeBucket();
    expect(await sweepWallUploadBacklog(db, bucket, NOW)).toEqual({ checked: 2 * WALL_SWEEP_BATCH + 5, deleted: 2 * WALL_SWEEP_BATCH + 5, kept: 0, passes: 3 });
    expect(deletes).toHaveLength(3);
    expect(uploadKeys()).toEqual([]);
    // A full backlog stops at the pass limit and the rest waits for the next run.
    // 积压很多时在轮数上限处停止，剩下的等下一次执行。
    for (let i = 0; i < 3 * WALL_SWEEP_BATCH; i += 1) upload(i + 1, ago((400 - i) * HOUR));
    expect(await sweepWallUploadBacklog(db, bucket, NOW, 2)).toMatchObject({ deleted: 2 * WALL_SWEEP_BATCH, passes: 2 });
    expect(uploadKeys()).toHaveLength(WALL_SWEEP_BATCH);
    expect(WALL_SWEEP_PASSES).toBe(10);
  });

  it('claims each row before its object goes, so a publish meanwhile stores nothing', async () => {
    upload(1, ago(30 * HOUR));
    upload(2, ago(30 * HOUR));
    let status: string | null = null;
    const { bucket, deletes } = fakeBucket({
      during: async () => {
        status = (await publish('m1', [{ key: key(1), previewKey: key(2) }])).status;
      },
    });
    expect(await sweepWallUploads(db, bucket, NOW)).toEqual({ checked: 2, deleted: 2, kept: 0 });
    expect(status).toBe('media');
    expect(sorted(deletes)).toEqual([[key(1), key(2)]]);
    expect(d1.rows('SELECT COUNT(*) AS n FROM wall_posts')).toEqual([{ n: 0 }]);
  });

  it('puts the claimed rows back as they were when the bucket refuses, without a member deleted meanwhile', async () => {
    upload(1, ago(30 * HOUR));
    upload(2, ago(40 * HOUR), 'm2');
    upload(3, ago(50 * HOUR), 'mod');
    const before = uploadRows();
    const { bucket } = fakeBucket({
      fail: true,
      during: async () => {
        d1.rows("DELETE FROM members WHERE id = 'mod'");
      },
    });
    await expect(sweepWallUploads(db, bucket, NOW)).rejects.toThrow('R2 unavailable');
    expect(uploadRows()).toEqual(before.filter((row) => row.member_id !== 'mod'));
    const retry = fakeBucket();
    expect(await sweepWallUploads(db, retry.bucket, NOW)).toEqual({ checked: 2, deleted: 2, kept: 0 });
  });

  it('uses the created index and both wall_media key indexes', async () => {
    d1.statements.length = 0;
    await sweepWallUploads(db, fakeBucket().bucket, NOW);
    expect(d1.statements).toHaveLength(2);
    for (const statement of d1.statements) {
      const plan = d1.explain(statement).join('\n');
      expect(plan).toMatch(/wall_uploads_created/);
      expect(plan).not.toMatch(/SCAN (wall_uploads|wall_media|m)\b/);
    }
  });
});

describe('runWallMaintenance', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function failingDb(message: string): D1Database {
    const fail = async () => {
      throw new Error(message);
    };
    const statement = { bind: () => statement, all: fail, run: fail, first: fail };
    return { prepare: () => statement, batch: fail } as unknown as D1Database;
  }

  it('sweeps several passes in one run', async () => {
    let batches = 0;
    const full = Array.from({ length: WALL_SWEEP_BATCH }, (_, i) => ({ object_key: key(i), member_id: 'm1', width: 1, height: 1, bytes: 1, created_at: '' }));
    const statement = { bind: () => statement };
    const db = {
      prepare: () => statement,
      batch: async () => {
        batches += 1;
        return [{ results: [] }, { results: batches < 3 ? full : [] }];
      },
    } as unknown as D1Database;
    const { bucket, deletes } = fakeBucket();
    await runWallMaintenance({ DB: db, FILES: bucket } as unknown as Env, NOW);
    expect(batches).toBe(3);
    expect(deletes).toHaveLength(2);
    expect(console.log).toHaveBeenCalledWith(`wall: deleted ${2 * WALL_SWEEP_BATCH} unused uploads`);
  });

  it('does nothing without a bucket', async () => {
    await runWallMaintenance({ DB: failingDb('should not be asked') } as unknown as Env, NOW);
    expect(console.error).not.toHaveBeenCalled();
  });

  it('stays quiet before migration 0021', async () => {
    const env = { DB: failingDb('D1_ERROR: no such table: wall_uploads: SQLITE_ERROR'), FILES: fakeBucket().bucket } as unknown as Env;
    await expect(runWallMaintenance(env, NOW)).resolves.toBeUndefined();
    expect(console.error).not.toHaveBeenCalled();
  });

  it('logs any other failure instead of throwing', async () => {
    const env = { DB: failingDb('D1_ERROR: database is locked'), FILES: fakeBucket().bucket } as unknown as Env;
    await expect(runWallMaintenance(env, NOW)).resolves.toBeUndefined();
    expect(console.error).toHaveBeenCalledWith('wall: upload sweep failed', 'D1_ERROR: database is locked');
  });
});
