import type { Env } from '../../env';
import { isMissingSchemaError } from './channels';
import { WALL_POST_AUTHOR_SHOWN, WALL_POST_PUBLIC } from './wall-sql';

/**
 * Images of 表白墙 in D1: the upload record written by POST /wall/media under the daily upload cap, the ownership
 * check a new post makes, the access check GET /wall/media/:name makes, and the cron's sweep of uploads no post used.
 * Keys carry no member id; who uploaded a key is only in wall_uploads, which no response reads out.
 * 表白墙图片在 D1 中的部分：POST /wall/media 在每日上传上限内写入的上传记录、新帖子的归属检查、GET /wall/media/:name 的访问检查，
 * 以及定时任务对没有帖子使用的上传的清理。键中不含成员 id；谁上传了某个键只记录在 wall_uploads 中，任何响应都不会读出它。
 */

/** An upload no post has used after this long is abandoned: the composer publishes within minutes. */
/** 上传超过这么久仍没有帖子使用，就视为已放弃：发帖页通常几分钟内就会发布。 */
export const WALL_UPLOAD_TTL_MS = 24 * 60 * 60 * 1000;
/**
 * Uploads one member may make in the last 24 hours, used or not. Nine photos and their previews are 18 uploads, so
 * this is several full posts a day with room for retries. The sweep never drops a row younger than a day, so the
 * count cannot be lowered by deleting posts.
 * 一位成员在过去 24 小时内最多可以上传的次数，无论是否被使用。九张照片及其预览图是 18 次上传，因此足够一天发好几条满图的帖子，
 * 还留有重试的余地。清理任务从不删除不满一天的记录，因此删帖也无法降低这个计数。
 */
export const WALL_DAILY_UPLOADS = 120;
/** Rows of each kind (used, unused) one pass looks at, so the objects it deletes fit in one bucket.delete call. */
/** 每轮查看的每类记录数（被使用的、未被使用的），这样要删除的对象一次 bucket.delete 调用就能删完。 */
export const WALL_SWEEP_BATCH = 100;
/**
 * Passes one cron run makes at most, so it keeps up with WALL_DAILY_UPLOADS from many members while one run stays
 * within its query budget: 10 passes of WALL_SWEEP_BATCH every five minutes is far more than members can upload.
 * 每次定时任务最多执行的轮数，既能跟上许多成员按 WALL_DAILY_UPLOADS 上传的量，又让一次执行不超出查询额度：
 * 每五分钟 10 轮、每轮 WALL_SWEEP_BATCH 条，远多于成员能上传的数量。
 */
export const WALL_SWEEP_PASSES = 10;
/**
 * Rows put back per statement when the bucket refuses. D1 binds at most 100 parameters per statement, and each row
 * binds six.
 * 存储桶拒绝删除时每条语句放回的记录数。D1 每条语句最多绑定 100 个参数，每条记录绑定六个。
 */
const RESTORE_CHUNK = 16;

export interface NewWallUpload {
  key: string;
  memberId: string;
  width: number;
  height: number;
  bytes: number;
  now: string;
}

/** Uploads the member made after `since` (the start of the last 24 hours), used or not. Uses wall_uploads_member. */
/** 成员在 `since`（过去 24 小时的起点）之后的上传次数，无论是否被使用。使用 wall_uploads_member 索引。 */
export async function countWallUploadsSince(db: D1Database, memberId: string, since: string): Promise<number> {
  const row = await db.prepare('SELECT COUNT(*) AS n FROM wall_uploads WHERE member_id = ?1 AND created_at > ?2').bind(memberId, since).first<{ n: number }>();
  return Number(row?.n ?? 0);
}

/**
 * Records an upload, only while the member has made fewer than WALL_DAILY_UPLOADS since `since`, counted in the same
 * statement so parallel uploads cannot pass the cap together. Returns false when the cap refused it.
 * 记录一次上传，仅在成员自 `since` 以来的上传次数少于 WALL_DAILY_UPLOADS 时写入；计数在同一条语句中完成，因此并行上传也无法一起越过上限。
 * 被上限拒绝时返回 false。
 */
export async function insertWallUpload(db: D1Database, upload: NewWallUpload & { since: string }): Promise<boolean> {
  const result = await db
    .prepare(
      `INSERT INTO wall_uploads (object_key, member_id, width, height, bytes, created_at)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6
       WHERE (SELECT COUNT(*) FROM wall_uploads WHERE member_id = ?2 AND created_at > ?7) < ?8`,
    )
    .bind(upload.key, upload.memberId, upload.width, upload.height, upload.bytes, upload.now, upload.since, WALL_DAILY_UPLOADS)
    .run();
  return Number(result.meta.changes ?? 0) > 0;
}

/** The key is some wall_media row's image or preview. Uses the two UNIQUE indexes of wall_media. */
/** 这个键是某条 wall_media 记录的图片或预览图。使用 wall_media 的两个唯一索引。 */
function inUseSql(key: string): string {
  return `(EXISTS (SELECT 1 FROM wall_media m WHERE m.object_key = ${key}) OR EXISTS (SELECT 1 FROM wall_media m WHERE m.preview_key = ${key}))`;
}

/**
 * Whether every key is an upload of the member that no post uses yet. The publish batch checks the upload rows again
 * as it writes, so a key swept or taken in between is still refused there.
 * 是否每个键都是该成员尚未被任何帖子使用的上传。发布批次在写入时会再次核对上传记录，因此在此期间被清理或被占用的键仍会在那里被拒绝。
 */
export async function ownsUnusedWallUploads(db: D1Database, memberId: string, keys: readonly string[]): Promise<boolean> {
  const unique = [...new Set(keys)];
  if (unique.length === 0) return true;
  const placeholders = unique.map((_, index) => `?${index + 2}`).join(', ');
  const row = await db
    .prepare(`SELECT COUNT(*) AS n FROM wall_uploads u WHERE u.member_id = ?1 AND u.object_key IN (${placeholders}) AND NOT ${inUseSql('u.object_key')}`)
    .bind(memberId, ...unique)
    .first<{ n: number }>();
  return Number(row?.n ?? 0) === unique.length;
}

/**
 * What a media token lets its holder open, once the route has checked the member behind it:
 * - published: images of posts every member may see (WALL_POST_PUBLIC), the same for every member, so the answer
 *   never depends on who wrote a post;
 * - any: images of every post that is not deleted, for a holder of wall.moderate; a signed post whose author is no
 *   longer active stays hidden, as it is everywhere;
 * - own: the one image whose full-size key is `key` and its preview, while its post is not deleted.
 * 媒体令牌在接口核对其背后的成员之后，可以打开的范围：
 * - published：所有成员都能看到的帖子（WALL_POST_PUBLIC）的图片，对每位成员都一样，因此结果从不取决于帖子是谁写的；
 * - any：持有 wall.moderate 的人可以看所有未删除帖子的图片；作者账号已停用的实名帖与其他地方一样仍然隐藏；
 * - own：原图 key 为 `key` 的那一张图片及其预览图，帖子未删除时有效。
 */
export type WallMediaGrant = { scope: 'published' } | { scope: 'any' } | { scope: 'own'; key: string };

function grantSql(grant: WallMediaGrant): string {
  switch (grant.scope) {
    case 'published':
      return WALL_POST_PUBLIC;
    case 'any':
      return `(p.deleted_at IS NULL AND ${WALL_POST_AUTHOR_SHOWN})`;
    case 'own':
      return '(p.deleted_at IS NULL AND m.object_key = ?2)';
  }
}

/**
 * Whether the grant opens the image stored under `key` (?1): it is the image or the preview of a wall_media row whose
 * post the grant covers. An upload no post uses yet is never served, not even to its uploader, whose composer shows
 * the local file. Uses the two UNIQUE indexes of wall_media.
 * 授权能否打开保存在 `key`（?1）下的图片：它是某条 wall_media 记录的图片或预览图，且该记录所属的帖子在授权范围内。尚未被帖子使用的
 * 上传从不提供，上传者本人也不行，其发帖页显示的是本地文件。使用 wall_media 的两个唯一索引。
 */
export async function canSeeWallMedia(db: D1Database, key: string, grant: WallMediaGrant): Promise<boolean> {
  const allowed = grantSql(grant);
  const row = await db
    .prepare(
      `SELECT EXISTS (
         SELECT 1 FROM wall_media m JOIN wall_posts p ON p.id = m.post_id WHERE m.object_key = ?1 AND ${allowed}
       ) OR EXISTS (
         SELECT 1 FROM wall_media m JOIN wall_posts p ON p.id = m.post_id WHERE m.preview_key = ?1 AND ${allowed}
       ) AS ok`,
    )
    .bind(...(grant.scope === 'own' ? [key, grant.key] : [key]))
    .first<{ ok: number }>();
  return Number(row?.ok ?? 0) === 1;
}

export interface WallUploadSweep {
  /** Abandoned upload rows looked at in this run. */
  /** 本次执行查看的已放弃上传记录数。 */
  checked: number;
  /** Objects deleted from R2 because no post uses them. */
  /** 因没有帖子使用而从 R2 删除的对象数。 */
  deleted: number;
  /** Keys a post does use, whose rows were dropped and whose objects stay. */
  /** 有帖子在使用的键：删除其记录，保留其对象。 */
  kept: number;
}

interface ClaimedUpload {
  object_key: string;
  member_id: string;
  width: number;
  height: number;
  bytes: number;
  created_at: string;
}

function chunks<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let start = 0; start < items.length; start += size) out.push(items.slice(start, start + size));
  return out;
}

/** The oldest WALL_SWEEP_BATCH rows older than ?1 (bound with ?2 = WALL_SWEEP_BATCH). Uses wall_uploads_created. */
/** 早于 ?1 的最早 WALL_SWEEP_BATCH 条记录（?2 绑定为 WALL_SWEEP_BATCH）。使用 wall_uploads_created 索引。 */
const STALE = 'object_key IN (SELECT object_key FROM wall_uploads WHERE created_at < ?1 ORDER BY created_at LIMIT ?2)';

/** Puts claimed rows back as they were, so the next run tries their objects again. Skips members deleted meanwhile. */
/** 把认领的记录原样放回，下次执行时再次尝试删除其对象。跳过期间已删除的成员。 */
async function restoreUploads(db: D1Database, rows: readonly ClaimedUpload[]): Promise<void> {
  await db.batch(
    chunks(rows, RESTORE_CHUNK).map((chunk) =>
      db
        .prepare(
          `INSERT OR IGNORE INTO wall_uploads (object_key, member_id, width, height, bytes, created_at)
           SELECT column1, column2, column3, column4, column5, column6 FROM (VALUES ${chunk.map(() => '(?, ?, ?, ?, ?, ?)').join(', ')})
           WHERE column2 IN (SELECT id FROM members)`,
        )
        .bind(...chunk.flatMap((row) => [row.object_key, row.member_id, row.width, row.height, row.bytes, row.created_at])),
    ),
  );
}

/**
 * One pass over wall uploads older than WALL_UPLOAD_TTL_MS, oldest first, at most WALL_SWEEP_BATCH used and
 * WALL_SWEEP_BATCH unused rows, as sweepMomentUploads does for moments. Rows whose key a post uses as an image or a
 * preview are dropped and their objects stay (the post's wall_media row is what serves and owns them from then on).
 * Every other row is claimed by deleting it before its object goes, in the same statement that checks no post uses
 * it; a publish then finds the row gone and stores nothing (insertWallPost), so no post can point at a deleted
 * object. The claimed objects go in one bucket.delete call, and when it fails the rows are put back.
 * 对超过 WALL_UPLOAD_TTL_MS 的表白墙上传记录做一次清理，最早的优先，被使用的和未被使用的各最多 WALL_SWEEP_BATCH 条，
 * 与 sweepMomentUploads 对好友动态的做法相同。键被某条帖子用作图片或预览图的记录直接删除，保留其对象（此后由帖子的 wall_media
 * 记录提供和拥有它们）。其余记录在删除对象之前先被认领：在核对没有帖子使用它的同一条语句中删除记录；之后的发布会发现记录已不存在而
 * 什么也不保存（insertWallPost），因此不会有帖子指向已删除的对象。认领的对象放在一次 bucket.delete 调用中删除；调用失败时放回这些记录。
 */
export async function sweepWallUploads(db: D1Database, bucket: R2Bucket, now: Date = new Date()): Promise<WallUploadSweep> {
  const cutoff = new Date(now.getTime() - WALL_UPLOAD_TTL_MS).toISOString();
  // Used rows go first, so they never fill the window the claim looks at.
  // 先删除被使用的记录，它们就不会占满认领时查看的范围。
  const [used, claimed] = await db.batch([
    db.prepare(`DELETE FROM wall_uploads WHERE ${STALE} AND ${inUseSql('wall_uploads.object_key')} RETURNING object_key`).bind(cutoff, WALL_SWEEP_BATCH),
    db
      .prepare(`DELETE FROM wall_uploads WHERE ${STALE} AND NOT ${inUseSql('wall_uploads.object_key')} RETURNING object_key, member_id, width, height, bytes, created_at`)
      .bind(cutoff, WALL_SWEEP_BATCH),
  ]);
  const kept = (used?.results ?? []).length;
  const orphans = (claimed?.results ?? []) as ClaimedUpload[];
  if (orphans.length > 0) {
    try {
      await bucket.delete(orphans.map((row) => row.object_key));
    } catch (err) {
      await restoreUploads(db, orphans);
      throw err;
    }
  }
  return { checked: kept + orphans.length, deleted: orphans.length, kept };
}

/**
 * Runs sweepWallUploads up to `passes` times, stopping after the first pass that handled less than a full batch, used
 * and unused rows together, so a backlog clears within a few runs. Returns the totals and how many passes ran. A failing pass throws,
 * after putting its own rows back; the passes before it stay done.
 * 最多执行 `passes` 轮 sweepWallUploads，某一轮处理的记录（已使用和未使用的合计）不满一批时就停止，因此积压能在几次执行内清完。返回合计数和执行的轮数。
 * 某一轮失败时先放回它自己的记录再抛出；之前各轮的结果保留。
 */
export async function sweepWallUploadBacklog(
  db: D1Database,
  bucket: R2Bucket,
  now: Date = new Date(),
  passes: number = WALL_SWEEP_PASSES,
): Promise<WallUploadSweep & { passes: number }> {
  const total = { checked: 0, deleted: 0, kept: 0, passes: 0 };
  while (total.passes < passes) {
    const sweep = await sweepWallUploads(db, bucket, now);
    total.passes += 1;
    total.checked += sweep.checked;
    total.deleted += sweep.deleted;
    total.kept += sweep.kept;
    // A pass that handled less than one batch in all, used and unused rows together, has caught up.
    // 某一轮处理的记录（已使用和未使用的合计）不满一批，说明已经清完。
    if (sweep.kept + sweep.deleted < WALL_SWEEP_BATCH) break;
  }
  return total;
}

/**
 * The cron's wall housekeeping, run beside the moments sweep: up to WALL_SWEEP_PASSES passes over old uploads.
 * Without a bucket nothing was ever uploaded, and before migration 0021 there is no table yet; both do nothing.
 * Never throws.
 * 定时任务中表白墙的整理工作，与好友动态的清理一同执行：对过期的上传记录最多清理 WALL_SWEEP_PASSES 轮。没有存储桶时从未上传过文件，
 * 迁移 0021 之前还没有这张表；两种情况都什么也不做。从不抛出异常。
 */
export async function runWallMaintenance(env: Env, now: Date = new Date()): Promise<void> {
  if (!env.FILES) return;
  try {
    const sweep = await sweepWallUploadBacklog(env.DB, env.FILES, now);
    if (sweep.deleted > 0) console.log(`wall: deleted ${sweep.deleted} unused uploads`);
  } catch (err) {
    if (!isMissingSchemaError(err)) console.error('wall: upload sweep failed', err instanceof Error ? err.message : String(err));
  }
}
