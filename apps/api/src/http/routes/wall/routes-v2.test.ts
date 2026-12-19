import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  roleTitle,
  WALL_ACTIVE_LISTINGS,
  WALL_COMMENTS_PER_HOUR,
  WALL_URGENT_HIDES_PER_DAY,
  wallFieldsFor,
  wallMediaName,
  wallResolvedLabel,
  wallToday,
  type CreateWallCommentResponse,
  type CreateWallPostResponse,
  type Role,
  type WallActionsResponse,
  type WallCategory,
  type WallDetails,
  type WallFeedResponse,
  type WallKind,
  type WallMineResponse,
  type WallMutesResponse,
  type WallNoticesResponse,
  type WallPost,
  type WallPostResponse,
  type WallPostUpdatedResponse,
  type WallQueueResponse,
  type WallQueueTab,
  type WallRevealResponse,
  type WallSearchResponse,
  type WallTargetType,
  type WallUploadResponse,
} from '@utmmsc/shared';
import { signPayload } from '../../../domain/crypto/hmac';
import { encodeWallCursor, encodeWallReportsCursor } from '../../../domain/wall/cursor';
import type { AppEnv } from '../../context';
import type { Env } from '../../../env';
import { loadAdminCounts } from '../../../infrastructure/d1/admin-summary';
import { findMemberById, type MemberRow } from '../../../infrastructure/d1/members';
import { listWallQueue, type WallQueueCursor } from '../../../infrastructure/d1/wall-moderation';
import { createSqliteD1, sqlite, type SqliteD1 } from '../../../infrastructure/d1/testing/sqlite-d1';
import { createApp } from '../../app';
import { errorResponse } from '../../errors';
import { torontoTime } from './common';
import { wallRoutes } from './index';
import { serveWallMedia } from './media';

/**
 * 表白墙 v2 on real SQLite: categories and identity, the listing cap, duplicates, holds, images end to end (upload,
 * ownership, the media route), feed filters, search, resolve, 擦亮, 心动 on listings, the comment rate, 楼主 on
 * signed posts, and moderation v2 (reports and their brigade guards, the urgent-first reports tab, signed posts under
 * the tier rule, moving a post, reveal and mutes on signed posts, excerpts from titles). The session and the push
 * module are stood in as in routes.test.ts.
 * 在真实 SQLite 上测试表白墙 v2：分类与身份、信息类帖子上限、重复内容、审核原因、图片全流程（上传、归属、媒体接口）、信息流过滤、搜索、
 * 标记解决、擦亮、信息类帖子的心动、评论频率、实名帖下的楼主，以及管理 v2（投诉及其防刷保护、紧急内容优先的投诉标签、档位规则下的实名帖、
 * 移动帖子、实名帖的查看作者和禁言、取自标题的摘要）。会话和推送模块与 routes.test.ts 一样使用替身。
 */

const session = vi.hoisted(() => ({ members: new Map<string, unknown>() }));

vi.mock('../../middleware/session', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../middleware/session')>();
  const { unauthorized } = await import('../../errors');
  return {
    ...actual,
    requireSession: async (c: { req: { header(name: string): string | undefined }; set(key: string, value: unknown): void }, next: () => Promise<void>) => {
      const member = session.members.get(c.req.header('x-member') ?? '');
      if (!member) throw unauthorized();
      c.set('member', member);
      c.set('sessionId', 'session-1');
      await next();
    },
  };
});
vi.mock('../../../infrastructure/push/wall', () => ({ notifyWallEvent: vi.fn(async () => ({ devices: 0, sent: 0, failed: 0, recipients: 0 })) }));

const DAY = 86_400_000;
const SECRET = 'test-secret';

interface StoredObject {
  bytes: Uint8Array;
  type: string;
}

/** An R2 stand-in that keeps what was put, answers get as mediaObjectResponse reads it, and forgets what is deleted. */
/** R2 的替身：保存写入的内容，按 mediaObjectResponse 的读取方式响应 get，并忘掉被删除的内容。 */
function fakeBucket() {
  const objects = new Map<string, StoredObject>();
  const bucket = {
    put: async (key: string, value: ArrayBuffer | ArrayBufferView, options?: R2PutOptions) => {
      const bytes = value instanceof ArrayBuffer ? new Uint8Array(value) : new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
      objects.set(key, { bytes: new Uint8Array(bytes), type: (options?.httpMetadata as R2HTTPMetadata | undefined)?.contentType ?? '' });
    },
    get: async (key: string) => {
      const stored = objects.get(key);
      if (!stored) return null;
      const meta = { key, size: stored.bytes.byteLength, etag: 'e1', httpEtag: '"e1"', uploaded: new Date(0), httpMetadata: { contentType: stored.type } };
      return { ...meta, range: { offset: 0, length: stored.bytes.byteLength }, body: new Response(stored.bytes).body };
    },
    head: async () => null,
    delete: async (keys: string | string[]) => {
      for (const key of Array.isArray(keys) ? keys : [keys]) objects.delete(key);
    },
  };
  return { bucket: bucket as unknown as R2Bucket, objects };
}

const bytesOf = (text: string) => [...text].map((ch) => ch.charCodeAt(0));
function segment(marker: number, payload: number[]): number[] {
  const length = payload.length + 2;
  return [0xff, marker, length >> 8, length & 0xff, ...payload];
}

const GPS = 'GPSLatitude 43.5486N';
/** A small baseline JPEG of `width` x `height` carrying an EXIF segment with GPS in it. */
/** 一张 `width` x `height` 的小型基线 JPEG，带有含 GPS 的 EXIF 标记段。 */
function jpeg(width = 64, height = 48): Uint8Array {
  return Uint8Array.from([
    0xff,
    0xd8,
    ...segment(0xe0, [...bytesOf('JFIF'), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]),
    ...segment(0xe1, [...bytesOf('Exif'), 0, 0, ...bytesOf(GPS)]),
    ...segment(0xdb, [0, ...new Array<number>(64).fill(1)]),
    ...segment(0xc0, [8, height >> 8, height & 0xff, width >> 8, width & 0xff, 1, 1, 0x11, 0]),
    ...segment(0xc4, [0, 1, ...new Array<number>(15).fill(0), 5]),
    ...segment(0xda, [1, 1, 0, 0, 0x3f, 0]),
    0x12,
    0xff,
    0x00,
    0x34,
    0xff,
    0xd9,
  ]);
}

let d1: SqliteD1;
let files: ReturnType<typeof fakeBucket>;
let seq = 0;

async function signIn(role: Role = 'student', over: { name?: string; createdAt?: string; status?: string } = {}): Promise<MemberRow> {
  seq += 1;
  const id = `mem_v2_${seq}`;
  const created = over.createdAt ?? '2026-01-01T00:00:00.000Z';
  d1.rows(
    `INSERT INTO members (id, email, display_name, password_hash, status, role, enrollment_status, graduation_year, created_at, updated_at)
     VALUES (?, ?, ?, 'x', ?, ?, 'student', 2026, ?, ?)`,
    id,
    `v2_${seq}@mail.utoronto.ca`,
    over.name ?? `成员${seq}`,
    over.status ?? 'active',
    role,
    created,
    created,
  );
  const row = await findMemberById(d1.db, id);
  if (!row) throw new Error('member insert failed');
  session.members.set(row.id, row);
  return row;
}

interface Sent<T> {
  status: number;
  json: T;
  text: string;
  headers: Headers;
}

function env(): Env {
  return { DB: d1.db, FILES: files.bucket, SESSION_SECRET: SECRET, APP_BASE_URL: 'https://example.test/' } as unknown as Env;
}

/** The app as app.ts mounts the wall: the media route before the session-protected routes. */
/** 与 app.ts 挂载表白墙的方式相同：媒体接口在需要登录的接口之前。 */
const app = new Hono<AppEnv>();
app.onError(errorResponse);
app.get('/wall/media/:name', serveWallMedia);
app.route('/wall', wallRoutes);

async function request<T>(member: MemberRow | null, method: string, path: string, init: { body?: BodyInit; type?: string } = {}): Promise<Sent<T>> {
  const pending: Promise<unknown>[] = [];
  const ctx = { waitUntil: (promise: Promise<unknown>) => pending.push(promise), passThroughOnException: () => undefined } as unknown as ExecutionContext;
  const headers: Record<string, string> = {};
  if (member) headers['x-member'] = member.id;
  if (init.type) headers['content-type'] = init.type;
  const response = await app.request(`/wall${path}`, { method, headers, body: init.body }, env(), ctx);
  await Promise.all(pending);
  const text = await response.text();
  let json: unknown = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = {};
  }
  return { status: response.status, json: json as T, text, headers: response.headers };
}

const send = <T = Record<string, unknown>>(member: MemberRow | null, method: string, path: string, body?: unknown) =>
  request<T>(member, method, path, body === undefined ? {} : { body: JSON.stringify(body), type: 'application/json' });

const codeOf = (result: Sent<unknown>) => ((result.json as { error?: { code?: string } }).error ?? {}).code;
const messageOf = (result: Sent<unknown>) => ((result.json as { error?: { message?: string } }).error ?? {}).message;
let clientSeq = 0;
const cid = () => `cid_v2_${(clientSeq += 1).toString().padStart(6, '0')}`;
const count = (sql: string, ...params: unknown[]) => Number(d1.rows<{ n: number }>(sql, ...params)[0]?.n ?? 0);
const today = () => wallToday(new Date());

const CRUSH = { category: 'crush', kind: 'confess', anonymous: true, theme: 'plum' };
const MARKET = { category: 'market', kind: 'sell', anonymous: false, title: '宜家台灯', body: '九成新', details: { price: 15, area: 'utm' } };
const BUDDY = { category: 'buddy', kind: 'meal', anonymous: false };

async function create(member: MemberRow, fields: Record<string, unknown>) {
  return send<CreateWallPostResponse>(member, 'POST', '/posts', { clientId: cid(), ...fields });
}

async function created(member: MemberRow, fields: Record<string, unknown>): Promise<WallPost> {
  const result = await create(member, fields);
  if (result.status !== 201) throw new Error(`create failed: ${result.text}`);
  return result.json.post;
}

async function upload(member: MemberRow, bytes: Uint8Array = jpeg(), type = 'image/jpeg') {
  return request<WallUploadResponse>(member, 'POST', '/media', { body: bytes, type });
}

/** One image of a post: a photo and its preview, both uploaded by `member`. */
/** 帖子的一张图片：照片及其预览图，都由 `member` 上传。 */
async function image(member: MemberRow): Promise<{ key: string; previewKey: string }> {
  const full = await upload(member, jpeg(1600, 1200));
  const preview = await upload(member, jpeg(720, 540));
  if (full.status !== 201 || preview.status !== 201) throw new Error(`upload failed: ${full.text} ${preview.text}`);
  return { key: full.json.key, previewKey: preview.json.key };
}

async function viewerOf(member: MemberRow) {
  return (await send<WallFeedResponse>(member, 'GET', '/posts')).json.viewer;
}

beforeEach(() => {
  if (sqlite) d1 = createSqliteD1();
  files = fakeBucket();
});

afterEach(() => {
  if (sqlite) d1.close();
});

describe('mounting', () => {
  it('serves wall images before the session-protected wall routes', () => {
    const paths = createApp().routes.map((route) => `${route.method} ${route.path}`);
    const media = paths.indexOf('GET /wall/media/:name');
    expect(media).toBeGreaterThanOrEqual(0);
    expect(media).toBeLessThan(paths.findIndex((path) => path.startsWith('ALL /wall')));
  });
});

describe.skipIf(!sqlite)('categories and identity', () => {
  it('publishes a signed listing that names its author to everyone', async () => {
    const author = await signIn('student', { name: '张三' });
    const reader = await signIn();
    const post = await created(author, { ...MARKET, details: { price: 15, area: 'utm', course: 'MAT135' }, theme: 'plum', to: '某人' });
    expect(post).toMatchObject({
      category: 'market',
      kind: 'sell',
      anonymous: false,
      title: '宜家台灯',
      body: '九成新',
      to: null,
      details: { price: 15, area: 'utm' },
      theme: 'sand',
      state: 'open',
      status: 'published',
      canLike: false,
      canResolve: true,
      canBump: false,
    });
    expect(Date.parse(post.expiresAt ?? '') - Date.parse(post.createdAt)).toBe(30 * DAY);
    expect(post.bumpAvailableAt).toBe(new Date(Date.parse(post.createdAt) + 7 * DAY).toISOString());
    const seen = (await send<WallPostResponse>(reader, 'GET', `/posts/${post.id}`)).json.post;
    expect(seen.author).toEqual({ id: author.id, displayName: '张三', avatarKey: null, role: 'student', title: roleTitle('student') });
    expect(seen).not.toHaveProperty('bumpAvailableAt');
    expect(d1.rows('SELECT feed_at, published_at, hold_reason FROM wall_posts WHERE id = ?', post.id)).toEqual([{ feed_at: post.createdAt, published_at: post.createdAt, hold_reason: null }]);
  });

  it('follows each identity rule: signed_only refuses anonymous, the others take both', async () => {
    const author = await signIn();
    for (const fields of [MARKET, { ...BUDDY, body: '约饭' }, { category: 'events', kind: 'notice', anonymous: false, title: '通知', body: '开会' }]) {
      const refused = await create(author, { ...fields, anonymous: true });
      expect([refused.status, codeOf(refused)], fields.category).toEqual([400, 'wall_signed_only']);
    }
    const signedCrush = await created(author, { ...CRUSH, anonymous: false, body: '实名表白' });
    expect(signedCrush.author?.id).toBe(author.id);
    const anonymousLost = await created(author, { category: 'lost', kind: 'lost', anonymous: true, title: '丢了钥匙', body: '', details: { place: 'DV', date: today() } });
    expect(anonymousLost).toMatchObject({ anonymous: true, author: null, theme: 'sage' });
    const missing = await create(author, { ...CRUSH, anonymous: undefined, body: '你好' });
    expect([missing.status, codeOf(missing)]).toEqual([400, 'wall_invalid_body']);
  });

  it('refuses a bad category, kind, title or details with the table codes, naming the field', async () => {
    const author = await signIn();
    const cases: [Record<string, unknown>, number, string][] = [
      [{ ...CRUSH, category: 'gossip', body: '你好' }, 400, 'wall_category_invalid'],
      [{ ...CRUSH, kind: 'sell', body: '你好' }, 400, 'wall_kind_invalid'],
      [{ ...MARKET, title: '' }, 400, 'wall_title_required'],
      [{ ...MARKET, title: '灯'.repeat(31) }, 400, 'wall_title_too_long'],
      [{ ...MARKET, media: [{ key: 'wall/x.jpg', previewKey: 'wall/y.jpg' }] }, 400, 'wall_media_invalid'],
      [{ ...CRUSH, body: '你好', media: [{ key: `wall/${'a'.repeat(32)}.jpg`, previewKey: `wall/${'b'.repeat(32)}.jpg` }] }, 400, 'wall_media_too_many'],
    ];
    for (const [body, status, code] of cases) {
      const result = await create(author, body);
      expect([result.status, codeOf(result)], code).toEqual([status, code]);
    }
    const details = await create(author, { ...MARKET, details: { area: 'utm', price: -1 } });
    expect(details.status).toBe(400);
    expect(details.json).toEqual({ error: { code: 'wall_details_invalid', message: '价格填写不正确', field: 'price' } });
    const missing = await create(author, { ...MARKET, details: { price: 3 } });
    expect(missing.json).toEqual({ error: { code: 'wall_details_invalid', message: '请填写区域', field: 'area' } });
  });

  it('names a refused field as the composer labels its row', async () => {
    const author = await signIn();
    const housing = { category: 'housing', anonymous: false, title: '找房', body: '' };
    const budget = await create(author, { ...housing, kind: 'seek', details: { area: 'utm', start: today(), rent: 0 } });
    expect(budget.json).toEqual({ error: { code: 'wall_details_invalid', message: '每月预算填写不正确', field: 'rent' } });
    const rent = await create(author, { ...housing, kind: 'sublet', details: { area: 'utm', start: today(), end: '2099-01-01' } });
    expect(rent.json).toEqual({ error: { code: 'wall_details_invalid', message: '请填写月租', field: 'rent' } });
    const backwards = await create(author, { ...housing, kind: 'sublet', details: { area: 'utm', rent: 800, start: today(), end: today() } });
    expect(backwards.json).toEqual({ error: { code: 'wall_details_invalid', message: '结束日期要晚于起租日期', field: 'end' } });
    const found = await create(author, { category: 'lost', kind: 'found', anonymous: false, title: '捡到伞', body: '', details: { place: 'DV' } });
    expect(found.json).toEqual({ error: { code: 'wall_details_invalid', message: '请填写捡到日期', field: 'date' } });
  });

  it('hides a signed post from everyone while its author is disabled, and never an anonymous one', async () => {
    const author = await signIn();
    const reader = await signIn();
    const moderator = await signIn('head_publicity');
    const signed = await created(author, MARKET);
    const anonymous = await created(author, { ...CRUSH, body: '匿名的' });
    d1.rows("UPDATE members SET status = 'disabled' WHERE id = ?", author.id);
    for (const viewer of [reader, moderator]) {
      expect((await send(viewer, 'GET', `/posts/${signed.id}`)).status).toBe(404);
      expect((await send(viewer, 'GET', `/posts/${anonymous.id}`)).status).toBe(200);
      const feed = (await send<WallFeedResponse>(viewer, 'GET', '/posts')).json.posts.map((post) => post.id);
      expect(feed).toEqual([anonymous.id]);
      expect((await send<WallSearchResponse>(viewer, 'GET', '/search?q=台灯')).json.posts).toEqual([]);
    }
    d1.rows("UPDATE members SET status = 'active' WHERE id = ?", author.id);
    expect((await send(reader, 'GET', `/posts/${signed.id}`)).status).toBe(200);
  });
});

describe.skipIf(!sqlite)('listing cap and duplicates', () => {
  it('caps open listings per category, for that member and category only', async () => {
    const author = await signIn();
    const cap = WALL_ACTIVE_LISTINGS.buddy ?? 0;
    for (let i = 0; i < cap; i += 1) await created(author, { ...BUDDY, body: `约饭 ${i}` });
    const capped = await create(author, { ...BUDDY, body: '再约一次' });
    expect([capped.status, codeOf(capped)]).toEqual([429, 'wall_listing_limit']);
    expect(messageOf(capped)).toContain('搭子');
    expect((await create(author, { ...CRUSH, body: '表白不受限制' })).status).toBe(201);
    expect((await create(await signIn(), { ...BUDDY, body: '再约一次' })).status).toBe(201);
  });

  it('frees a slot when a listing is resolved, expires or is deleted', async () => {
    const author = await signIn();
    const posts: WallPost[] = [];
    for (let i = 0; i < 3; i += 1) posts.push(await created(author, { ...BUDDY, body: `约饭 ${i}` }));
    const [first, second, third] = posts;
    // Move everything out of the daily cap's 24 hours, so only the listing cap is in play below.
    // 把所有帖子移出每日上限统计的 24 小时，下面只检验信息类帖子上限。
    const age = () => d1.rows('UPDATE wall_posts SET created_at = ? WHERE author_id = ?', new Date(Date.now() - 2 * DAY).toISOString(), author.id);
    age();
    expect((await send(author, 'POST', `/posts/${first?.id}/resolve`, { resolved: true })).status).toBe(200);
    expect((await create(author, { ...BUDDY, body: '第四次' })).status).toBe(201);
    expect(codeOf(await create(author, { ...BUDDY, body: '第五次' }))).toBe('wall_listing_limit');
    d1.rows('UPDATE wall_posts SET expires_at = ? WHERE id = ?', new Date(Date.now() - 1000).toISOString(), second?.id);
    expect((await create(author, { ...BUDDY, body: '第五次' })).status).toBe(201);
    expect((await send(author, 'DELETE', `/posts/${third?.id}`)).status).toBe(200);
    age();
    expect((await create(author, { ...BUDDY, body: '第六次' })).status).toBe(201);
  });

  it('counts a pending listing against the cap', async () => {
    const author = await signIn();
    d1.rows("INSERT INTO wall_settings (key, value, updated_at) VALUES ('review_mode', 'all', '2026-01-01T00:00:00.000Z')");
    for (let i = 0; i < 3; i += 1) expect((await created(author, { ...BUDDY, body: `待审 ${i}` })).status).toBe('pending');
    expect(codeOf(await create(author, { ...BUDDY, body: '第四条' }))).toBe('wall_listing_limit');
  });

  it('refuses the same text from the same member within seven days, whatever the spacing or case', async () => {
    const author = await signIn();
    const first = await created(author, { ...MARKET, title: 'IKEA 台灯', body: 'Almost new\n九成新' });
    const again = await create(author, { ...MARKET, title: 'ikea台灯', body: 'almost  new 九成新' });
    expect([again.status, codeOf(again)]).toEqual([409, 'wall_duplicate']);
    // Another member, other text, or an old or deleted post do not count.
    // 其他成员、不同的文字、较早的或已删除的帖子都不算。
    expect((await create(await signIn(), { ...MARKET, title: 'IKEA 台灯', body: 'Almost new\n九成新' })).status).toBe(201);
    expect((await create(author, { ...MARKET, title: 'IKEA 台灯', body: '八成新' })).status).toBe(201);
    d1.rows('UPDATE wall_posts SET created_at = ? WHERE id = ?', new Date(Date.now() - 8 * DAY).toISOString(), first.id);
    expect((await create(author, { ...MARKET, title: 'IKEA 台灯', body: 'Almost new\n九成新' })).status).toBe(201);
    const crush = await created(author, { ...CRUSH, body: '删掉再发' });
    expect((await send(author, 'DELETE', `/posts/${crush.id}`)).status).toBe(200);
    expect((await create(author, { ...CRUSH, body: '删掉再发' })).status).toBe(201);
  });

  it('replays a retry before the cap and the duplicate check', async () => {
    const author = await signIn();
    const clientId = cid();
    const first = await send<CreateWallPostResponse>(author, 'POST', '/posts', { ...MARKET, clientId });
    expect(first.status).toBe(201);
    const again = await send<CreateWallPostResponse>(author, 'POST', '/posts', { ...MARKET, clientId });
    expect(again.status).toBe(200);
    expect(again.json.post.id).toBe(first.json.post.id);
  });

  it('replays a retry after midnight in Toronto, before the date checks that would now refuse it', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      // 23:30 on Dec 17 in Toronto: Dec 16 is yesterday, the earliest date a meetup may give.
      // 多伦多时间 12 月 17 日 23:30：12 月 16 日是昨天，是搭子帖能填的最早日期。
      vi.setSystemTime(new Date('2026-12-18T04:30:00.000Z'));
      const author = await signIn();
      const clientId = cid();
      const fields = { ...BUDDY, body: '昨晚约的饭', details: { date: '2026-12-16' } };
      const first = await send<CreateWallPostResponse>(author, 'POST', '/posts', { ...fields, clientId });
      expect(first.status).toBe(201);
      // 00:30 on Dec 18: Dec 16 is now two days back. The lost response's retry still gets the stored post.
      // 12 月 18 日 00:30：12 月 16 日已是两天前。丢失响应后的重试仍然得到已保存的帖子。
      vi.setSystemTime(new Date('2026-12-18T05:30:00.000Z'));
      const retry = await send<CreateWallPostResponse>(author, 'POST', '/posts', { ...fields, clientId });
      expect([retry.status, retry.json.post.id]).toEqual([200, first.json.post.id]);
      const fresh = await create(author, fields);
      expect(fresh.json).toEqual({ error: { code: 'wall_details_invalid', message: '日期填写不正确', field: 'date' } });
      // A clientId that cannot be read is still refused first.
      // 无法读取的 clientId 仍然最先被拒绝。
      const bad = await send(author, 'POST', '/posts', { ...fields, clientId: 'x' });
      expect([bad.status, codeOf(bad)]).toEqual([400, 'wall_invalid_body']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('leaves rejected, resolved and expired posts out of the duplicate check, and compares the fields too', async () => {
    const author = await signIn();
    // A rejected post may be sent again with the rent fixed, or as it was.
    // 被拒绝的帖子可以改了租金再发，也可以原样重发。
    const end = new Date(Date.now() + 120 * DAY).toISOString().slice(0, 10);
    const sublet = { category: 'housing', kind: 'sublet', anonymous: false, title: '转租单间', body: '近学校', details: { area: 'utm', rent: 900, start: today(), end } };
    const first = await created(author, sublet);
    expect(first.status).toBe('pending');
    expect(codeOf(await create(author, sublet))).toBe('wall_duplicate');
    d1.rows("UPDATE wall_posts SET status = 'rejected' WHERE id = ?", first.id);
    expect((await create(author, { ...sublet, details: { ...sublet.details, rent: 950 } })).status).toBe(201);
    expect((await create(author, sublet)).status).toBe(201);
    // The same words with another date or price are a new post; the same everything is not.
    // 文字相同但日期或价格不同是新帖子；全都相同则不是。
    const meal = { ...BUDDY, body: '周六打羽毛球，缺两个人', details: { date: today() } };
    const game = await created(author, meal);
    expect(codeOf(await create(author, meal))).toBe('wall_duplicate');
    const later = new Date(Date.now() + 7 * DAY).toISOString().slice(0, 10);
    expect((await create(author, { ...meal, details: { date: later } })).status).toBe(201);
    // Move everything out of the daily cap's 24 hours; the duplicate check still sees it.
    // 把所有帖子移出每日上限统计的 24 小时；重复检查仍然能看到它们。
    d1.rows('UPDATE wall_posts SET created_at = ? WHERE author_id = ?', new Date(Date.now() - 2 * DAY).toISOString(), author.id);
    // Once the first round expired, the same post may go up again.
    // 第一轮过期后，同样的帖子可以再发。
    d1.rows('UPDATE wall_posts SET expires_at = ? WHERE id = ?', new Date(Date.now() - 1000).toISOString(), game.id);
    expect((await create(author, meal)).status).toBe(201);
    // Another member, since one member may send only 8 posts a minute.
    // 换一位成员，因为每位成员每分钟最多发 8 条帖子。
    const seller = await signIn();
    const lamp = await created(seller, MARKET);
    expect(codeOf(await create(seller, MARKET))).toBe('wall_duplicate');
    expect((await create(seller, { ...MARKET, details: { ...MARKET.details, price: 12 } })).status).toBe(201);
    // A resolved one may go up again as it was.
    // 已解决的帖子可以原样再发。
    expect((await send(seller, 'POST', `/posts/${lamp.id}/resolve`, { resolved: true })).status).toBe(200);
    expect((await create(seller, MARKET)).status).toBe(201);
  });

  it('refuses a reopen or a 擦亮 that would bring a listing back over the cap', async () => {
    const author = await signIn();
    const cap = WALL_ACTIVE_LISTINGS.buddy ?? 0;
    const meals: WallPost[] = [];
    for (let i = 0; i < cap; i += 1) meals.push(await created(author, { ...BUDDY, body: `约饭 ${i}` }));
    const [first, second] = meals;
    expect((await send(author, 'POST', `/posts/${first?.id}/resolve`, { resolved: true })).status).toBe(200);
    const extra = await created(author, { ...BUDDY, body: '补一个' });
    const reopen = await send(author, 'POST', `/posts/${first?.id}/resolve`, { resolved: false });
    expect([reopen.status, codeOf(reopen)]).toEqual([429, 'wall_listing_limit']);
    expect(messageOf(reopen)).toContain('搭子');
    // Reopening a post that is already open changes nothing, so it is never refused.
    // 重新开放本来就在进行中的帖子不会有任何变化，因此从不被拒绝。
    expect((await send(author, 'POST', `/posts/${second?.id}/resolve`, { resolved: false })).status).toBe(200);
    expect((await send(author, 'DELETE', `/posts/${extra.id}`)).status).toBe(200);
    expect((await send(author, 'POST', `/posts/${first?.id}/resolve`, { resolved: false })).status).toBe(200);

    // 租房: an expired listing comes back open when it is bumped, so the cap applies.
    // 租房：已过期的帖子擦亮后会重新进行中，因此适用上限。
    const renter = await signIn();
    const housingCap = WALL_ACTIVE_LISTINGS.housing ?? 0;
    const seek = (title: string) => ({ category: 'housing', kind: 'seek', anonymous: false, title, body: '', details: { area: 'utm', start: today() } });
    const old = new Date(Date.now() - 50 * DAY).toISOString();
    const homes: WallPost[] = [];
    for (let i = 0; i < housingCap; i += 1) homes.push(await created(renter, seek(`求租 ${i}`)));
    const [expired] = homes;
    d1.rows("UPDATE wall_posts SET status = 'published', published_at = ?, feed_at = ?, expires_at = ? WHERE id = ?", old, old, new Date(Date.now() - DAY).toISOString(), expired?.id);
    const newer = await created(renter, seek('再求租'));
    const bump = await send(renter, 'POST', `/posts/${expired?.id}/bump`);
    expect([bump.status, codeOf(bump)]).toEqual([429, 'wall_listing_limit']);
    expect(messageOf(bump)).toContain('租房');
    expect((await send(renter, 'DELETE', `/posts/${newer.id}`)).status).toBe(200);
    const bumped = await send<WallPostUpdatedResponse>(renter, 'POST', `/posts/${expired?.id}/bump`);
    expect([bumped.status, bumped.json.post.state]).toEqual([200, 'open']);
  });
});

describe.skipIf(!sqlite)('holds', () => {
  it('holds a post for every reason wallPostHolds finds, in order, and shows them to the author and moderators only', async () => {
    const author = await signIn();
    const reader = await signIn();
    const moderator = await signIn('head_publicity');
    const all = await created(author, { ...CRUSH, body: '加微信 abc_12345 看 https://example.com 代写' });
    expect(all).toMatchObject({ status: 'pending', holds: ['contact', 'link', 'keyword'] });
    expect(d1.rows('SELECT reason FROM wall_post_holds WHERE post_id = ? ORDER BY reason', all.id)).toEqual([{ reason: 'contact' }, { reason: 'keyword' }, { reason: 'link' }]);
    expect(d1.rows('SELECT hold_reason, feed_at, expires_at FROM wall_posts WHERE id = ?', all.id)).toEqual([{ hold_reason: 'contact', feed_at: null, expires_at: null }]);
    expect((await send<WallPostResponse>(moderator, 'GET', `/posts/${all.id}`)).json.post.holds).toEqual(['contact', 'link', 'keyword']);
    expect((await send(reader, 'GET', `/posts/${all.id}`)).status).toBe(404);
    expect(await created(author, { ...CRUSH, kind: 'seek', body: '找人' })).toMatchObject({ status: 'pending', holds: ['category'] });
    const link = await created(author, { ...CRUSH, body: '看 example.com/x' });
    expect(link.holds).toEqual(['link']);
    expect(d1.rows('SELECT hold_reason FROM wall_posts WHERE id = ?', link.id)).toEqual([{ hold_reason: 'review' }]);
  });

  it('lets a signed listing carry the poster\'s own number, but holds it on an anonymous post', async () => {
    const author = await signIn();
    expect(await created(author, { ...MARKET, body: '电话 13812345678' })).toMatchObject({ status: 'published' });
    expect(await created(author, { category: 'lost', kind: 'lost', anonymous: true, title: '钥匙', body: '电话 13812345678', details: { place: 'DV', date: today() } })).toMatchObject({
      status: 'pending',
      holds: ['contact'],
    });
  });

  it('reviews every event except those officers post, and adds review while 发布前审核 is on', async () => {
    const student = await signIn();
    const officer = await signIn('head_publicity');
    const event = { category: 'events', kind: 'notice', anonymous: false, title: '社团通知', body: '周五开会' };
    expect(await created(student, event)).toMatchObject({ status: 'pending', holds: ['category'] });
    expect(await created(officer, event)).toMatchObject({ status: 'published' });
    d1.rows("INSERT INTO wall_settings (key, value, updated_at) VALUES ('review_mode', 'all', '2026-01-01T00:00:00.000Z')");
    expect(await created(officer, { ...event, body: '周六开会' })).toMatchObject({ status: 'pending', holds: ['review'] });
  });

  it('sets the feed time and the expiry when a held post is approved', async () => {
    const author = await signIn();
    const moderator = await signIn('head_publicity');
    const held = await created(author, { ...BUDDY, body: '约饭 https://x.co' });
    expect(held.status).toBe('pending');
    expect((await send(moderator, 'POST', `/moderation/posts/${held.id}/approve`)).status).toBe(200);
    const [row] = d1.rows<{ published_at: string; feed_at: string; expires_at: string }>('SELECT published_at, feed_at, expires_at FROM wall_posts WHERE id = ?', held.id);
    expect(row?.feed_at).toBe(row?.published_at);
    expect(Date.parse(row?.expires_at ?? '') - Date.parse(row?.published_at ?? '')).toBe(14 * DAY);
    const queue = await send<WallQueueResponse>(moderator, 'GET', '/moderation/queue');
    expect(typeof queue.json.mediaToken).toBe('string');
  });
});

describe.skipIf(!sqlite)('images', () => {
  it('stores an uploaded JPEG without its metadata under a random key, and records the upload', async () => {
    const member = await signIn();
    const result = await upload(member, jpeg(1600, 1200));
    expect(result.status).toBe(201);
    expect(result.json).toEqual({ key: expect.stringMatching(/^wall\/[0-9a-f]{32}\.jpg$/), width: 1600, height: 1200 });
    expect(result.json.key).not.toContain(member.id);
    const stored = files.objects.get(result.json.key);
    expect(stored?.type).toBe('image/jpeg');
    expect(new TextDecoder('latin1').decode(stored?.bytes)).not.toContain(GPS);
    expect(stored?.bytes.length).toBeLessThan(jpeg(1600, 1200).length);
    expect(d1.rows('SELECT member_id, width, height, bytes FROM wall_uploads WHERE object_key = ?', result.json.key)).toEqual([
      { member_id: member.id, width: 1600, height: 1200, bytes: stored?.bytes.length },
    ]);
    expect((await upload(member)).json.key).not.toBe(result.json.key);
  });

  it('refuses another type, a large file, a broken or huge JPEG, and a muted member', async () => {
    const member = await signIn();
    const png = await upload(member, Uint8Array.from([0x89, 0x50, 0x4e, 0x47]), 'image/png');
    expect([png.status, codeOf(png)]).toEqual([415, 'wall_upload_type']);
    const big = new Uint8Array(3 * 1024 * 1024 + 1);
    big.set(jpeg(), 0);
    const large = await upload(member, big);
    expect([large.status, codeOf(large)]).toEqual([413, 'wall_upload_too_large']);
    const broken = await upload(member, jpeg().slice(0, 40));
    expect([broken.status, codeOf(broken)]).toEqual([400, 'wall_media_invalid']);
    const huge = await upload(member, jpeg(4097, 100));
    expect([huge.status, codeOf(huge)]).toEqual([400, 'wall_media_invalid']);
    expect((await upload(member, jpeg(4096, 4096))).status).toBe(201);
    d1.rows(
      "INSERT INTO wall_mutes (id, member_id, target_type, target_id, post_id, excerpt, until, reason, created_at) VALUES ('wmu_v2', ?, 'post', 'x', 'x', 'x', NULL, '骚扰', '2026-01-01T00:00:00.000Z')",
      member.id,
    );
    const muted = await upload(member);
    expect([muted.status, codeOf(muted)]).toEqual([403, 'wall_muted']);
    expect(count('SELECT count(*) AS n FROM wall_uploads WHERE member_id = ?', member.id)).toBe(1);
  });

  it('takes only the member\'s own unused uploads, with the sizes recorded at upload', async () => {
    const author = await signIn();
    const other = await signIn();
    const mine = await image(author);
    const theirs = await image(other);
    const stolen = await create(author, { ...MARKET, media: [theirs] });
    expect([stolen.status, codeOf(stolen)]).toEqual([400, 'wall_media_invalid']);
    const unknown = await create(author, { ...MARKET, media: [{ key: mine.key, previewKey: `wall/${'f'.repeat(32)}.jpg` }] });
    expect(codeOf(unknown)).toBe('wall_media_invalid');
    const post = await created(author, { ...MARKET, media: [mine] });
    expect(post.media).toEqual([{ ...mine, width: 1600, height: 1200, token: expect.any(String) }]);
    const reused = await create(author, { ...MARKET, title: '另一个', media: [mine] });
    expect(codeOf(reused)).toBe('wall_media_invalid');
    expect(count('SELECT count(*) AS n FROM wall_posts WHERE author_id = ?', author.id)).toBe(1);
  });

  it('reviews image posts until one is published, and every one in 树洞', async () => {
    const author = await signIn();
    const moderator = await signIn('head_publicity');
    expect((await viewerOf(author)).imagesReviewed).toBe(true);
    const first = await created(author, { ...MARKET, media: [await image(author)] });
    expect(first).toMatchObject({ status: 'pending', holds: ['image'] });
    expect((await send(moderator, 'POST', `/moderation/posts/${first.id}/approve`)).status).toBe(200);
    expect((await viewerOf(author)).imagesReviewed).toBe(false);
    expect(await created(author, { ...MARKET, title: '第二盏灯', media: [await image(author)] })).toMatchObject({ status: 'published' });
    expect(await created(author, { category: 'vent', kind: 'vent', anonymous: true, body: '累了', media: [await image(author)] })).toMatchObject({ holds: ['image'] });
    // A member who joined in the last two weeks is reviewed whatever they posted before.
    // 加入不满两周的成员，无论之前发过什么都需要审核。
    const newcomer = await signIn('student', { createdAt: new Date(Date.now() - 3 * DAY).toISOString() });
    d1.rows("UPDATE wall_posts SET author_id = ? WHERE id = ?", newcomer.id, first.id);
    expect((await viewerOf(newcomer)).imagesReviewed).toBe(true);
  });

  it('serves an image only to a token that opens its post, with the same 404 for every refusal', async () => {
    const author = await signIn();
    const other = await signIn();
    const moderator = await signIn('head_publicity');
    const pic = await image(author);
    const post = await created(author, { ...MARKET, media: [pic] });
    expect(post.status).toBe('pending');
    const own = post.media[0]?.token ?? '';
    expect(own).not.toBe('');
    const unused = await image(author);
    const tokens = new Map<string, string>();
    for (const member of [author, other, moderator]) tokens.set(member.id, (await viewerOf(member)).mediaToken);
    const get = (key: string, token: string) => request(null, 'GET', `/media/${wallMediaName(key)}?t=${encodeURIComponent(token)}`);
    const as = (member: MemberRow, key: string) => get(key, tokens.get(member.id) ?? '');
    const refusals: Sent<unknown>[] = [];
    const refused = async (result: Promise<Sent<unknown>>) => {
      const value = await result;
      refusals.push(value);
      expect(value.status).toBe(404);
    };

    // Pending: the image's own token and moderators. No member token opens it, the author's included, so a member
    // token never tells who wrote a post that is not on the wall.
    // 待审核：图片自己的令牌和管理员可以。任何成员令牌都打不开，作者本人的也不行，因此成员令牌永远无法说明不在墙上的帖子是谁写的。
    expect((await get(pic.key, own)).status).toBe(200);
    expect((await get(pic.previewKey, own)).status).toBe(200);
    expect((await as(moderator, pic.key)).status).toBe(200);
    await refused(as(author, pic.key));
    await refused(as(other, pic.key));
    // Published: every member token, cached privately for an hour.
    // 已发布：所有成员令牌都可以，浏览器私有缓存一小时。
    expect((await send(moderator, 'POST', `/moderation/posts/${post.id}/approve`)).status).toBe(200);
    const served = await as(other, pic.key);
    expect(served.status).toBe(200);
    expect(served.headers.get('content-type')).toBe('image/jpeg');
    expect(served.headers.get('cache-control')).toBe('private, max-age=3600');
    expect(served.headers.get('x-content-type-options')).toBe('nosniff');
    expect((await as(author, pic.key)).status).toBe(200);
    // Hidden: the own token and moderators again, and no member token.
    // 已隐藏：又只有本人令牌和管理员可以，成员令牌都不行。
    expect((await send(moderator, 'POST', `/moderation/posts/${post.id}/hide`, { reason: '测试' })).status).toBe(200);
    await refused(as(other, pic.key));
    await refused(as(author, pic.key));
    expect((await get(pic.key, own)).status).toBe(200);
    expect((await as(moderator, pic.key)).status).toBe(200);
    // An own token opens its image and that image's preview, nothing else.
    // 本人令牌只能打开它那一张图片及其预览图，其他都不行。
    await refused(get(unused.key, own));
    await refused(get(unused.previewKey, own));
    // An upload no post uses is served to nobody, not even its uploader.
    // 尚未被帖子使用的上传不提供给任何人，上传者本人也不行。
    await refused(as(author, unused.key));
    await refused(as(moderator, unused.key));
    // Bad tokens, a forged member, an unknown or malformed name.
    // 错误的令牌、伪造的成员、未知或格式错误的名称。
    await refused(get(pic.key, ''));
    await refused(get(pic.key, 'garbage'));
    await refused(get(pic.key, await signPayload('other-secret', { kind: 'wall-media-mod', member: moderator.id, exp: Date.now() + DAY })));
    await refused(get(pic.key, await signPayload('other-secret', { kind: 'wall-media-own', key: pic.key, exp: Date.now() + DAY })));
    await refused(get(pic.key, await signPayload(SECRET, { kind: 'wall-media-own', key: pic.key, exp: Date.now() - 1 })));
    await refused(get(`wall/${'0'.repeat(32)}.jpg`, tokens.get(moderator.id) ?? ''));
    await refused(request(null, 'GET', `/media/${wallMediaName(pic.key).toUpperCase()}?t=${own}`));
    await refused(request(null, 'GET', `/media/..%2F${wallMediaName(pic.key)}?t=${own}`));
    // A moderator token opens every post only while its holder holds wall.moderate, and only while they are active.
    // 管理员令牌只在持有者仍持有 wall.moderate 时能打开所有帖子，且持有者必须仍在用。
    d1.rows("UPDATE members SET role = 'student' WHERE id = ?", moderator.id);
    await refused(as(moderator, pic.key));
    d1.rows("UPDATE members SET role = 'head_publicity' WHERE id = ?", moderator.id);
    expect((await as(moderator, pic.key)).status).toBe(200);
    d1.rows("UPDATE members SET status = 'disabled' WHERE id = ?", moderator.id);
    await refused(as(moderator, pic.key));
    d1.rows("UPDATE members SET status = 'active' WHERE id = ?", moderator.id);
    // Deleted: no token of any kind.
    // 已删除：任何令牌都不行。
    expect((await send(author, 'DELETE', `/posts/${post.id}`)).status).toBe(200);
    await refused(get(pic.key, own));
    await refused(as(moderator, pic.key));
    for (const refusal of refusals) expect(refusal.text).toBe(refusals[0]?.text);
  });

  it('opens a rejected post\'s image with its own token only, and a published one with any member token', async () => {
    const author = await signIn();
    const moderator = await signIn('head_publicity');
    const pic = await image(author);
    const post = await created(author, { ...MARKET, media: [pic] });
    expect((await send(moderator, 'POST', `/moderation/posts/${post.id}/reject`, { reason: '图片不清楚' })).status).toBe(200);
    const mine = (await send<WallMineResponse>(author, 'GET', '/posts/mine')).json;
    const own = mine.posts[0]?.media[0]?.token ?? '';
    expect(own).not.toBe('');
    const get = (key: string, token: string) => request(null, 'GET', `/media/${wallMediaName(key)}?t=${encodeURIComponent(token)}`);
    expect((await get(pic.key, mine.mediaToken)).status).toBe(404);
    expect((await get(pic.key, own)).status).toBe(200);
    // A member who later moderates still gets only the member kind until their token is issued again.
    // 之后才成为管理员的成员，在令牌重新签发之前仍只有成员令牌。
    const memberToken = mine.mediaToken;
    d1.rows("UPDATE members SET role = 'head_publicity' WHERE id = ?", author.id);
    expect((await get(pic.key, memberToken)).status).toBe(404);
  });

  it('gives the author a per-image token on their posts that are not published, in every response that carries them', async () => {
    const author = await signIn();
    const reader = await signIn();
    const moderator = await signIn('head_publicity');
    const clientId = cid();
    const pendingPic = await image(author);
    const pendingCreate = await send<CreateWallPostResponse>(author, 'POST', '/posts', { ...MARKET, clientId, media: [pendingPic] });
    expect(pendingCreate.status).toBe(201);
    const pending = pendingCreate.json.post;
    expect(pending.status).toBe('pending');
    expect(pending.media[0]?.token).toEqual(expect.any(String));
    // A replay carries it too.
    // 重试的响应也带有它。
    const replay = await send<CreateWallPostResponse>(author, 'POST', '/posts', { ...MARKET, clientId, media: [pendingPic] });
    expect([replay.status, replay.json.post.media[0]?.token]).toEqual([200, pending.media[0]?.token]);
    // A published image post: no token, the member's mediaToken opens it.
    // 已发布的带图帖子：没有专用令牌，成员的 mediaToken 就能打开。
    const shownPic = await image(author);
    const shown = await created(author, { ...MARKET, title: '书桌', media: [shownPic] });
    d1.rows("UPDATE wall_posts SET status = 'published', published_at = ?, feed_at = ? WHERE id = ?", new Date().toISOString(), new Date().toISOString(), shown.id);
    const mine = (await send<WallMineResponse>(author, 'GET', '/posts/mine')).json;
    expect(mine.mediaToken).toBe((await viewerOf(author)).mediaToken);
    const byId = new Map(mine.posts.map((post) => [post.id, post]));
    expect(byId.get(pending.id)?.media[0]?.token).toBe(pending.media[0]?.token);
    expect(byId.get(shown.id)?.media[0]).not.toHaveProperty('token');
    expect((await send<WallPostResponse>(author, 'GET', `/posts/${pending.id}`)).json.post.media[0]?.token).toBe(pending.media[0]?.token);
    expect((await send<WallPostResponse>(author, 'GET', `/posts/${shown.id}`)).json.post.media[0]).not.toHaveProperty('token');
    // Nobody else ever gets one: not a reader of the published post, not a moderator looking at the pending one.
    // 其他人都不会得到：已发布帖子的读者不会，查看待审核帖子的管理员也不会。
    expect((await send<WallPostResponse>(reader, 'GET', `/posts/${shown.id}`)).json.post.media[0]).not.toHaveProperty('token');
    expect((await send<WallPostResponse>(moderator, 'GET', `/posts/${pending.id}`)).json.post.media[0]).not.toHaveProperty('token');
    const feed = (await send<WallFeedResponse>(reader, 'GET', '/posts')).json;
    expect(feed.posts.flatMap((post) => post.media).every((item) => item.token === undefined)).toBe(true);
  });

  it('never gives a moderator an own token, even on their own pending post, since their mediaToken opens it already', async () => {
    const moderator = await signIn('head_publicity');
    const pic = await image(moderator);
    const post = (await send<CreateWallPostResponse>(moderator, 'POST', '/posts', { ...MARKET, clientId: cid(), media: [pic] })).json.post;
    expect(post.status).toBe('pending');
    expect(post.media[0]).not.toHaveProperty('token');
    const mine = (await send<WallMineResponse>(moderator, 'GET', '/posts/mine')).json;
    expect(mine.posts.find((each) => each.id === post.id)?.media[0]).not.toHaveProperty('token');
    // The moderator's own mediaToken opens the image, so they still see it.
    // 管理员自己的 mediaToken 就能打开这张图片，因此他们仍然能看到。
    const shown = await request(null, 'GET', `/media/${wallMediaName(pic.key)}?t=${encodeURIComponent(mine.mediaToken)}`);
    expect(shown.status).toBe(200);
  });

  it('deletes the images of a post from storage when its author deletes it, whatever its status', async () => {
    const author = await signIn();
    const statuses = ['pending', 'published', 'hidden', 'rejected'];
    const pics: { key: string; previewKey: string }[] = [];
    for (const [i, status] of statuses.entries()) {
      const pic = await image(author);
      const post = await created(author, { ...MARKET, title: `台灯 ${i}`, media: [pic] });
      d1.rows('UPDATE wall_posts SET status = ? WHERE id = ?', status, post.id);
      expect((await send(author, 'DELETE', `/posts/${post.id}`)).status).toBe(200);
      pics.push(pic);
    }
    const stored = pics.map((pic) => [files.objects.has(pic.key), files.objects.has(pic.previewKey)]);
    expect(stored).toEqual([
      [false, false],
      [false, false],
      [false, false],
      [false, false],
    ]);
    // The wall_media rows stay as the record that the keys were used, so no new post can name them.
    // wall_media 记录保留，作为这些键已被使用的记录，因此新帖子无法再使用它们。
    expect(count('SELECT count(*) AS n FROM wall_media')).toBe(4);
    const reused = await create(author, { ...MARKET, title: '又一盏', media: pics.slice(0, 1) });
    expect(codeOf(reused)).toBe('wall_media_invalid');
  });

  it('caps uploads at 120 in 24 hours per member, used ones included', async () => {
    const member = await signIn();
    const recent = new Date(Date.now() - 60_000).toISOString();
    for (let n = 0; n < 119; n += 1) {
      d1.rows('INSERT INTO wall_uploads (object_key, member_id, width, height, bytes, created_at) VALUES (?, ?, 10, 10, 10, ?)', `wall/${n.toString(16).padStart(32, '0')}.jpg`, member.id, recent);
    }
    d1.rows('INSERT INTO wall_uploads (object_key, member_id, width, height, bytes, created_at) VALUES (?, ?, 10, 10, 10, ?)', `wall/${'e'.repeat(32)}.jpg`, member.id, new Date(Date.now() - 25 * 60 * 60_000).toISOString());
    expect((await upload(member)).status).toBe(201);
    const capped = await upload(member);
    expect([capped.status, codeOf(capped), messageOf(capped)]).toEqual([429, 'wall_upload_limit', '今天上传的图片太多了，明天再试吧']);
    expect(count('SELECT count(*) AS n FROM wall_uploads WHERE member_id = ?', member.id)).toBe(121);
    expect(files.objects.size).toBe(1);
    expect((await upload(await signIn())).status).toBe(201);
  });
});

describe.skipIf(!sqlite)('feeds and search', () => {
  it('filters 最新 by category and open, with the pinned posts of the same filter', async () => {
    const author = await signIn();
    const moderator = await signIn('head_publicity');
    const reader = await signIn();
    const crush = await created(author, { ...CRUSH, body: '表白一' });
    const sold = await created(author, MARKET);
    const open = await created(author, { ...MARKET, title: '书桌' });
    const expired = await created(author, { ...MARKET, title: '椅子' });
    d1.rows('UPDATE wall_posts SET expires_at = ? WHERE id = ?', new Date(Date.now() - 1000).toISOString(), expired.id);
    expect((await send(author, 'POST', `/posts/${sold.id}/resolve`, { resolved: true })).status).toBe(200);
    expect((await send(moderator, 'POST', `/moderation/posts/${crush.id}/pin`)).status).toBe(200);
    const ids = async (query: string) => {
      const feed = (await send<WallFeedResponse>(reader, 'GET', `/posts${query}`)).json;
      return { pinned: feed.pinned.map((post) => post.id), posts: feed.posts.map((post) => post.id) };
    };
    expect(await ids('')).toEqual({ pinned: [crush.id], posts: [expired.id, open.id, sold.id] });
    expect(await ids('?category=market')).toEqual({ pinned: [], posts: [expired.id, open.id, sold.id] });
    expect(await ids('?category=market&open=1')).toEqual({ pinned: [], posts: [open.id] });
    expect(await ids('?category=crush')).toEqual({ pinned: [crush.id], posts: [] });
    expect(await ids('?open=1')).toEqual({ pinned: [crush.id], posts: [open.id] });
    for (const query of ['?category=gossip', '?open=yes', '?sort=hot&category=market', '?sort=hot&category=lost']) {
      const result = await send(reader, 'GET', `/posts${query}`);
      expect([result.status, codeOf(result)], query).toEqual([400, 'wall_invalid_query']);
    }
    const viewer = (await send<WallFeedResponse>(reader, 'GET', '/posts')).json.viewer;
    expect(viewer).toMatchObject({ imagesReviewed: true, mediaToken: expect.any(String) });
  });

  it('keeps listings and closed posts out of 热门, and narrows it to one category', async () => {
    const author = await signIn();
    const crush = await created(author, { ...CRUSH, body: '热门表白' });
    const question = await created(author, { category: 'ask', kind: 'question', anonymous: true, body: '有人知道吗' });
    const solved = await created(author, { category: 'ask', kind: 'favour', anonymous: true, body: '帮个忙' });
    await created(author, MARKET);
    expect((await send(author, 'POST', `/posts/${solved.id}/resolve`, { resolved: true })).status).toBe(200);
    const hot = async (query: string) => (await send<WallFeedResponse>(author, 'GET', `/posts?sort=hot${query}`)).json.posts.map((post) => post.id).sort();
    expect(await hot('')).toEqual([crush.id, question.id].sort());
    expect(await hot('&category=ask')).toEqual([question.id]);
  });

  it('moves a 擦亮 post to the top of 最新 and pages by the feed time', async () => {
    const author = await signIn();
    const old = await created(author, MARKET);
    const newer = await created(author, { ...CRUSH, body: '新一点' });
    d1.rows('UPDATE wall_posts SET feed_at = ?, published_at = ? WHERE id = ?', new Date(Date.now() - 8 * DAY).toISOString(), new Date(Date.now() - 8 * DAY).toISOString(), old.id);
    const before = (await send<WallFeedResponse>(author, 'GET', '/posts')).json.posts.map((post) => post.id);
    expect(before).toEqual([newer.id, old.id]);
    expect((await send(author, 'POST', `/posts/${old.id}/bump`)).status).toBe(200);
    expect((await send<WallFeedResponse>(author, 'GET', '/posts')).json.posts.map((post) => post.id)).toEqual([old.id, newer.id]);
  });

  it('searches the text fields of published posts, escaping LIKE wildcards, newest first with resolved and expired ones', async () => {
    const author = await signIn();
    const other = await signIn();
    const percent = await created(author, { ...CRUSH, body: '全场 100% 真心' });
    await created(author, { ...CRUSH, body: '全场 1000 真心' });
    const underscore = await created(author, { ...CRUSH, body: 'a_b 是暗号' });
    await created(author, { ...CRUSH, body: 'axb 不是暗号' });
    const backslash = await created(author, { ...CRUSH, body: 'C:\\temp 文件夹' });
    const course = await created(other, { category: 'ask', kind: 'question', anonymous: true, body: '求助', details: { course: 'mat135' } });
    const lost = await created(other, { category: 'lost', kind: 'found', anonymous: false, title: '捡到学生卡', body: '', details: { place: 'Deerfield Hall', date: today(), handedTo: 'Campus Police' } });
    const title = await created(other, { ...MARKET, title: '九成新台灯', body: '' });
    const to = await created(other, { ...CRUSH, to: '图书馆三楼的你', body: '你好' });
    const held = await created(other, { ...CRUSH, body: '暗号 a_b https://x.co' });
    expect(held.status).toBe('pending');
    expect((await send(other, 'POST', `/posts/${title.id}/resolve`, { resolved: true })).status).toBe(200);
    const search = async (q: string, extra = '') => (await send<WallSearchResponse>(author, 'GET', `/search?q=${encodeURIComponent(q)}${extra}`)).json.posts.map((post) => post.id);
    expect(await search('100%')).toEqual([percent.id]);
    expect(await search('a_b')).toEqual([underscore.id]);
    expect(await search('C:\\t')).toEqual([backslash.id]);
    expect(await search('MAT135')).toEqual([course.id]);
    expect(await search('deerfield')).toEqual([lost.id]);
    expect(await search('campus police')).toEqual([lost.id]);
    expect(await search('台灯')).toEqual([title.id]);
    expect(await search('三楼')).toEqual([to.id]);
    expect(await search('台灯', '&category=crush')).toEqual([]);
    expect(await search('真心')).toHaveLength(2);
    for (const q of ['', ' x ', '字'.repeat(41)]) {
      const result = await send(author, 'GET', `/search?q=${encodeURIComponent(q)}`);
      expect([result.status, codeOf(result)], q).toEqual([400, 'wall_search_query']);
    }
    expect(codeOf(await send(author, 'GET', '/search?q=台灯&category=gossip'))).toBe('wall_invalid_query');
  });

  it('pages search results by the feed time', async () => {
    const reader = await signIn();
    const authors = await Promise.all([1, 2, 3, 4, 5].map(() => signIn()));
    const ids: string[] = [];
    for (const [i, author] of authors.entries()) {
      for (let j = 0; j < 5; j += 1) ids.push((await created(author, { ...CRUSH, body: `分页暗号 ${i}-${j}` })).id);
    }
    const first = (await send<WallSearchResponse>(reader, 'GET', `/search?q=${encodeURIComponent('分页暗号')}`)).json;
    expect(first.posts).toHaveLength(20);
    expect(first.nextCursor).not.toBeNull();
    const second = (await send<WallSearchResponse>(reader, 'GET', `/search?q=${encodeURIComponent('分页暗号')}&cursor=${encodeURIComponent(first.nextCursor ?? '')}`)).json;
    expect(second.posts).toHaveLength(5);
    expect(second.nextCursor).toBeNull();
    expect([...first.posts, ...second.posts].map((post) => post.id).sort()).toEqual([...ids].sort());
  });
});

describe.skipIf(!sqlite)('resolve and 擦亮', () => {
  it('lets the author mark a post resolved and reopen it, idempotently', async () => {
    const author = await signIn();
    const other = await signIn();
    const post = await created(author, MARKET);
    const done = await send<WallPostUpdatedResponse>(author, 'POST', `/posts/${post.id}/resolve`, { resolved: true });
    expect(done.status).toBe(200);
    expect(done.json.post).toMatchObject({ state: 'resolved', canResolve: true, canBump: false });
    const at = done.json.post.resolvedAt;
    const again = await send<WallPostUpdatedResponse>(author, 'POST', `/posts/${post.id}/resolve`, { resolved: true });
    expect(again.json.post.resolvedAt).toBe(at);
    const reopened = await send<WallPostUpdatedResponse>(author, 'POST', `/posts/${post.id}/resolve`, { resolved: false });
    expect(reopened.json.post).toMatchObject({ state: 'open', resolvedAt: null });
    expect(codeOf(await send(other, 'POST', `/posts/${post.id}/resolve`, { resolved: true }))).toBe('wall_forbidden');
    expect(codeOf(await send(author, 'POST', `/posts/${post.id}/resolve`, { resolved: 'yes' }))).toBe('wall_invalid_body');
    expect((await send(other, 'POST', '/posts/wps_missing/resolve', { resolved: true })).status).toBe(404);
  });

  it('refuses a kind without a resolved wording and a post not published', async () => {
    const author = await signIn();
    const confession = await created(author, { ...CRUSH, body: '只是表白' });
    const notResolvable = await send(author, 'POST', `/posts/${confession.id}/resolve`, { resolved: true });
    expect([notResolvable.status, codeOf(notResolvable)]).toEqual([400, 'wall_not_resolvable']);
    const held = await created(author, { ...MARKET, body: 'https://x.co' });
    expect(codeOf(await send(author, 'POST', `/posts/${held.id}/resolve`, { resolved: true }))).toBe('wall_not_resolvable');
  });

  it('擦亮 a bumpable listing once every seven days, restarting its expiry', async () => {
    const author = await signIn();
    const other = await signIn();
    const post = await created(author, MARKET);
    const early = await send(author, 'POST', `/posts/${post.id}/bump`);
    expect([early.status, codeOf(early)]).toEqual([429, 'wall_bump_early']);
    expect(messageOf(early)).toMatch(/\d+月\d+日 \d{2}:\d{2} 之后可以再擦亮/);
    const weekAgo = new Date(Date.now() - 7 * DAY - 1000).toISOString();
    d1.rows('UPDATE wall_posts SET feed_at = ?, published_at = ? WHERE id = ?', weekAgo, weekAgo, post.id);
    expect((await send<WallPostResponse>(author, 'GET', `/posts/${post.id}`)).json.post.canBump).toBe(true);
    expect(codeOf(await send(other, 'POST', `/posts/${post.id}/bump`))).toBe('wall_forbidden');
    const bumped = await send<WallPostUpdatedResponse>(author, 'POST', `/posts/${post.id}/bump`);
    expect(bumped.status).toBe(200);
    expect(bumped.json.post).toMatchObject({ canBump: false, createdAt: weekAgo });
    expect(bumped.json.post.bumpedAt).not.toBeNull();
    expect(Date.parse(bumped.json.post.expiresAt ?? '') - Date.parse(bumped.json.post.bumpedAt ?? '')).toBe(30 * DAY);
    expect(bumped.json.post.bumpAvailableAt).toBe(new Date(Date.parse(bumped.json.post.bumpedAt ?? '') + 7 * DAY).toISOString());
    expect(d1.rows('SELECT feed_at = bumped_at AS same FROM wall_posts WHERE id = ?', post.id)).toEqual([{ same: 1 }]);
    expect(codeOf(await send(author, 'POST', `/posts/${post.id}/bump`))).toBe('wall_bump_early');
  });

  it('writes the 擦亮 time in Toronto without padding the month or day', () => {
    expect(torontoTime('2026-12-25T19:30:00.000Z')).toBe('12月25日 14:30');
    expect(torontoTime('2026-03-05T04:05:00.000Z')).toBe('3月4日 23:05');
    expect(torontoTime('2026-07-01T13:09:00.000Z')).toBe('7月1日 09:09');
  });

  it('refuses to 擦亮 a category that is not bumpable, a resolved post or a pending one', async () => {
    const author = await signIn();
    const buddy = await created(author, { ...BUDDY, body: '约饭' });
    const result = await send(author, 'POST', `/posts/${buddy.id}/bump`);
    expect([result.status, codeOf(result)]).toEqual([400, 'wall_not_bumpable']);
    const sold = await created(author, MARKET);
    d1.rows('UPDATE wall_posts SET feed_at = ? WHERE id = ?', new Date(Date.now() - 8 * DAY).toISOString(), sold.id);
    expect((await send(author, 'POST', `/posts/${sold.id}/resolve`, { resolved: true })).status).toBe(200);
    expect(codeOf(await send(author, 'POST', `/posts/${sold.id}/bump`))).toBe('wall_not_bumpable');
    const held = await created(author, { ...MARKET, title: '另一盏', body: 'https://x.co' });
    expect(codeOf(await send(author, 'POST', `/posts/${held.id}/bump`))).toBe('wall_not_bumpable');
  });
});

describe.skipIf(!sqlite)('心动 and comments', () => {
  it('refuses 心动 on a listing but lets one be taken back', async () => {
    const author = await signIn();
    const reader = await signIn();
    const listing = await created(author, MARKET);
    const refused = await send(reader, 'POST', `/posts/${listing.id}/like`, { liked: true });
    expect([refused.status, codeOf(refused)]).toEqual([400, 'wall_not_likeable']);
    expect((await send(reader, 'POST', `/posts/${listing.id}/like`, { liked: false })).status).toBe(200);
    const event = await created(await signIn('head_publicity'), { category: 'events', kind: 'notice', anonymous: false, title: '通知', body: '开会' });
    expect((await send(reader, 'POST', `/posts/${event.id}/like`, { liked: true })).status).toBe(200);
  });

  it('caps comments at WALL_COMMENTS_PER_HOUR in a rolling hour, deleted ones included', async () => {
    const author = await signIn();
    const commenter = await signIn();
    const post = await created(author, { ...CRUSH, body: '评论我' });
    const recent = new Date(Date.now() - 30 * 60 * 1000).toISOString();
    for (let i = 0; i < WALL_COMMENTS_PER_HOUR; i += 1) {
      d1.rows(
        "INSERT INTO wall_comments (id, post_id, author_id, client_id, anonymous, alias, body, created_at, deleted_at) VALUES (?, ?, ?, ?, 0, NULL, '旧评论', ?, ?)",
        `wcm_seed_${i}`,
        post.id,
        commenter.id,
        `cid_seed_${i.toString().padStart(6, '0')}`,
        recent,
        i === 0 ? recent : null,
      );
    }
    const capped = await send(commenter, 'POST', `/posts/${post.id}/comments`, { clientId: cid(), body: '再说一句', anonymous: false });
    expect([capped.status, codeOf(capped)]).toEqual([429, 'wall_comment_rate']);
    d1.rows("UPDATE wall_comments SET created_at = ? WHERE id = 'wcm_seed_0'", new Date(Date.now() - 61 * 60 * 1000).toISOString());
    expect((await send(commenter, 'POST', `/posts/${post.id}/comments`, { clientId: cid(), body: '再说一句', anonymous: false })).status).toBe(201);
  });

  it('signs the author\'s comments on a signed post as 楼主, and keeps them anonymous on an anonymous one', async () => {
    const author = await signIn('student', { name: '卖家' });
    const buyer = await signIn('student', { name: '买家' });
    const listing = await created(author, MARKET);
    const question = await send<CreateWallCommentResponse>(buyer, 'POST', `/posts/${listing.id}/comments`, { clientId: cid(), body: '还在吗', anonymous: false });
    expect(question.json.comment.voice).toEqual({ kind: 'signed', person: expect.objectContaining({ displayName: '买家' }) });
    const answer = await send<CreateWallCommentResponse>(author, 'POST', `/posts/${listing.id}/comments`, {
      clientId: cid(),
      body: '在的',
      anonymous: true,
      replyToCommentId: question.json.comment.id,
    });
    expect(answer.status).toBe(201);
    expect(answer.json.comment.voice).toEqual({ kind: 'signed', person: expect.objectContaining({ id: author.id, displayName: '卖家' }), op: true });
    const followUp = await send<CreateWallCommentResponse>(buyer, 'POST', `/posts/${listing.id}/comments`, {
      clientId: cid(),
      body: '好的',
      anonymous: false,
      replyToCommentId: answer.json.comment.id,
    });
    expect(followUp.json.comment.replyTo).toEqual({ kind: 'signed', person: expect.objectContaining({ displayName: '卖家' }), op: true });
    const detail = await send<WallPostResponse>(buyer, 'GET', `/posts/${listing.id}`);
    expect(detail.json.comments.map((comment) => comment.voice.kind === 'signed' && comment.voice.op === true)).toEqual([false, true, false]);
    const confession = await created(author, { ...CRUSH, body: '匿名表白' });
    const op = await send<CreateWallCommentResponse>(author, 'POST', `/posts/${confession.id}/comments`, { clientId: cid(), body: '我自己', anonymous: false });
    expect(op.json.comment.voice).toEqual({ kind: 'anonymous', alias: 0 });
    expect(op.text).not.toContain('卖家');
  });

  it('refuses contact details in a comment with the new wording', async () => {
    const author = await signIn();
    const post = await created(author, { ...CRUSH, body: '评论我' });
    const refused = await send(await signIn(), 'POST', `/posts/${post.id}/comments`, { clientId: cid(), body: 'vx: abc_12345', anonymous: true });
    expect(refused.json).toEqual({ error: { code: 'wall_comment_contact', message: '评论里不能留联系方式。实名帖可以点作者名字加好友。' } });
  });
});

/** A member who joined three days ago: their reports are filed but never hide anything. */
/** 三天前加入的成员：其投诉会被提交，但从不隐藏任何内容。 */
const newcomer = () => signIn('student', { createdAt: new Date(Date.now() - 3 * DAY).toISOString() });
const report = (member: MemberRow, targetType: WallTargetType, targetId: string, reason: string) => send(member, 'POST', '/reports', { targetType, targetId, reason });
const postState = (id: string) => d1.rows<{ status: string; auto_hidden: number }>('SELECT status, auto_hidden FROM wall_posts WHERE id = ?', id)[0];
const commentHidden = (id: string) => d1.rows<{ hidden: number }>('SELECT hidden_at IS NOT NULL AS hidden FROM wall_comments WHERE id = ?', id)[0]?.hidden;
const queueIds = async (member: MemberRow, tab: WallQueueTab) =>
  (await send<WallQueueResponse>(member, 'GET', `/moderation/queue?tab=${tab}`)).json.items.map((item) => item.comment?.id ?? item.post.id);

describe.skipIf(!sqlite)('reports and automatic hiding', () => {
  it('hides on one urgent report from a member of two weeks, and files a newcomer\'s without hiding', async () => {
    const author = await signIn();
    const post = await created(author, { ...CRUSH, body: '关于某人的帖子' });
    const fresh = await newcomer();
    expect((await report(fresh, 'post', post.id, 'about_me')).status).toBe(200);
    expect(postState(post.id)).toEqual({ status: 'published', auto_hidden: 0 });
    expect(d1.rows('SELECT status, triggered_hide FROM wall_reports WHERE reporter_id = ?', fresh.id)).toEqual([{ status: 'open', triggered_hide: 0 }]);
    const veteran = await signIn();
    const answer = await report(veteran, 'post', post.id, 'privacy');
    // The answer is the same either way: the reporter is never told they hid it.
    // 无论是否隐藏，响应都相同：从不告诉投诉人是其投诉让内容隐藏。
    expect([answer.status, answer.json]).toEqual([200, { ok: true }]);
    expect(postState(post.id)).toEqual({ status: 'hidden', auto_hidden: 1 });
    expect(d1.rows('SELECT triggered_hide FROM wall_reports WHERE reporter_id = ?', veteran.id)).toEqual([{ triggered_hide: 1 }]);
    expect(d1.rows("SELECT actor_id, reason FROM wall_actions WHERE action = 'auto_hide' AND target_id = ?", post.id)).toEqual([{ actor_id: null, reason: null }]);
    // A comment hides the same way.
    // 评论以同样的方式隐藏。
    const other = await created(author, { ...CRUSH, body: '另一条' });
    const comment = await send<CreateWallCommentResponse>(author, 'POST', `/posts/${other.id}/comments`, { clientId: cid(), body: '一条评论', anonymous: true });
    expect((await report(veteran, 'comment', comment.json.comment.id, 'threat')).status).toBe(200);
    expect(commentHidden(comment.json.comment.id)).toBe(1);
  });

  it('caps urgent hides at three a day per reporter, and not again where their report was dismissed', async () => {
    const author = await signIn();
    const moderator = await signIn('head_publicity');
    const veteran = await signIn();
    const posts: WallPost[] = [];
    for (let i = 0; i <= WALL_URGENT_HIDES_PER_DAY; i += 1) posts.push(await created(author, { ...CRUSH, body: `帖子${i}` }));
    for (const post of posts) expect((await report(veteran, 'post', post.id, 'sexual')).status).toBe(200);
    expect(posts.map((post) => postState(post.id)?.status)).toEqual(['hidden', 'hidden', 'hidden', 'published']);
    // A report a moderator dismissed blocks that reporter's urgent hide of the same item; another member's still works,
    // even on an item a moderator cleared.
    // 被管理员驳回的投诉会阻止该投诉人对同一内容再次紧急隐藏；其他成员的紧急投诉仍然有效，即使内容已被管理员处理过。
    const target = await created(author, { ...CRUSH, body: '被反复投诉的帖子' });
    const accuser = await signIn();
    expect((await report(accuser, 'post', target.id, 'spam')).status).toBe(200);
    expect((await send(moderator, 'POST', '/moderation/reports/dismiss', { targetType: 'post', targetId: target.id })).status).toBe(200);
    expect((await report(accuser, 'post', target.id, 'about_me')).status).toBe(200);
    expect(postState(target.id)?.status).toBe('published');
    expect(d1.rows("SELECT status, triggered_hide FROM wall_reports WHERE reporter_id = ? ORDER BY created_at", accuser.id)).toEqual([
      { status: 'dismissed', triggered_hide: 0 },
      { status: 'open', triggered_hide: 0 },
    ]);
    expect((await report(await signIn(), 'post', target.id, 'about_me')).status).toBe(200);
    expect(postState(target.id)?.status).toBe('hidden');
  });

  it('hides at three reports from members of two weeks, and never what a moderator cleared', async () => {
    const author = await signIn();
    const moderator = await signIn('head_publicity');
    const post = await created(author, { ...CRUSH, body: '普通的帖子' });
    for (const member of [await signIn(), await signIn(), await newcomer(), await newcomer()]) expect((await report(member, 'post', post.id, 'spam')).status).toBe(200);
    expect(postState(post.id)?.status).toBe('published');
    expect((await report(await signIn(), 'post', post.id, 'rumour')).status).toBe(200);
    expect(postState(post.id)).toEqual({ status: 'hidden', auto_hidden: 1 });
    // Restored by a person: three more non-urgent reports never hide it again.
    // 经人工恢复后：再来三条非紧急投诉也不会再次隐藏它。
    expect((await send(moderator, 'POST', `/moderation/posts/${post.id}/restore`)).status).toBe(200);
    for (let i = 0; i < 3; i += 1) expect((await report(await signIn(), 'post', post.id, 'harassment')).status).toBe(200);
    expect(postState(post.id)?.status).toBe('published');
    // The same for a comment whose reports were dismissed.
    // 投诉被驳回的评论也是如此。
    const comment = await send<CreateWallCommentResponse>(author, 'POST', `/posts/${post.id}/comments`, { clientId: cid(), body: '评论', anonymous: true });
    const commentId = comment.json.comment.id;
    expect((await report(await signIn(), 'comment', commentId, 'spam')).status).toBe(200);
    expect((await send(moderator, 'POST', '/moderation/reports/dismiss', { targetType: 'comment', targetId: commentId })).status).toBe(200);
    for (let i = 0; i < 3; i += 1) expect((await report(await signIn(), 'comment', commentId, 'spam')).status).toBe(200);
    expect(commentHidden(commentId)).toBe(0);
  });
});

describe.skipIf(!sqlite)('the reports tab', () => {
  it('lists items with an urgent report first, each part by latest report, and pages across the two', async () => {
    const author = await signIn();
    const moderator = await signIn('head_publicity');
    const [a, b, c, d] = [await created(author, { ...CRUSH, body: '甲' }), await created(author, { ...CRUSH, body: '乙' }), await created(author, { ...CRUSH, body: '丙' }), await created(author, { ...CRUSH, body: '丁' })];
    const fresh = await newcomer();
    expect((await report(await signIn(), 'post', a!.id, 'spam')).status).toBe(200);
    expect((await report(fresh, 'post', b!.id, 'threat')).status).toBe(200);
    expect((await report(await signIn(), 'post', c!.id, 'cheating')).status).toBe(200);
    expect((await report(await newcomer(), 'post', d!.id, 'about_me')).status).toBe(200);
    const at = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
    for (const [post, minutes] of [[a!, 30], [b!, 40], [c!, 10], [d!, 20]] as const) d1.rows('UPDATE wall_reports SET created_at = ? WHERE target_id = ?', at(minutes), post.id);
    const queue = await send<WallQueueResponse>(moderator, 'GET', '/moderation/queue?tab=reports');
    expect(queue.json.items.map((item) => [item.post.body, item.reports?.urgent])).toEqual([
      ['丁', true],
      ['乙', true],
      ['丙', false],
      ['甲', false],
    ]);
    expect(queue.json.nextCursor).toBeNull();
    // One item a page walks the same order, crossing from urgent to the rest.
    // 每页一项时按相同顺序遍历，从紧急部分跨到其余部分。
    const walked: string[] = [];
    let cursor: WallQueueCursor | null = null;
    for (let page = 0; page < 6; page += 1) {
      const result: { items: { post: { id: string } }[]; nextCursor: WallQueueCursor | null } = await listWallQueue(d1.db, moderator.id, 'reports', cursor, new Date().toISOString(), 1);
      walked.push(...result.items.map((item) => item.post.id));
      cursor = result.nextCursor;
      if (!cursor) break;
    }
    expect(walked).toEqual([d!.id, b!.id, c!.id, a!.id]);
    const reportedAt = d1.rows<{ created_at: string }>('SELECT created_at FROM wall_reports WHERE target_id = ?', b!.id)[0]?.created_at ?? '';
    const after = await send<WallQueueResponse>(moderator, 'GET', `/moderation/queue?tab=reports&cursor=${encodeWallReportsCursor({ at: reportedAt, id: b!.id, urgent: true })}`);
    expect(after.json.items.map((item) => item.post.body)).toEqual(['丙', '甲']);
    // Each tab reads only its own cursor.
    // 每个标签只接受自己的游标。
    const plain = await send(moderator, 'GET', `/moderation/queue?tab=reports&cursor=${encodeWallCursor({ at: reportedAt, id: b!.id })}`);
    expect([plain.status, codeOf(plain)]).toEqual([400, 'wall_invalid_cursor']);
    const crossed = await send(moderator, 'GET', `/moderation/queue?tab=hidden&cursor=${encodeWallReportsCursor({ at: reportedAt, id: b!.id, urgent: true })}`);
    expect([crossed.status, codeOf(crossed)]).toEqual([400, 'wall_invalid_cursor']);
  });
});

describe.skipIf(!sqlite)('signed posts in moderation', () => {
  it('lists signed posts by an outranking author for every moderator, and lets a lower tier only clear them', async () => {
    const officer = await signIn('head_events');
    const peer = await signIn('head_publicity');
    const senior = await signIn('secretary_general');
    const event = await created(officer, { category: 'events', kind: 'notice', anonymous: false, title: '社团通知', body: '周五开会' });
    expect(event.status).toBe('pending');
    const listing = await created(officer, MARKET);
    const desk = await created(officer, { ...MARKET, title: '书桌', body: '八成新' });
    const anonymous = await created(officer, { ...CRUSH, body: '匿名的心事' });
    expect((await report(await signIn(), 'post', listing.id, 'scam')).status).toBe(200);
    expect((await report(await signIn(), 'post', anonymous.id, 'spam')).status).toBe(200);
    expect((await send(senior, 'POST', `/moderation/posts/${desk.id}/hide`, { reason: '重复' })).status).toBe(200);
    const counts = (member: MemberRow, role: Role) => loadAdminCounts(d1.db, ['pendingWallPosts', 'openWallReports'], { viewerId: member.id, viewerRole: role, now: new Date().toISOString() });
    const access = async (member: MemberRow) => {
      const out: Record<string, string> = {};
      for (const tab of ['pending', 'reports', 'hidden'] as const) {
        for (const item of (await send<WallQueueResponse>(member, 'GET', `/moderation/queue?tab=${tab}`)).json.items) out[item.post.id] = item.access;
      }
      return out;
    };

    // Every moderator gets the same items and counts; the tier rule only decides what each may do with them.
    // 每位管理员得到的内容和计数都相同；档位规则只决定各自能做什么。
    for (const member of [peer, senior]) {
      expect(await queueIds(member, 'pending')).toEqual([event.id]);
      expect((await queueIds(member, 'reports')).sort()).toEqual([listing.id, anonymous.id].sort());
      expect(await queueIds(member, 'hidden')).toEqual([desk.id]);
    }
    expect(await counts(peer, 'head_publicity')).toEqual({ pendingWallPosts: 1, openWallReports: 2 });
    expect(await counts(senior, 'secretary_general')).toEqual({ pendingWallPosts: 1, openWallReports: 2 });
    // An anonymous post is never judged by its author's rank.
    // 匿名帖从不按作者职位判断。
    expect(await access(peer)).toEqual({ [event.id]: 'clearing', [listing.id]: 'clearing', [desk.id]: 'clearing', [anonymous.id]: 'all' });
    expect(await access(senior)).toEqual({ [event.id]: 'all', [listing.id]: 'all', [desk.id]: 'all', [anonymous.id]: 'all' });

    // While the author is disabled their signed posts are shown nowhere, the queue and the counts included.
    // 作者账号停用期间，其实名帖在任何地方都不显示，包括审核队列和计数。
    d1.rows("UPDATE members SET status = 'disabled' WHERE id = ?", officer.id);
    for (const member of [peer, senior]) {
      expect(await queueIds(member, 'pending')).toEqual([]);
      expect(await queueIds(member, 'reports')).toEqual([anonymous.id]);
      expect(await queueIds(member, 'hidden')).toEqual([]);
    }
    expect(await counts(peer, 'head_publicity')).toEqual({ pendingWallPosts: 0, openWallReports: 1 });
    expect((await send(senior, 'POST', `/moderation/posts/${event.id}/approve`)).status).toBe(404);
    d1.rows("UPDATE members SET status = 'active' WHERE id = ?", officer.id);

    // The peer may approve, dismiss and restore a hide that reports placed, but never take down, pin, move, mute or
    // undo a person's hide; refusals log nothing.
    // 同档位的管理员可以通过、驳回投诉，以及恢复投诉造成的隐藏，但不能撤下、置顶、移动、禁言，也不能撤销人工隐藏；被拒绝的操作不留记录。
    const logged = count('SELECT COUNT(*) AS n FROM wall_actions');
    for (const [path, id] of [['reject', event.id], ['hide', listing.id], ['pin', listing.id]] as const) {
      const refused = await send(peer, 'POST', `/moderation/posts/${id}/${path}`);
      expect([refused.status, codeOf(refused)], path).toEqual([403, 'wall_moderation_outranked']);
    }
    expect(codeOf(await send(peer, 'POST', `/moderation/posts/${listing.id}/move`, { category: 'market', kind: 'buy' }))).toBe('wall_moderation_outranked');
    expect(codeOf(await send(peer, 'POST', '/moderation/mutes', { targetType: 'post', targetId: listing.id, days: 7, reason: '刷屏' }))).toBe('wall_moderation_outranked');
    // 书桌 was hidden by the senior moderator, so only someone who could have hidden it brings it back.
    // 书桌是职位较高的管理员隐藏的，因此只有有权隐藏它的人才能恢复。
    expect(codeOf(await send(peer, 'POST', `/moderation/posts/${desk.id}/restore`))).toBe('wall_moderation_outranked');
    expect(count('SELECT COUNT(*) AS n FROM wall_actions')).toBe(logged);
    expect((await send(peer, 'POST', `/moderation/posts/${event.id}/approve`)).status).toBe(200);
    expect((await send(senior, 'POST', `/moderation/posts/${desk.id}/restore`)).status).toBe(200);
    expect((await send(peer, 'POST', '/moderation/reports/dismiss', { targetType: 'post', targetId: listing.id })).status).toBe(200);
    expect((await send(peer, 'POST', `/moderation/posts/${anonymous.id}/pin`)).status).toBe(200);
    expect(postState(event.id)?.status).toBe('published');
    expect(postState(desk.id)?.status).toBe('published');
    expect(await counts(peer, 'head_publicity')).toEqual({ pendingWallPosts: 0, openWallReports: 1 });
  });

  it('lets a department head approve a held signed post by the president, but not reject it', async () => {
    const president = await signIn('president');
    const head = await signIn('head_publicity');
    const listing = await created(president, { ...MARKET, body: '九成新 看 example.com/x' });
    expect(listing).toMatchObject({ status: 'pending', holds: ['link'] });
    const item = (await send<WallQueueResponse>(head, 'GET', '/moderation/queue?tab=pending')).json.items.find((each) => each.post.id === listing.id);
    expect(item).toMatchObject({ access: 'clearing', status: 'pending', holds: ['link'] });
    const refused = await send(head, 'POST', `/moderation/posts/${listing.id}/reject`, { reason: '不合适' });
    expect([refused.status, codeOf(refused)]).toEqual([403, 'wall_moderation_outranked']);
    expect(count('SELECT COUNT(*) AS n FROM wall_actions WHERE target_id = ?', listing.id)).toBe(0);
    expect((await send(head, 'POST', `/moderation/posts/${listing.id}/approve`)).status).toBe(200);
    expect(d1.rows('SELECT status FROM wall_posts WHERE id = ?', listing.id)).toEqual([{ status: 'published' }]);
    expect(d1.rows("SELECT actor_id FROM wall_actions WHERE action = 'approve_post' AND target_id = ?", listing.id)).toEqual([{ actor_id: head.id }]);
  });

  it('lists a moderator\'s own anonymous posts in their queue where every other moderator sees them, with no actions', async () => {
    const moderator = await signIn('head_publicity');
    const peer = await signIn('secretary_general');
    const before = await created(await signIn(), { ...CRUSH, kind: 'seek', body: '找一个人' });
    const own = await created(moderator, { ...CRUSH, kind: 'seek', body: '也在找人' });
    const after = await created(await signIn(), { ...CRUSH, kind: 'seek', body: '还在找人' });
    for (const post of [before, own, after]) expect(post.status).toBe('pending');
    const published = await created(moderator, { ...CRUSH, body: '匿名的心事' });
    expect((await report(await signIn(), 'post', published.id, 'spam')).status).toBe(200);
    const queue = async (member: MemberRow, tab: WallQueueTab) => (await send<WallQueueResponse>(member, 'GET', `/moderation/queue?tab=${tab}`)).json.items;
    const mineIds = new Set([own.id, published.id]);
    for (const tab of ['pending', 'reports'] as const) {
      const mine = await queue(moderator, tab);
      const theirs = await queue(peer, tab);
      // Same items in the same order: nothing in the list tells another moderator which one is the viewer's.
      // 内容和顺序都相同：列表中没有任何东西能让其他管理员看出哪一条是查看者的。
      expect(mine.map((item) => item.post.id)).toEqual(theirs.map((item) => item.post.id));
      expect(mine.map((item) => item.access)).toEqual(theirs.map((item) => (mineIds.has(item.post.id) ? 'none' : 'all')));
      expect(theirs.every((item) => item.access === 'all')).toBe(true);
      expect(JSON.stringify(theirs)).not.toContain(moderator.id);
    }
    expect((await queue(moderator, 'pending')).map((item) => item.post.id).sort()).toEqual([before.id, own.id, after.id].sort());
    const counts = (member: MemberRow, role: Role) => loadAdminCounts(d1.db, ['pendingWallPosts', 'openWallReports'], { viewerId: member.id, viewerRole: role, now: new Date().toISOString() });
    expect(await counts(moderator, 'head_publicity')).toEqual({ pendingWallPosts: 3, openWallReports: 1 });
    expect(await counts(peer, 'secretary_general')).toEqual(await counts(moderator, 'head_publicity'));

    // Every action on their own post is refused, the clearing ones included.
    // 对自己帖子的所有操作都会被拒绝，包括通过和恢复类操作。
    for (const [path, id] of [['approve', own.id], ['reject', own.id], ['hide', published.id], ['pin', published.id]] as const) {
      const refused = await send(moderator, 'POST', `/moderation/posts/${id}/${path}`);
      expect([refused.status, codeOf(refused)], path).toEqual([403, 'wall_moderation_own']);
    }
    expect(codeOf(await send(moderator, 'POST', '/moderation/reports/dismiss', { targetType: 'post', targetId: published.id }))).toBe('wall_moderation_own');
    expect(count('SELECT COUNT(*) AS n FROM wall_actions')).toBe(0);
    expect((await send(peer, 'POST', `/moderation/posts/${own.id}/approve`)).status).toBe(200);
  });

  it('refuses a reveal on a signed post before logging anything', async () => {
    const author = await signIn();
    const president = await signIn('president');
    const listing = await created(author, MARKET);
    const refused = await send(president, 'POST', '/moderation/reveal', { targetType: 'post', targetId: listing.id, reason: '核实一下身份' });
    expect([refused.status, refused.json]).toEqual([400, { error: { code: 'wall_reveal_signed', message: '实名内容无需查看作者' } }]);
    expect(count("SELECT COUNT(*) AS n FROM wall_actions WHERE action = 'reveal_author'")).toBe(0);
    const anonymous = await created(author, { ...CRUSH, body: '匿名的' });
    const revealed = await send<WallRevealResponse>(president, 'POST', '/moderation/reveal', { targetType: 'post', targetId: anonymous.id, reason: '核实一下身份' });
    expect(revealed.json.member.id).toBe(author.id);
  });

  it('lets only who may act on a signed post lift a mute placed from it', async () => {
    const officer = await signIn('head_events');
    const peer = await signIn('head_publicity');
    const senior = await signIn('secretary_general');
    const listing = await created(officer, MARKET);
    const anonymous = await created(officer, { ...CRUSH, body: '匿名的' });
    for (const post of [listing, anonymous]) {
      expect((await send(senior, 'POST', '/moderation/mutes', { targetType: 'post', targetId: post.id, days: 7, reason: '刷屏' })).status).toBe(200);
    }
    expect(codeOf(await send(peer, 'POST', '/moderation/mutes', { targetType: 'post', targetId: listing.id, days: 7, reason: '刷屏' }))).toBe('wall_moderation_outranked');
    const liftable = async (member: MemberRow) =>
      Object.fromEntries((await send<WallMutesResponse>(member, 'GET', '/moderation/mutes')).json.mutes.map((mute) => [mute.postId, mute.canLift]));
    expect(await liftable(peer)).toEqual({ [listing.id]: false, [anonymous.id]: true });
    expect(await liftable(senior)).toEqual({ [listing.id]: true, [anonymous.id]: true });
    const mutes = (await send<WallMutesResponse>(peer, 'GET', '/moderation/mutes')).json.mutes;
    const fromListing = mutes.find((mute) => mute.postId === listing.id);
    expect(codeOf(await send(peer, 'POST', `/moderation/mutes/${fromListing?.id}/lift`))).toBe('wall_moderation_outranked');
    expect((await send(senior, 'POST', `/moderation/mutes/${fromListing?.id}/lift`)).status).toBe(200);
  });

  it('cuts excerpts and report snapshots from the title of a post that has one', async () => {
    const author = await signIn();
    const moderator = await signIn('head_publicity');
    const listing = await created(author, { ...MARKET, title: '宜家台灯', body: '' });
    expect((await report(await signIn(), 'post', listing.id, 'scam')).status).toBe(200);
    expect(d1.rows('SELECT snapshot FROM wall_reports WHERE target_id = ?', listing.id)).toEqual([{ snapshot: '宜家台灯\n' }]);
    expect((await send(moderator, 'POST', `/moderation/posts/${listing.id}/hide`, { reason: '可疑' })).status).toBe(200);
    const actions = (await send<WallActionsResponse>(moderator, 'GET', '/moderation/actions')).json.actions;
    expect(actions.find((action) => action.action === 'hide_post')?.excerpt).toBe('宜家台灯');
    const notices = (await send<WallNoticesResponse>(author, 'GET', '/notices')).json.notices;
    expect(notices.find((notice) => notice.kind === 'hidden')?.postExcerpt).toBe('宜家台灯');
  });
});

describe.skipIf(!sqlite)('moving a post', () => {
  const move = (member: MemberRow, id: string, body: Record<string, unknown>) => send(member, 'POST', `/moderation/posts/${id}/move`, body);
  const stored = (id: string) =>
    d1.rows<{ category: WallCategory; kind: WallKind; anonymous: number; title: string | null; to_line: string | null; theme: string; details: string; expires_at: string | null; resolved_at: string | null; feed_at: string | null }>(
      'SELECT category, kind, anonymous, title, to_line, theme, details, expires_at, resolved_at, feed_at FROM wall_posts WHERE id = ?',
      id,
    )[0];
  const kept = (details: WallDetails, category: WallCategory, kind: WallKind) =>
    Object.fromEntries(Object.entries(details).filter(([field]) => wallFieldsFor(category, kind).some((each) => each.field === field)));

  it('files a post under another category, keeping what it wrote and recounting the expiry, logged with the reason', async () => {
    const author = await signIn();
    const moderator = await signIn('head_publicity');
    const listing = await created(author, { ...MARKET, details: { price: 15, area: 'utm', course: 'MAT135H5' } });
    expect((await send(author, 'POST', `/posts/${listing.id}/resolve`, { resolved: true })).status).toBe(200);
    const before = stored(listing.id)!;
    const details = JSON.parse(before.details) as WallDetails;

    expect(await move(moderator, listing.id, { category: 'lost', kind: 'found', reason: '发错分类' }).then((result) => [result.status, result.json])).toEqual([200, { ok: true }]);
    const lost = stored(listing.id)!;
    expect(lost).toMatchObject({ category: 'lost', kind: 'found', anonymous: 0, title: '宜家台灯', theme: before.theme, feed_at: before.feed_at });
    expect(JSON.parse(lost.details)).toEqual(kept(details, 'lost', 'found'));
    expect(Date.parse(lost.expires_at ?? '') - Date.parse(before.feed_at ?? '')).toBe(30 * DAY);
    expect(lost.resolved_at === null).toBe(wallResolvedLabel('lost', 'found') === null);
    expect(d1.rows("SELECT actor_id, reason, excerpt, target_type, target_id FROM wall_actions WHERE action = 'move_post'")).toEqual([
      { actor_id: moderator.id, reason: '发错分类', excerpt: '宜家台灯', target_type: 'post', target_id: listing.id },
    ]);

    // Into a category that never expires, with a kind that has no resolved wording.
    // 移到永不过期的分类，且新小类没有「已解决」的说法。
    expect(wallResolvedLabel('vent', 'life')).toBeNull();
    expect((await move(moderator, listing.id, { category: 'vent', kind: 'life' })).status).toBe(200);
    expect(stored(listing.id)).toMatchObject({ category: 'vent', kind: 'life', expires_at: null, resolved_at: null, details: '{}' });
    expect(count("SELECT COUNT(*) AS n FROM wall_actions WHERE action = 'move_post' AND reason IS NULL")).toBe(1);

    // To where it already is: nothing changes and nothing is logged.
    // 移到当前所在位置：不做任何修改，也不记录。
    expect((await move(moderator, listing.id, { category: 'vent', kind: 'life', reason: '再移一次' })).status).toBe(200);
    expect(count("SELECT COUNT(*) AS n FROM wall_actions WHERE action = 'move_post'")).toBe(2);
    const seen = (await send<WallPostResponse>(author, 'GET', `/posts/${listing.id}`)).json.post;
    expect(seen).toMatchObject({ category: 'vent', kind: 'life', title: '宜家台灯' });
  });

  it('keeps an anonymous post out of a signed-only category, and a post out of one with fewer images', async () => {
    const author = await signIn();
    const moderator = await signIn('head_publicity');
    const confession = await created(author, { ...CRUSH, body: '匿名表白', to: '某人' });
    const identity = await move(moderator, confession.id, { category: 'market', kind: 'sell' });
    expect([identity.status, identity.json]).toEqual([400, { error: { code: 'wall_move_identity', message: '二手帖需要实名，匿名帖不能移过去' } }]);
    expect((await move(moderator, confession.id, { category: 'vent', kind: 'rant' })).status).toBe(200);
    expect(stored(confession.id)).toMatchObject({ category: 'vent', kind: 'rant', anonymous: 1, to_line: '某人', theme: 'plum' });

    const found = await created(author, { category: 'lost', kind: 'found', anonymous: false, title: '捡到钥匙', body: '在图书馆', details: { place: 'Library', date: '2026-10-20' }, media: [await image(author), await image(author)] });
    const media = await move(moderator, found.id, { category: 'buddy', kind: 'meal' });
    expect([media.status, codeOf(media)]).toEqual([400, 'wall_move_media']);
    expect(messageOf(media)).toMatch(/不能带图片/);
    expect(codeOf(await move(moderator, found.id, { category: 'crush', kind: 'confess' }))).toBe('wall_move_media');
    // Pending, so never on the wall yet: the move keeps its stored expiry.
    // 仍待审核，从未上墙：移动保留其已存的过期时间。
    expect(found.status).toBe('pending');
    expect((await move(moderator, found.id, { category: 'market', kind: 'free' })).status).toBe(200);
    expect(stored(found.id)).toMatchObject({ category: 'market', kind: 'free', expires_at: null, feed_at: null, details: '{}' });
    expect(count("SELECT COUNT(*) AS n FROM wall_actions WHERE action = 'move_post'")).toBe(2);
    // Neither category reviews every image, so the author's images are still held, as when they posted.
    // 两个分类都不审核所有图片，因此作者的图片仍和发帖时一样需要审核。
    expect(d1.rows('SELECT reason FROM wall_post_holds WHERE post_id = ?', found.id)).toEqual([{ reason: 'image' }]);
  });

  it('recounts a pending post\'s holds for where it goes, and logs where it went', async () => {
    const author = await signIn();
    const moderator = await signIn('head_publicity');
    const holdsOf = (id: string) => d1.rows<{ reason: string }>('SELECT reason FROM wall_post_holds WHERE post_id = ? ORDER BY reason', id).map((row) => row.reason);
    const holdReason = (id: string) => d1.rows<{ hold_reason: string | null }>('SELECT hold_reason FROM wall_posts WHERE id = ?', id)[0]?.hold_reason;
    // A signed listing may carry the poster's number; a signed 表白 may not.
    // 实名二手帖可以带发帖人的号码；实名表白不可以。
    const listing = await created(author, { ...MARKET, body: '电话 13812345678 看 example.com/x' });
    expect(listing).toMatchObject({ status: 'pending', holds: ['link'] });
    expect((await move(moderator, listing.id, { category: 'crush', kind: 'confess' })).status).toBe(200);
    expect(holdsOf(listing.id)).toEqual(['contact', 'link']);
    expect(holdReason(listing.id)).toBe('contact');
    expect((await send<WallPostResponse>(author, 'GET', `/posts/${listing.id}`)).json.post).toMatchObject({ status: 'pending', holds: ['contact', 'link'] });

    // Out of 活动, which a student's post waits on: no reason is left, but it still waits for a moderator.
    // 移出「活动」（学生的帖子在此需要审核）：不再有任何原因，但仍要等管理员处理。
    const notice = await created(author, { category: 'events', kind: 'notice', anonymous: false, title: '社团通知', body: '周五开会' });
    expect(notice).toMatchObject({ status: 'pending', holds: ['category'] });
    expect((await move(moderator, notice.id, { category: 'market', kind: 'sell' })).status).toBe(200);
    expect(holdsOf(notice.id)).toEqual([]);
    // With no reason left the legacy column is NULL, so running 0022 again adds nothing back.
    // 不剩任何原因时旧列为 NULL，因此再次运行 0022 也不会补回任何原因。
    expect(holdReason(notice.id)).toBeNull();
    expect((await send<WallPostResponse>(author, 'GET', `/posts/${notice.id}`)).json.post).toMatchObject({ status: 'pending', holds: [] });
    expect((await send(moderator, 'POST', `/moderation/posts/${notice.id}/approve`)).status).toBe(200);

    // A published post keeps its rows as they are.
    // 已发布的帖子的记录保持不变。
    const rows = d1.rows('SELECT post_id, reason FROM wall_post_holds ORDER BY post_id, reason');
    expect((await move(moderator, notice.id, { category: 'crush', kind: 'confess' })).status).toBe(200);
    expect(d1.rows('SELECT post_id, reason FROM wall_post_holds ORDER BY post_id, reason')).toEqual(rows);

    const actions = (await send<WallActionsResponse>(moderator, 'GET', '/moderation/actions')).json.actions;
    const moves = actions.filter((action) => action.action === 'move_post');
    expect(moves.map((action) => JSON.stringify([action.postId, action.move])).sort()).toEqual(
      [
        [listing.id, { from: { category: 'market', kind: 'sell' }, to: { category: 'crush', kind: 'confess' } }],
        [notice.id, { from: { category: 'events', kind: 'notice' }, to: { category: 'market', kind: 'sell' } }],
        [notice.id, { from: { category: 'market', kind: 'sell' }, to: { category: 'crush', kind: 'confess' } }],
      ]
        .map((entry) => JSON.stringify(entry))
        .sort(),
    );
    expect(actions.filter((action) => action.action !== 'move_post').map((action) => action.move)).toEqual([null]);
  });

  it('checks the moderation decision first, then the category and kind', async () => {
    const officer = await signIn('head_events');
    const student = await signIn();
    const peer = await signIn('head_publicity');
    const senior = await signIn('secretary_general');
    const listing = await created(officer, MARKET);
    const own = await created(peer, MARKET);
    expect(codeOf(await move(student, listing.id, { category: 'market', kind: 'buy' }))).toBe('wall_forbidden');
    expect(codeOf(await move(peer, listing.id, { category: 'gossip', kind: 'buy' }))).toBe('wall_moderation_outranked');
    expect(codeOf(await move(peer, own.id, { category: 'market', kind: 'buy' }))).toBe('wall_moderation_own');
    expect((await move(peer, 'wps_missing', { category: 'market', kind: 'buy' })).status).toBe(404);
    expect(codeOf(await move(senior, listing.id, { category: 'gossip', kind: 'buy' }))).toBe('wall_category_invalid');
    expect(codeOf(await move(senior, listing.id, { category: 'market', kind: 'lost' }))).toBe('wall_kind_invalid');
    expect(codeOf(await move(senior, listing.id, { category: 'market', kind: 'buy', reason: '字'.repeat(201) }))).toBe('wall_reason_too_long');
    expect((await move(senior, listing.id, { category: 'market', kind: 'buy' })).status).toBe(200);
    expect(stored(listing.id)).toMatchObject({ category: 'market', kind: 'buy' });
    expect((await send(officer, 'DELETE', `/posts/${listing.id}`)).status).toBe(200);
    expect((await move(senior, listing.id, { category: 'market', kind: 'free' })).status).toBe(404);
  });
});
