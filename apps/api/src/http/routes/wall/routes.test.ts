import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  canModerateWall,
  decideWallModeration,
  ROLES,
  roleTitle,
  WALL_DAILY_POSTS,
  WALL_DAILY_REPORTS,
  WALL_DAILY_REVEALS,
  type CreateWallCommentResponse,
  type CreateWallPostResponse,
  type Role,
  type WallActionsResponse,
  type WallFeedResponse,
  type WallMineResponse,
  type WallMutesResponse,
  type WallNoticesResponse,
  type WallPostResponse,
  type WallQueueResponse,
  type WallRevealResponse,
} from '@utmmsc/shared';
import type { Env } from '../../../env';
import { loadAdminCounts } from '../../../infrastructure/d1/admin-summary';
import { findMemberById, viewedRole, type MemberRow } from '../../../infrastructure/d1/members';
import { createSqliteD1, sqlite, type SqliteD1 } from '../../../infrastructure/d1/testing/sqlite-d1';
import { insertWallReport } from '../../../infrastructure/d1/wall-interactions';
import { findWallTarget } from '../../../infrastructure/d1/wall-moderation';
import { notifyWallEvent, type WallPushEvent } from '../../../infrastructure/push/wall';
import { createApp } from '../../app';
import { dayAgo } from './common';
import { wallRoutes } from './index';

/** Members the stand-in session knows, by the id sent in x-member. */
/** 替身会话认识的成员，按 x-member 中的 id 查找。 */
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
vi.mock('../../../infrastructure/push/wall', () => ({ notifyWallEvent: vi.fn() }));

/** Every route of the spec's route table, as Hono lists them under /wall. */
/** 规格中接口表的每一个接口，按 Hono 在 /wall 下列出的写法。 */
const TABLE = [
  'GET /posts',
  'POST /posts',
  'GET /posts/mine',
  'GET /posts/:id',
  'DELETE /posts/:id',
  'POST /posts/:id/resolve',
  'POST /posts/:id/bump',
  'GET /search',
  'POST /media',
  'POST /posts/:id/like',
  'POST /posts/:id/comments',
  'DELETE /comments/:id',
  'POST /reports',
  'GET /notices',
  'POST /notices/read',
  'GET /badge',
  'GET /moderation/queue',
  'POST /moderation/posts/:id/approve',
  'POST /moderation/posts/:id/reject',
  'POST /moderation/posts/:id/hide',
  'POST /moderation/posts/:id/restore',
  'POST /moderation/posts/:id/pin',
  'POST /moderation/posts/:id/unpin',
  'POST /moderation/posts/:id/move',
  'POST /moderation/comments/:id/hide',
  'POST /moderation/comments/:id/restore',
  'POST /moderation/reports/dismiss',
  'GET /moderation/mutes',
  'POST /moderation/mutes',
  'POST /moderation/mutes/:id/lift',
  'POST /moderation/reveal',
  'GET /moderation/actions',
  'GET /moderation/settings',
  'POST /moderation/settings',
];

/** Handlers registered for real requests; middleware added with use() is listed as ALL. */
/** 为实际请求注册的处理器；use() 添加的中间件列为 ALL。 */
const handlers = wallRoutes.routes.filter((route) => route.method !== 'ALL');
const registered = [...new Set(handlers.map((route) => `${route.method} ${route.path}`))];

function patternOf(path: string): RegExp {
  const parts = path.split('/').map((part) => (part.startsWith(':') ? '[^/]+' : part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  return new RegExp(`^${parts.join('/')}$`);
}

const paramCount = (path: string) => path.split('/').filter((part) => part.startsWith(':')).length;

describe('wall routes table', () => {
  it('registers every route of the spec and nothing else', () => {
    expect([...registered].sort()).toEqual([...TABLE].sort());
  });

  it('has no PUT, which CORS does not allow, and no bare /:id at the root', () => {
    expect(wallRoutes.routes.some((route) => route.method === 'PUT')).toBe(false);
    for (const route of handlers) expect(route.path).not.toMatch(/^\/:[^/]+$/);
  });

  it('never lets a parameter route shadow a more specific one', () => {
    const order = handlers.map((route) => `${route.method} ${route.path}`);
    for (const a of registered) {
      for (const b of registered) {
        if (a === b) continue;
        const [methodA, pathA = ''] = a.split(' ');
        const [methodB, pathB = ''] = b.split(' ');
        if (methodA !== methodB) continue;
        const sampleB = pathB.replace(/:[^/]+/g, 'x1');
        if (!patternOf(pathA).test(sampleB)) continue;
        // a can answer b's requests, so the more specific b must come first.
        // a 能匹配 b 的请求，因此更具体的 b 必须排在前面。
        expect(paramCount(pathB)).toBeLessThan(paramCount(pathA));
        expect(order.indexOf(b)).toBeLessThan(order.indexOf(a));
      }
    }
  });

  it('puts the session first, the officer check before moderation, and a limiter before each handler', () => {
    expect(wallRoutes.routes[0]).toMatchObject({ method: 'ALL', path: '/*' });
    expect(wallRoutes.routes.some((route) => route.method === 'ALL' && route.path === '/moderation/*')).toBe(true);
    for (const route of TABLE) {
      expect(handlers.filter((handler) => `${handler.method} ${handler.path}` === route).length, route).toBeGreaterThanOrEqual(2);
    }
  });

  it('is mounted at /wall', () => {
    const paths = createApp().routes.map((route) => `${route.method} ${route.path}`);
    for (const route of TABLE) {
      const [method, path] = route.split(' ');
      expect(paths).toContain(`${method} /wall${path}`);
    }
  });
});

let d1: SqliteD1;
let seq = 0;
const pushes: WallPushEvent[] = [];

const BASE = 'https://example.test/UTMMSC/';

/** A member in the database and the stand-in session, with a fresh id so per-member limits never leak between tests. */
/** 写入数据库和替身会话的成员，使用新 id，按成员的频率限制因此不会在测试之间相互影响。 */
async function signIn(
  role: Role = 'student',
  over: { id?: string; name?: string; email?: string; acting?: Role | null; status?: string; avatarKey?: string } = {},
): Promise<MemberRow> {
  seq += 1;
  const id = over.id ?? `mem_wall_${seq}`;
  d1.rows(
    `INSERT INTO members (id, email, display_name, password_hash, status, role, enrollment_status, graduation_year, created_at, updated_at, acting_role, avatar_key)
     VALUES (?, ?, ?, 'x', ?, ?, 'student', 2026, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', ?, ?)`,
    id,
    over.email ?? `wall${seq}@mail.utoronto.ca`,
    over.name ?? `成员${seq}`,
    over.status ?? 'active',
    role,
    over.acting ?? null,
    over.avatarKey ?? null,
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
}

/** One request, waiting for everything it handed to waitUntil before returning. */
/** 发出一个请求，并在返回前等待它交给 waitUntil 的全部任务完成。 */
async function send<T = Record<string, unknown>>(member: MemberRow | null, method: string, path: string, body?: unknown, db: SqliteD1 = d1): Promise<Sent<T>> {
  const pending: Promise<unknown>[] = [];
  const ctx = { waitUntil: (promise: Promise<unknown>) => pending.push(promise), passThroughOnException: () => undefined } as unknown as ExecutionContext;
  const headers: Record<string, string> = {};
  if (member) headers['x-member'] = member.id;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const requestEnv = { DB: db.db, SESSION_SECRET: 'test-secret', APP_BASE_URL: BASE } as unknown as Env;
  const response = await wallRoutes.request(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }, requestEnv, ctx);
  await Promise.all(pending);
  const text = await response.text();
  return { status: response.status, json: (text ? JSON.parse(text) : {}) as T, text };
}

const codeOf = (result: Sent<unknown>) => ((result.json as { error?: { code?: string } }).error ?? {}).code;
let clientSeq = 0;
const cid = () => `cid_wall_${(clientSeq += 1).toString().padStart(6, '0')}`;

/** The fields of an anonymous 表白 · 表白, the kind every post was before v2. */
/** 匿名的「表白 · 表白」帖子的字段，也就是 v2 之前所有帖子的类型。 */
const CRUSH = { category: 'crush', kind: 'confess', anonymous: true } as const;

async function publish(member: MemberRow, body = '喜欢你很久了', extra: Record<string, unknown> = {}) {
  const result = await send<CreateWallPostResponse>(member, 'POST', '/posts', { ...CRUSH, clientId: cid(), body, theme: 'plum', ...extra });
  if (result.status !== 201) throw new Error(`publish failed: ${result.text}`);
  return result.json.post;
}

async function commentOn(member: MemberRow, postId: string, body = '加油', anonymous = true, extra: Record<string, unknown> = {}) {
  return send<CreateWallCommentResponse>(member, 'POST', `/posts/${postId}/comments`, { clientId: cid(), body, anonymous, ...extra });
}

const count = (sql: string, ...params: unknown[]) => Number(d1.rows<{ n: number }>(sql, ...params)[0]?.n ?? 0);

beforeEach(() => {
  if (sqlite) d1 = createSqliteD1();
  pushes.length = 0;
  vi.mocked(notifyWallEvent).mockReset();
  vi.mocked(notifyWallEvent).mockImplementation(async (_env, event) => {
    pushes.push(event);
    return { devices: 0, sent: 0, failed: 0, recipients: 0 };
  });
});

afterEach(() => {
  if (sqlite) d1.close();
});

describe.skipIf(!sqlite)('session and schema', () => {
  it('answers 401 without a session', async () => {
    expect((await send(null, 'GET', '/posts')).status).toBe(401);
  });

  it('answers 503 wall_unavailable before migration 0020', async () => {
    const member = await signIn();
    const old = createSqliteD1({ migrate: false });
    try {
      old.migrate({ to: 19 });
      const result = await send(member, 'GET', '/posts', undefined, old);
      expect(result.status).toBe(503);
      expect(result.json).toEqual({ error: { code: 'wall_unavailable', message: '表白墙暂时不可用' } });
    } finally {
      old.close();
    }
  });
});

describe.skipIf(!sqlite)('posting', () => {
  it('publishes onto the wall with the author as alias 0, and returns the first post on a retry', async () => {
    const author = await signIn();
    const clientId = cid();
    const first = await send<CreateWallPostResponse>(author, 'POST', '/posts', { ...CRUSH, clientId, body: ' 喜欢你 ', to: '三楼的你', theme: 'sage' });
    expect(first.status).toBe(201);
    expect(first.json.post).toMatchObject({ body: '喜欢你', to: '三楼的你', theme: 'sage', status: 'published', isMine: true, clientId, canDelete: true, canReport: false });
    expect(d1.rows('SELECT member_id, alias FROM wall_aliases WHERE post_id = ?', first.json.post.id)).toEqual([{ member_id: author.id, alias: 0 }]);
    const again = await send<CreateWallPostResponse>(author, 'POST', '/posts', { ...CRUSH, clientId, body: '别的', theme: 'plum' });
    expect(again.status).toBe(200);
    expect(again.json.post.id).toBe(first.json.post.id);
    expect(count('SELECT count(*) AS n FROM wall_posts')).toBe(1);
  });

  it('holds a post with contact details for a moderator, and every post while 发布前审核 is on', async () => {
    const author = await signIn();
    const held = await publish(author, '加我微信 abc_12345');
    expect(held).toMatchObject({ status: 'pending', holds: ['contact'] });
    d1.rows("INSERT INTO wall_settings (key, value, updated_at) VALUES ('review_mode', 'all', '2026-01-01T00:00:00.000Z')");
    expect(await publish(author, '普通的表白')).toMatchObject({ status: 'pending', holds: ['review'] });
    expect(await publish(author, '电话 13812345678')).toMatchObject({ status: 'pending', holds: ['contact', 'review'] });
    const other = await signIn();
    const feed = await send<WallFeedResponse>(other, 'GET', '/posts');
    expect(feed.json.posts).toEqual([]);
    expect(feed.json.viewer.reviewMode).toBe('all');
  });

  it('refuses a muted member with 403, but still replays a retry', async () => {
    const author = await signIn();
    const clientId = cid();
    expect((await send(author, 'POST', '/posts', { ...CRUSH, clientId, body: '第一条', theme: 'plum' })).status).toBe(201);
    d1.rows(
      "INSERT INTO wall_mutes (id, member_id, target_type, target_id, post_id, excerpt, until, reason, created_at) VALUES ('wmu_x', ?, 'post', 'x', 'x', 'x', NULL, '骚扰', '2026-01-01T00:00:00.000Z')",
      author.id,
    );
    const refused = await send(author, 'POST', '/posts', { ...CRUSH, clientId: cid(), body: '第二条', theme: 'plum' });
    expect(refused.status).toBe(403);
    expect(refused.json).toEqual({ error: { code: 'wall_muted', message: '你已被禁言，暂时不能发帖、评论或心动' } });
    expect((await send(author, 'POST', '/posts', { ...CRUSH, clientId, body: '第一条', theme: 'plum' })).status).toBe(200);
    const feed = await send<WallFeedResponse>(author, 'GET', '/posts');
    expect(feed.json.viewer).toMatchObject({ mutedUntil: 'forever', muteReason: '骚扰' });
    expect(feed.json.posts[0]?.canInteract).toBe(false);
  });

  it('caps posts at WALL_DAILY_POSTS in 24 hours, deleted ones included', async () => {
    const author = await signIn();
    const first = await publish(author, '会删掉的');
    expect((await send(author, 'DELETE', `/posts/${first.id}`)).status).toBe(200);
    for (let i = 1; i < WALL_DAILY_POSTS; i += 1) await publish(author, `第 ${i} 条`);
    const capped = await send(author, 'POST', '/posts', { ...CRUSH, clientId: cid(), body: '再来一条', theme: 'plum' });
    expect(capped.status).toBe(429);
    expect(codeOf(capped)).toBe('wall_daily_limit');
    expect((await send<WallFeedResponse>(author, 'GET', '/posts')).json.viewer.postsLeft).toBe(0);
  });

  it('refuses bad input with the table codes', async () => {
    const author = await signIn();
    const theme = await send(author, 'POST', '/posts', { ...CRUSH, clientId: cid(), body: '你好', theme: 'gold' });
    expect([theme.status, codeOf(theme)]).toEqual([400, 'wall_theme_invalid']);
    const empty = await send(author, 'POST', '/posts', { ...CRUSH, clientId: cid(), body: '  ', theme: 'plum' });
    expect([empty.status, codeOf(empty)]).toEqual([400, 'wall_text_empty']);
    const long = await send(author, 'POST', '/posts', { ...CRUSH, clientId: cid(), body: '字'.repeat(1001), theme: 'plum' });
    expect([long.status, codeOf(long)]).toEqual([400, 'wall_text_too_long']);
    const to = await send(author, 'POST', '/posts', { ...CRUSH, clientId: cid(), body: '你好', to: '人'.repeat(25), theme: 'plum' });
    expect([to.status, codeOf(to)]).toEqual([400, 'wall_to_too_long']);
  });
});

describe.skipIf(!sqlite)('visibility', () => {
  it('answers the same 404 for pending, hidden, rejected, deleted and missing posts', async () => {
    const author = await signIn();
    const reader = await signIn();
    const pending = await publish(author, '电话 13812345678');
    const hidden = await publish(author, '会被隐藏');
    const rejected = await publish(author, '会被拒绝');
    const deleted = await publish(author, '会被删除');
    d1.rows("UPDATE wall_posts SET status = 'hidden', moderated_at = '2026-01-01T00:00:00.000Z' WHERE id = ?", hidden.id);
    d1.rows("UPDATE wall_posts SET status = 'rejected', moderated_at = '2026-01-01T00:00:00.000Z' WHERE id = ?", rejected.id);
    d1.rows("UPDATE wall_posts SET deleted_at = '2026-01-01T00:00:00.000Z' WHERE id = ?", deleted.id);
    const answers = await Promise.all([pending.id, hidden.id, rejected.id, deleted.id, 'wps_missing'].map((id) => send(reader, 'GET', `/posts/${id}`)));
    for (const answer of answers) {
      expect(answer.status).toBe(404);
      expect(answer.text).toBe(answers[0]?.text);
    }
    expect(answers[0]?.json).toEqual({ error: { code: 'wall_post_not_found', message: '这条帖子不存在或已被隐藏' } });
    // The author still opens their own, deleted excepted; a moderator opens any status.
    // 作者仍能打开自己的帖子（已删除的除外）；管理员可以打开任何状态的帖子。
    for (const id of [pending.id, hidden.id, rejected.id]) expect((await send(author, 'GET', `/posts/${id}`)).status).toBe(200);
    expect((await send(author, 'GET', `/posts/${deleted.id}`)).status).toBe(404);
    const moderator = await signIn('head_publicity');
    expect((await send<WallPostResponse>(moderator, 'GET', `/posts/${pending.id}`)).json.post).toMatchObject({ status: 'pending', holds: ['contact'], canModerate: true });
    expect((await send(moderator, 'GET', `/posts/${deleted.id}`)).status).toBe(404);
    const mine = await send<WallMineResponse>(author, 'GET', '/posts/mine');
    expect(mine.json.posts.map((post) => post.id).sort()).toEqual([pending.id, hidden.id, rejected.id].sort());
  });

  it('pins at most three posts on the first page of 最新 only, newest pin first, and pages the rest', async () => {
    const author = await signIn();
    const reader = await signIn();
    const posts = [];
    for (let i = 0; i < 4; i += 1) posts.push(await publish(author, `表白 ${i}`));
    d1.rows("UPDATE wall_posts SET pinned_at = '2026-01-02T00:00:00.000Z' WHERE id = ?", posts[0]?.id);
    d1.rows("UPDATE wall_posts SET pinned_at = '2026-01-03T00:00:00.000Z' WHERE id = ?", posts[1]?.id);
    const feed = await send<WallFeedResponse>(reader, 'GET', '/posts');
    expect(feed.json.pinned.map((post) => post.id)).toEqual([posts[1]?.id, posts[0]?.id]);
    expect(feed.json.posts.map((post) => post.id).sort()).toEqual([posts[2]?.id, posts[3]?.id].sort());
    expect(feed.json.nextCursor).toBeNull();
    const hot = await send<WallFeedResponse>(reader, 'GET', '/posts?sort=hot');
    expect(hot.json.pinned).toEqual([]);
    expect(hot.json.posts).toHaveLength(4);
    expect((await send(reader, 'GET', '/posts?sort=new')).status).toBe(400);
    expect(codeOf(await send(reader, 'GET', '/posts?cursor=nope'))).toBe('wall_invalid_cursor');
  });

  it('orders 热门 by likes and comments', async () => {
    const author = await signIn();
    const reader = await signIn();
    const quiet = await publish(author, '安静的');
    const loved = await publish(author, '受欢迎的');
    await send(reader, 'POST', `/posts/${loved.id}/like`, { liked: true });
    await commentOn(reader, loved.id);
    const hot = await send<WallFeedResponse>(reader, 'GET', '/posts?sort=hot');
    expect(hot.json.posts.map((post) => post.id)).toEqual([loved.id, quiet.id]);
  });
});

describe.skipIf(!sqlite)('aliases and comments', () => {
  it('keeps one alias per member and post, forces 楼主 on the author and shows signed comments by name', async () => {
    const author = await signIn();
    const b = await signIn();
    const c = await signIn();
    const signer = await signIn('president', { name: '主席本人' });
    const post = await publish(author);
    const first = await commentOn(b, post.id, '第一');
    expect(first.status).toBe(201);
    expect(first.json.comment.voice).toEqual({ kind: 'anonymous', alias: 1 });
    expect((await commentOn(c, post.id, '第二')).json.comment.voice).toEqual({ kind: 'anonymous', alias: 2 });
    expect((await commentOn(b, post.id, '第三')).json.comment.voice).toEqual({ kind: 'anonymous', alias: 1 });
    const own = await commentOn(author, post.id, '谢谢大家', false);
    expect(own.json.comment.voice).toEqual({ kind: 'anonymous', alias: 0 });
    expect(d1.rows('SELECT anonymous, alias FROM wall_comments WHERE id = ?', own.json.comment.id)).toEqual([{ anonymous: 1, alias: 0 }]);
    const signed = await commentOn(signer, post.id, '实名支持', false, { replyToCommentId: first.json.comment.id });
    expect(signed.json.comment.voice).toEqual({
      kind: 'signed',
      person: { id: signer.id, displayName: '主席本人', avatarKey: null, role: 'president', title: roleTitle('president') },
    });
    expect(signed.json.comment.replyTo).toEqual({ kind: 'anonymous', alias: 1 });
    expect(signed.json.commentCount).toBe(5);
    const detail = await send<WallPostResponse>(c, 'GET', `/posts/${post.id}`);
    // Comments written in the same millisecond tie on time, so they are compared by body rather than position.
    // 同一毫秒内写的评论时间相同，因此按内容而不是位置比较。
    const seen = Object.fromEntries(detail.json.comments.map((comment) => [comment.body, [comment.voice.kind === 'anonymous' ? comment.voice.alias : 'signed', comment.isMine]]));
    expect(seen).toEqual({ 第一: [1, false], 第二: [2, true], 第三: [1, false], 谢谢大家: [0, false], 实名支持: ['signed', false] });
  });

  it('refuses contact details, a reply elsewhere, a clientId reused on another post, and a pending post', async () => {
    const author = await signIn();
    const b = await signIn();
    const post = await publish(author);
    const other = await publish(author, '另一条');
    const contact = await commentOn(b, post.id, '加我 vx: abc_12345');
    expect([contact.status, codeOf(contact)]).toEqual([400, 'wall_comment_contact']);
    const there = await commentOn(b, other.id, '别处的');
    const reply = await commentOn(b, post.id, '回复', true, { replyToCommentId: there.json.comment.id });
    expect([reply.status, codeOf(reply)]).toEqual([400, 'wall_reply_invalid']);
    const clientId = cid();
    expect((await send(b, 'POST', `/posts/${post.id}/comments`, { clientId, body: '一', anonymous: true })).status).toBe(201);
    expect((await send(b, 'POST', `/posts/${post.id}/comments`, { clientId, body: '一', anonymous: true })).status).toBe(200);
    expect(codeOf(await send(b, 'POST', `/posts/${other.id}/comments`, { clientId, body: '一', anonymous: true }))).toBe('wall_client_id_conflict');
    const held = await publish(author, '电话 13812345678');
    const moderator = await signIn('head_publicity');
    expect(codeOf(await commentOn(moderator, held.id))).toBe('wall_not_published');
  });

  it('lets the comment author or the post author delete, recounting and dropping the notices', async () => {
    const author = await signIn();
    const b = await signIn();
    const c = await signIn();
    const post = await publish(author);
    const first = await commentOn(b, post.id, '一');
    const second = await commentOn(b, post.id, '二');
    expect(count("SELECT count(*) AS n FROM wall_notices WHERE kind = 'comment'")).toBe(2);
    expect(codeOf(await send(c, 'DELETE', `/comments/${first.json.comment.id}`))).toBe('wall_forbidden');
    expect((await send(b, 'DELETE', `/comments/${first.json.comment.id}`)).json).toEqual({ ok: true, commentCount: 1 });
    expect((await send(author, 'DELETE', `/comments/${second.json.comment.id}`)).json).toEqual({ ok: true, commentCount: 0 });
    expect(count("SELECT count(*) AS n FROM wall_notices WHERE kind = 'comment'")).toBe(0);
    expect((await send(b, 'DELETE', `/comments/${first.json.comment.id}`)).status).toBe(404);
    expect((await send<WallPostResponse>(c, 'GET', `/posts/${post.id}`)).json.comments).toEqual([]);
  });

  it('counts only the comments shown, following a signer whose account is disabled and restored', async () => {
    const author = await signIn();
    const signer = await signIn('student', { name: '会被停用的人' });
    const anon = await signIn();
    const reader = await signIn();
    const quiet = await publish(author, '只有一条匿名评论');
    const post = await publish(author, '有实名评论的');
    await commentOn(signer, post.id, '实名一', false);
    await commentOn(signer, post.id, '实名二', false);
    await commentOn(anon, quiet.id, '匿名的');
    d1.rows("UPDATE members SET status = 'disabled' WHERE id = ?", signer.id);
    const created = await commentOn(anon, post.id, '匿名的');
    expect(created.json.commentCount).toBe(1);
    const counts = async () => {
      const detail = await send<WallPostResponse>(reader, 'GET', `/posts/${post.id}`);
      const latest = await send<WallFeedResponse>(reader, 'GET', '/posts');
      const hot = await send<WallFeedResponse>(reader, 'GET', '/posts?sort=hot');
      const card = (feed: WallFeedResponse) => feed.posts.find((item) => item.id === post.id)?.commentCount;
      return { shown: detail.json.comments.length, detail: detail.json.post.commentCount, latest: card(latest.json), hot: card(hot.json) };
    };
    expect(await counts()).toEqual({ shown: 1, detail: 1, latest: 1, hot: 1 });
    d1.rows("UPDATE members SET status = 'active' WHERE id = ?", signer.id);
    expect(await counts()).toEqual({ shown: 3, detail: 3, latest: 3, hot: 3 });
    d1.rows("UPDATE members SET status = 'disabled' WHERE id = ?", signer.id);
    expect((await send(anon, 'DELETE', `/comments/${created.json.comment.id}`)).json).toEqual({ ok: true, commentCount: 0 });
    // Only the disabled signer's two comments are left on it, and they do not lift it above a post with one shown comment.
    // 它上面只剩已停用署名者的两条评论，这些评论不会让它排在有一条可见评论的帖子之前。
    expect((await send<WallFeedResponse>(reader, 'GET', '/posts?sort=hot')).json.posts.map((item) => item.id)).toEqual([quiet.id, post.id]);
  });

  it('pushes comments and replies to the right members, 有人 for anonymous ones', async () => {
    const author = await signIn();
    const b = await signIn();
    const c = await signIn('student', { name: '实名同学' });
    const post = await publish(author);
    const first = await commentOn(b, post.id, '一');
    await commentOn(c, post.id, '二', false, { replyToCommentId: first.json.comment.id });
    expect(pushes).toEqual([
      { type: 'comment', postId: post.id, commentId: first.json.comment.id, signedName: null, text: '一', notices: [{ recipientId: author.id, kind: 'comment' }] },
      {
        type: 'comment',
        postId: post.id,
        commentId: expect.any(String),
        signedName: '实名同学',
        text: '二',
        notices: [
          { recipientId: b.id, kind: 'reply' },
          { recipientId: author.id, kind: 'comment' },
        ],
      },
    ]);
  });
});

describe.skipIf(!sqlite)('likes', () => {
  it('sets 心动 idempotently and tells the author once, never who liked', async () => {
    const author = await signIn();
    const fan = await signIn();
    const post = await publish(author);
    expect((await send(fan, 'POST', `/posts/${post.id}/like`, { liked: true })).json).toEqual({ likedByMe: true, likeCount: 1 });
    expect((await send(fan, 'POST', `/posts/${post.id}/like`, { liked: true })).json).toEqual({ likedByMe: true, likeCount: 1 });
    expect((await send(fan, 'POST', `/posts/${post.id}/like`, { liked: false })).json).toEqual({ likedByMe: false, likeCount: 0 });
    await send(fan, 'POST', `/posts/${post.id}/like`, { liked: true });
    expect(count("SELECT count(*) AS n FROM wall_notices WHERE kind = 'like'")).toBe(1);
    await send(author, 'POST', `/posts/${post.id}/like`, { liked: true });
    expect(count("SELECT count(*) AS n FROM wall_notices WHERE kind = 'like'")).toBe(1);
    const notices = await send<WallNoticesResponse>(author, 'GET', '/notices');
    expect(notices.json.notices).toEqual([expect.objectContaining({ kind: 'like', actor: null, text: null, postId: post.id })]);
    expect(notices.text).not.toContain(fan.id);
    expect(pushes).toEqual([]);
  });

  it('refuses a pending post with 409 and a muted member with 403', async () => {
    const author = await signIn();
    const fan = await signIn();
    const held = await publish(author, '电话 13812345678');
    const moderator = await signIn('head_publicity');
    expect(codeOf(await send(moderator, 'POST', `/posts/${held.id}/like`, { liked: true }))).toBe('wall_not_published');
    expect(codeOf(await send(fan, 'POST', `/posts/${held.id}/like`, { liked: true }))).toBe('wall_post_not_found');
    const post = await publish(author);
    d1.rows(
      "INSERT INTO wall_mutes (id, member_id, target_type, target_id, post_id, excerpt, until, reason, created_at) VALUES ('wmu_f', ?, 'post', 'x', 'x', 'x', '2999-01-01T00:00:00.000Z', '骚扰', '2026-01-01T00:00:00.000Z')",
      fan.id,
    );
    expect(codeOf(await send(fan, 'POST', `/posts/${post.id}/like`, { liked: true }))).toBe('wall_muted');
    expect(codeOf(await commentOn(fan, post.id))).toBe('wall_muted');
  });
});

/** The item as the report route reads it before its write. */
/** 投诉接口在写入之前读取到的内容。 */
async function targetOf(targetType: 'post' | 'comment', targetId: string) {
  const target = await findWallTarget(d1.db, targetType, targetId);
  if (!target) throw new Error(`no ${targetType} ${targetId}`);
  return target;
}

/** Files a report as a fresh member. */
/** 以一位新成员的身份提交投诉。 */
async function reportAs(targetType: 'post' | 'comment', targetId: string, member?: MemberRow) {
  return send(member ?? (await signIn()), 'POST', '/reports', { targetType, targetId, reason: 'harassment' });
}

describe.skipIf(!sqlite)('reports', () => {
  it('hides a post at the third distinct report, once, and a dismiss restores it', async () => {
    const author = await signIn();
    const post = await publish(author);
    const first = await signIn();
    expect((await reportAs('post', post.id, first)).json).toEqual({ ok: true });
    expect((await reportAs('post', post.id, first)).json).toEqual({ ok: true });
    expect(count('SELECT count(*) AS n FROM wall_reports')).toBe(1);
    await reportAs('post', post.id);
    expect(d1.rows('SELECT status FROM wall_posts WHERE id = ?', post.id)).toEqual([{ status: 'published' }]);
    await reportAs('post', post.id);
    // Nobody decided anything, so no reason is stored anywhere: the item, the notice and the log say auto instead.
    // 没有任何人做出决定，因此任何地方都不保存理由：内容、消息和记录改为标明是自动的。
    expect(d1.rows('SELECT status, auto_hidden, moderation_reason FROM wall_posts WHERE id = ?', post.id)).toEqual([{ status: 'hidden', auto_hidden: 1, moderation_reason: null }]);
    expect(d1.rows("SELECT actor_id, action, target_id, reason FROM wall_actions WHERE action = 'auto_hide'")).toEqual([
      { actor_id: null, action: 'auto_hide', target_id: post.id, reason: null },
    ]);
    expect(d1.rows("SELECT recipient_id, text, auto_hidden FROM wall_notices WHERE kind = 'hidden'")).toEqual([{ recipient_id: author.id, text: null, auto_hidden: 1 }]);
    const told = await send<WallNoticesResponse>(author, 'GET', '/notices');
    expect(told.json.notices.find((notice) => notice.kind === 'hidden')).toMatchObject({ actor: null, text: null, auto: true, postId: post.id });
    const mine = await send<WallMineResponse>(author, 'GET', '/posts/mine');
    expect(mine.json.posts[0]?.moderation).toEqual({ at: expect.any(String), reason: null, auto: true });
    const late = await reportAs('post', post.id);
    expect(codeOf(late)).toBe('wall_post_not_found');
    expect(count("SELECT count(*) AS n FROM wall_actions WHERE action = 'auto_hide'")).toBe(1);
    expect((await send(first, 'GET', `/posts/${post.id}`)).status).toBe(404);

    const moderator = await signIn('head_publicity');
    const queue = await send<WallQueueResponse>(moderator, 'GET', '/moderation/queue?tab=reports');
    expect(queue.json.items).toEqual([
      expect.objectContaining({ targetType: 'post', status: 'hidden', autoHidden: true, hiddenReason: null, reports: expect.objectContaining({ count: 3, reasons: { harassment: 3 } }) }),
    ]);
    const log = await send<WallActionsResponse>(moderator, 'GET', '/moderation/actions');
    expect(log.json.actions).toEqual([expect.objectContaining({ action: 'auto_hide', actor: null, reason: null, targetId: post.id })]);
    expect((await send(moderator, 'POST', '/moderation/reports/dismiss', { targetType: 'post', targetId: post.id })).json).toEqual({ ok: true });
    expect(d1.rows('SELECT status, auto_hidden FROM wall_posts WHERE id = ?', post.id)).toEqual([{ status: 'published', auto_hidden: 0 }]);
    expect(count("SELECT count(*) AS n FROM wall_reports WHERE status = 'dismissed'")).toBe(3);
    expect(count("SELECT count(*) AS n FROM wall_notices WHERE kind = 'restored' AND recipient_id = ?", author.id)).toBe(1);
    expect(count("SELECT count(*) AS n FROM wall_actions WHERE action = 'dismiss_reports'")).toBe(1);
    expect((await send<WallQueueResponse>(moderator, 'GET', '/moderation/queue?tab=reports')).json.items).toEqual([]);
  });

  it('hides a comment at the third report and leaves it out of the count', async () => {
    const author = await signIn();
    const writer = await signIn();
    const post = await publish(author);
    const comment = await commentOn(writer, post.id, '难听的话');
    for (let i = 0; i < 3; i += 1) await reportAs('comment', comment.json.comment.id);
    expect(d1.rows('SELECT auto_hidden, hidden_reason FROM wall_comments WHERE hidden_at IS NOT NULL')).toEqual([{ auto_hidden: 1, hidden_reason: null }]);
    expect(d1.rows("SELECT recipient_id, comment_id, text, auto_hidden FROM wall_notices WHERE kind = 'hidden'")).toEqual([
      { recipient_id: writer.id, comment_id: comment.json.comment.id, text: null, auto_hidden: 1 },
    ]);
    const own = await send<WallPostResponse>(writer, 'GET', `/posts/${post.id}`);
    expect(own.json.comments[0]?.hidden).toEqual({ at: expect.any(String), reason: null, auto: true });
    expect(own.json.post.commentCount).toBe(0);
    expect((await send<WallPostResponse>(await signIn(), 'GET', `/posts/${post.id}`)).json.comments).toEqual([]);
    const moderator = await signIn('head_publicity');
    const queue = await send<WallQueueResponse>(moderator, 'GET', '/moderation/queue?tab=hidden');
    expect(queue.json.items).toEqual([
      expect.objectContaining({ targetType: 'comment', status: 'hidden', autoHidden: true, hiddenReason: null, comment: expect.objectContaining({ hidden: { at: expect.any(String), reason: null, auto: true } }) }),
    ]);
  });

  it('lets a moderator hide replace an automatic one: their reason shows and auto goes away', async () => {
    const author = await signIn();
    const writer = await signIn();
    const moderator = await signIn('head_publicity');
    const post = await publish(author);
    const comment = await commentOn(writer, post.id, '难听的话');
    // The comment first: once its post is hidden, nobody can report the comment any more.
    // 先投诉评论：帖子被隐藏后，就没有人能再投诉这条评论了。
    for (let i = 0; i < 3; i += 1) await reportAs('comment', comment.json.comment.id);
    for (let i = 0; i < 3; i += 1) await reportAs('post', post.id);
    expect(count("SELECT count(*) AS n FROM wall_actions WHERE action = 'auto_hide'")).toBe(2);
    expect((await send(moderator, 'POST', `/moderation/posts/${post.id}/hide`, { reason: '确实不合适' })).json).toEqual({ ok: true });
    expect((await send(moderator, 'POST', `/moderation/comments/${comment.json.comment.id}/hide`, { reason: '人身攻击' })).json).toEqual({ ok: true });
    const mine = await send<WallMineResponse>(author, 'GET', '/posts/mine');
    expect(mine.json.posts[0]?.moderation).toEqual({ at: expect.any(String), reason: '确实不合适' });
    const hidden = await send<WallQueueResponse>(moderator, 'GET', '/moderation/queue?tab=hidden');
    const byType = Object.fromEntries(hidden.json.items.map((item) => [item.targetType, [item.autoHidden, item.hiddenReason, item.comment?.hidden ?? null]]));
    expect(byType).toEqual({ post: [false, '确实不合适', null], comment: [false, '人身攻击', { at: expect.any(String), reason: '人身攻击' }] });
    // The automatic hide already told each author, so confirming it adds no second hidden notice.
    // 自动隐藏时已经通知过各自的作者，因此确认隐藏不会再发第二条 hidden 消息。
    const notices = d1.rows<{ recipient_id: string; auto_hidden: number }>("SELECT recipient_id, auto_hidden FROM wall_notices WHERE kind = 'hidden'");
    expect(notices).toHaveLength(2);
    expect(notices).toEqual(
      expect.arrayContaining([
        { recipient_id: author.id, auto_hidden: 1 },
        { recipient_id: writer.id, auto_hidden: 1 },
      ]),
    );
  });

  it('files nothing and hides nothing when the item is taken down between the route check and the write', async () => {
    const author = await signIn();
    const writer = await signIn();
    const moderator = await signIn('head_publicity');
    const post = await publish(author);
    const comment = await commentOn(writer, post.id, '难听的话');
    await reportAs('comment', comment.json.comment.id);
    await reportAs('comment', comment.json.comment.id);
    // The third reporter's route read the target; then the post's author deletes the post before the batch runs.
    // 第三位投诉人的接口已读取目标；随后帖子作者在批次执行前删除了帖子。
    const commentTarget = await targetOf('comment', comment.json.comment.id);
    expect(commentTarget.deleted).toBe(false);
    expect((await send(author, 'DELETE', `/posts/${post.id}`)).status).toBe(200);
    const late = await signIn();
    const now = Date.now();
    const report = { reason: 'harassment' as const, note: null };
    expect(await insertWallReport(d1.db, late.id, commentTarget, report, new Date(now).toISOString(), dayAgo(now))).toEqual({ status: 'refused' });
    expect(count('SELECT count(*) AS n FROM wall_reports WHERE reporter_id = ?', late.id)).toBe(0);
    expect(count("SELECT count(*) AS n FROM wall_actions WHERE action = 'auto_hide'")).toBe(0);
    expect(count("SELECT count(*) AS n FROM wall_notices WHERE kind = 'hidden'")).toBe(0);
    expect(d1.rows('SELECT hidden_at FROM wall_comments WHERE id = ?', comment.json.comment.id)).toEqual([{ hidden_at: null }]);

    // A post a moderator hid in between is refused the same way.
    // 期间被管理员隐藏的帖子同样被拒绝。
    const other = await publish(author, '另一条');
    const postTarget = await targetOf('post', other.id);
    await send(moderator, 'POST', `/moderation/posts/${other.id}/hide`, { reason: '不合适' });
    expect(await insertWallReport(d1.db, late.id, postTarget, report, new Date(now).toISOString(), dayAgo(now))).toEqual({ status: 'refused' });
    expect(count('SELECT count(*) AS n FROM wall_reports WHERE reporter_id = ?', late.id)).toBe(0);

    // A reportable item still answers limited when the daily cap was reached in between.
    // 期间达到每日上限时，仍可投诉的内容仍回答 limited。
    const third = await publish(author, '第三条');
    const thirdTarget = await targetOf('post', third.id);
    for (let i = 0; i < WALL_DAILY_REPORTS; i += 1) {
      d1.rows(
        "INSERT INTO wall_reports (id, reporter_id, target_type, target_id, post_id, reason, snapshot, status, created_at) VALUES (?, ?, 'post', ?, ?, 'spam', 'x', 'dismissed', ?)",
        `wrp_race_${i}`,
        late.id,
        `t${i}`,
        `t${i}`,
        new Date(now).toISOString(),
      );
    }
    expect(await insertWallReport(d1.db, late.id, thirdTarget, report, new Date(now + 1).toISOString(), dayAgo(now))).toEqual({ status: 'limited' });
  });

  it('refuses own content, unseen content and the daily cap', async () => {
    const author = await signIn();
    const post = await publish(author);
    expect(codeOf(await reportAs('post', post.id, author))).toBe('wall_report_own');
    expect(codeOf(await reportAs('post', 'wps_missing'))).toBe('wall_post_not_found');
    expect(codeOf(await reportAs('comment', 'wcm_missing'))).toBe('wall_comment_not_found');
    const busy = await signIn();
    for (let i = 0; i < WALL_DAILY_REPORTS; i += 1) {
      d1.rows(
        "INSERT INTO wall_reports (id, reporter_id, target_type, target_id, post_id, reason, snapshot, status, created_at) VALUES (?, ?, 'post', ?, ?, 'spam', 'x', 'dismissed', ?)",
        `wrp_seed_${i}`,
        busy.id,
        `t${i}`,
        `t${i}`,
        new Date().toISOString(),
      );
    }
    const capped = await reportAs('post', post.id, busy);
    expect([capped.status, codeOf(capped)]).toEqual([429, 'wall_report_limit']);
  });
});

describe.skipIf(!sqlite)('moderation', () => {
  it('approves and rejects pending posts with notices and pushes, logging each once', async () => {
    const author = await signIn();
    const moderator = await signIn('head_publicity');
    const one = await publish(author, '电话 13812345678');
    const two = await publish(author, '微信 abc_12345');
    expect((await send(moderator, 'POST', `/moderation/posts/${one.id}/approve`)).json).toEqual({ ok: true });
    expect((await send(moderator, 'POST', `/moderation/posts/${one.id}/approve`)).json).toEqual({ ok: true });
    expect(d1.rows('SELECT status, hold_reason FROM wall_posts WHERE id = ?', one.id)).toEqual([{ status: 'published', hold_reason: null }]);
    expect((await send(moderator, 'POST', `/moderation/posts/${two.id}/reject`, { reason: '含有联系方式' })).json).toEqual({ ok: true });
    expect(codeOf(await send(moderator, 'POST', `/moderation/posts/${two.id}/approve`))).toBe('wall_already_handled');
    expect(d1.rows('SELECT action, actor_id, excerpt FROM wall_actions ORDER BY created_at, action')).toEqual([
      { action: 'approve_post', actor_id: moderator.id, excerpt: '电话 13812345678' },
      { action: 'reject_post', actor_id: moderator.id, excerpt: '微信 abc_12345' },
    ]);
    expect(pushes).toEqual([
      { type: 'decision', postId: one.id, memberId: author.id, decision: 'approved', reason: null },
      { type: 'decision', postId: two.id, memberId: author.id, decision: 'rejected', reason: '含有联系方式' },
    ]);
    const mine = await send<WallMineResponse>(author, 'GET', '/posts/mine');
    expect(mine.json.posts.find((post) => post.id === two.id)?.moderation).toEqual({ at: expect.any(String), reason: '含有联系方式' });
    const notices = await send<WallNoticesResponse>(author, 'GET', '/notices');
    expect(notices.json.notices.map((notice) => [notice.kind, notice.actor, notice.text]).sort()).toEqual([
      ['approved', null, null],
      ['rejected', null, '含有联系方式'],
    ]);
    expect(notices.text).not.toContain(moderator.id);
    expect(notices.text).not.toContain(moderator.display_name);
  });

  it('hides a post upholding its reports and unpinning it, restores it, and pins at most three', async () => {
    const author = await signIn();
    const moderator = await signIn('secretary_general');
    const posts = [];
    for (let i = 0; i < 4; i += 1) posts.push(await publish(author, `表白 ${i}`));
    const [a, b, c, d] = posts.map((post) => post.id);
    for (const id of [a, b, c]) expect((await send(moderator, 'POST', `/moderation/posts/${id}/pin`)).status).toBe(200);
    const full = await send(moderator, 'POST', `/moderation/posts/${d}/pin`);
    expect([full.status, codeOf(full)]).toEqual([409, 'wall_pin_limit']);
    await reportAs('post', a as string);
    expect((await send(moderator, 'POST', `/moderation/posts/${a}/hide`, { reason: '不合适' })).json).toEqual({ ok: true });
    expect(d1.rows('SELECT status, pinned_at, moderation_reason FROM wall_posts WHERE id = ?', a)).toEqual([{ status: 'hidden', pinned_at: null, moderation_reason: '不合适' }]);
    expect(d1.rows('SELECT status FROM wall_reports')).toEqual([{ status: 'upheld' }]);
    expect(count("SELECT count(*) AS n FROM wall_notices WHERE kind = 'hidden'")).toBe(1);
    expect((await send(moderator, 'POST', `/moderation/posts/${a}/hide`)).json).toEqual({ ok: true });
    expect(count("SELECT count(*) AS n FROM wall_actions WHERE action = 'hide_post'")).toBe(1);
    expect((await send(moderator, 'POST', `/moderation/posts/${d}/pin`)).status).toBe(200);
    expect((await send(moderator, 'POST', `/moderation/posts/${a}/restore`)).json).toEqual({ ok: true });
    expect(d1.rows('SELECT status FROM wall_posts WHERE id = ?', a)).toEqual([{ status: 'published' }]);
    expect(d1.rows('SELECT status FROM wall_reports')).toEqual([{ status: 'upheld' }]);
    expect((await send(moderator, 'POST', `/moderation/posts/${b}/unpin`)).json).toEqual({ ok: true });
    const held = await publish(author, '电话 13812345678');
    expect(codeOf(await send(moderator, 'POST', `/moderation/posts/${held.id}/pin`))).toBe('wall_not_published');
    expect(codeOf(await send(moderator, 'POST', `/moderation/posts/${held.id}/hide`))).toBe('wall_not_published');
  });

  it('hides and restores a comment, the tier rule applying to signed comments only', async () => {
    const author = await signIn();
    const president = await signIn('president');
    const student = await signIn();
    const moderator = await signIn('head_publicity');
    const post = await publish(author);
    const anonymous = await commentOn(president, post.id, '匿名的');
    const signed = await commentOn(president, post.id, '实名的', false);
    const lower = await commentOn(student, post.id, '同学的', false);
    expect((await send(moderator, 'POST', `/moderation/comments/${anonymous.json.comment.id}/hide`, { reason: '不友善' })).json).toEqual({ ok: true });
    const outranked = await send(moderator, 'POST', `/moderation/comments/${signed.json.comment.id}/hide`);
    expect([outranked.status, outranked.json]).toEqual([403, { error: { code: 'wall_moderation_outranked', message: '不能处理职位不低于你的成员的内容' } }]);
    expect((await send(moderator, 'POST', `/moderation/comments/${lower.json.comment.id}/hide`)).status).toBe(200);
    const detail = await send<WallPostResponse>(moderator, 'GET', `/posts/${post.id}`);
    expect(detail.json.post.commentCount).toBe(1);
    expect(detail.json.comments.map((comment) => [comment.body, comment.canModerate, comment.hidden?.reason ?? null])).toEqual([
      ['匿名的', true, '不友善'],
      ['实名的', false, null],
      ['同学的', true, null],
    ]);
    expect((await send(moderator, 'POST', `/moderation/comments/${anonymous.json.comment.id}/restore`)).json).toEqual({ ok: true });
    expect((await send<WallPostResponse>(student, 'GET', `/posts/${post.id}`)).json.post.commentCount).toBe(2);
    expect(count("SELECT count(*) AS n FROM wall_notices WHERE kind = 'restored' AND recipient_id = ?", president.id)).toBe(1);
    // An anonymous post by the president is moderated like anyone's: no tier, no different answer.
    // 主席的匿名帖子与任何人的一样处理：没有档位规则，回答也没有不同。
    const presidentPost = await publish(president, '主席的匿名表白');
    expect((await send(moderator, 'POST', `/moderation/posts/${presidentPost.id}/hide`)).status).toBe(200);
  });

  it('refuses a moderator their own content and members without the permission', async () => {
    const moderator = await signIn('head_publicity');
    const own = await publish(moderator);
    const refused = await send(moderator, 'POST', `/moderation/posts/${own.id}/hide`);
    expect([refused.status, refused.json]).toEqual([403, { error: { code: 'wall_moderation_own', message: '不能处理自己的内容' } }]);
    const student = await signIn();
    for (const [method, path] of [
      ['GET', '/moderation/queue'],
      ['POST', `/moderation/posts/${own.id}/hide`],
      ['GET', '/moderation/actions'],
      ['GET', '/moderation/settings'],
    ] as const) {
      const result = await send(student, method, path);
      expect([result.status, codeOf(result)]).toEqual([403, 'wall_forbidden']);
    }
    expect(codeOf(await send(moderator, 'POST', '/moderation/posts/wps_missing/hide'))).toBe('wall_post_not_found');
  });

  it('lists the viewer\'s own content and counts it as for every other moderator, with access none', async () => {
    const one = await signIn('head_publicity');
    const two = await signIn('secretary_general');
    const author = await signIn();
    const mine = await publish(one, '电话 13812345678');
    const theirs = await publish(author, '微信 abc_12345');
    const reported = await publish(one, '被投诉的');
    await reportAs('post', reported.id);
    const queueOf = async (member: MemberRow, tab: string) =>
      Object.fromEntries((await send<WallQueueResponse>(member, 'GET', `/moderation/queue?tab=${tab}`)).json.items.map((item) => [item.post.id, item.access]));
    // Leaving their own items out would tell anyone comparing two moderators' screens who wrote an anonymous post.
    // 如果不列出自己的内容，任何人比较两位管理员的屏幕就能知道匿名帖是谁写的。
    expect(await queueOf(one, 'pending')).toEqual({ [mine.id]: 'none', [theirs.id]: 'all' });
    expect(await queueOf(two, 'pending')).toEqual({ [mine.id]: 'all', [theirs.id]: 'all' });
    expect(await queueOf(one, 'reports')).toEqual({ [reported.id]: 'none' });
    expect(await queueOf(two, 'reports')).toEqual({ [reported.id]: 'all' });
    const counts = (member: MemberRow) => loadAdminCounts(d1.db, ['pendingWallPosts', 'openWallReports'], { viewerId: member.id, viewerRole: viewedRole(member), now: new Date().toISOString() });
    expect(await counts(one)).toEqual({ pendingWallPosts: 2, openWallReports: 1 });
    expect(await counts(two)).toEqual(await counts(one));
    expect(codeOf(await send(one, 'GET', '/moderation/queue?tab=all'))).toBe('wall_invalid_query');
    await send(two, 'POST', `/moderation/posts/${reported.id}/hide`);
    expect(await queueOf(one, 'hidden')).toEqual({ [reported.id]: 'none' });
    expect(await queueOf(two, 'hidden')).toEqual({ [reported.id]: 'all' });
    expect(codeOf(await send(one, 'POST', `/moderation/posts/${reported.id}/restore`))).toBe('wall_moderation_own');
  });

  /** Every item on one tab of a viewer's queue (comments by their own id), on one page. */
  /** 某位查看者队列中某个标签的全部内容（评论按其自身 id），只有一页。 */
  async function tabOf(viewer: MemberRow, tab: 'reports' | 'hidden') {
    const result = await send<WallQueueResponse>(viewer, 'GET', `/moderation/queue?tab=${tab}`);
    expect(result.status, result.text).toBe(200);
    expect(result.json.nextCursor).toBeNull();
    return { ids: result.json.items.map((item) => item.comment?.id ?? item.post.id).sort(), items: result.json.items, text: result.text };
  }

  /** openWallReports of the admin summary for the viewer, as GET /admin/summary passes it. */
  /** 查看者的管理概览 openWallReports，与 GET /admin/summary 传入的参数相同。 */
  async function openWallReportsOf(viewer: MemberRow) {
    const counts = await loadAdminCounts(d1.db, ['openWallReports'], { viewerId: viewer.id, viewerRole: viewedRole(viewer), now: new Date().toISOString() });
    return counts.openWallReports;
  }

  it('lists signed comments by the viewer tier or above for clearing only, and anonymous items with full access', async () => {
    const author = await signIn();
    const signers = { president: await signIn('president'), head: await signIn('head_events'), student: await signIn(), admin: await signIn('superadmin') };
    const publicity = await signIn('head_publicity');
    const secretary = await signIn('secretary_general');
    const president = await signIn('president');
    const admin = await signIn('superadmin');
    const post = await publish(author);
    const signed = {
      president: (await commentOn(signers.president, post.id, '主席实名', false)).json.comment.id,
      head: (await commentOn(signers.head, post.id, '部长实名', false)).json.comment.id,
      student: (await commentOn(signers.student, post.id, '同学实名', false)).json.comment.id,
      admin: (await commentOn(signers.admin, post.id, '管理员实名', false)).json.comment.id,
    };
    // An anonymous comment and an anonymous post by a president have no rank, so every moderator gets them.
    // 主席的匿名评论和匿名帖子没有职位高低，因此每位管理员都能看到。
    const anonymousComment = (await commentOn(signers.president, post.id, '主席匿名')).json.comment.id;
    const anonymousPost = (await publish(signers.president, '主席的匿名表白')).id;
    for (const id of Object.values(signed)) await reportAs('comment', id);
    await reportAs('comment', anonymousComment);
    await reportAs('post', anonymousPost);

    // Every viewer gets every item. 宣传部长 (tier 1) has full access to the student's comment and the anonymous items
    // only; the presidium to the head's too; the system admin to all.
    // 每位查看者都能看到全部内容。宣传部长（档位 1）只对同学的评论和匿名内容有完整权限；主席团对部长的评论也有；系统管理员对全部都有。
    const every = [...Object.values(signed), anonymousComment, anonymousPost].sort();
    const full = new Map<MemberRow, string[]>([
      [publicity, [signed.student, anonymousComment, anonymousPost]],
      [secretary, [signed.student, signed.head, anonymousComment, anonymousPost]],
      [president, [signed.student, signed.head, anonymousComment, anonymousPost]],
      [admin, every],
    ]);
    const accessOf = (items: WallQueueResponse['items']) => Object.fromEntries(items.map((item) => [item.comment?.id ?? item.post.id, item.access]));
    const expectedAccess = (ids: string[]) => Object.fromEntries(every.map((id) => [id, ids.includes(id) ? 'all' : 'clearing']));
    for (const [viewer, ids] of full) {
      const reports = await tabOf(viewer, 'reports');
      expect(reports.ids, viewer.role).toEqual(every);
      expect(await openWallReportsOf(viewer), viewer.role).toBe(every.length);
      expect(accessOf(reports.items), viewer.role).toEqual(expectedAccess(ids));
      // canModerate on the item says the same as access, and the routes agree with both.
      // 内容上的 canModerate 与 access 一致，接口的判断也与两者一致。
      for (const item of reports.items) expect(item.comment ? item.comment.canModerate : item.post.canModerate).toBe(item.access === 'all');
      for (const id of Object.values(signed).filter((each) => !ids.includes(each))) {
        expect(codeOf(await send(viewer, 'POST', `/moderation/comments/${id}/hide`)), viewer.role).toBe('wall_moderation_outranked');
      }
    }
    // The anonymous items never name the president, whoever looks.
    // 无论谁查看，匿名内容都不会透露主席的身份。
    const anonymousItems = (await tabOf(publicity, 'reports')).items.filter((item) => [anonymousComment, anonymousPost].includes(item.comment?.id ?? item.post.id));
    expect(anonymousItems).toHaveLength(2);
    expect(JSON.stringify(anonymousItems)).not.toContain(signers.president.id);

    for (const id of [...Object.values(signed), anonymousComment]) expect((await send(admin, 'POST', `/moderation/comments/${id}/hide`)).status).toBe(200);
    expect((await send(admin, 'POST', `/moderation/posts/${anonymousPost}/hide`)).status).toBe(200);
    for (const [viewer, ids] of full) {
      const hidden = await tabOf(viewer, 'hidden');
      expect(hidden.ids, viewer.role).toEqual(every);
      expect(accessOf(hidden.items), viewer.role).toEqual(expectedAccess(ids));
      expect((await tabOf(viewer, 'reports')).ids).toEqual([]);
      expect(await openWallReportsOf(viewer)).toBe(0);
    }
    // A person (the system admin) hid the president's signed comment, so 宣传部长 cannot undo it; once reports are what
    // hid it, restoring is a clearing action they may take.
    // 主席的实名评论是人工（系统管理员）隐藏的，因此宣传部长不能撤销；当隐藏是由投诉造成时，恢复属于放行或恢复类操作，宣传部长可以执行。
    expect(codeOf(await send(publicity, 'POST', `/moderation/comments/${signed.president}/restore`))).toBe('wall_moderation_outranked');
    d1.rows('UPDATE wall_comments SET auto_hidden = 1, hidden_reason = NULL WHERE id = ?', signed.president);
    expect((await send(publicity, 'POST', `/moderation/comments/${signed.president}/restore`)).status).toBe(200);
    expect((await tabOf(admin, 'hidden')).ids).not.toContain(signed.president);
  });

  it('lists every comment for every moderator role, with access exactly by decideWallModeration for every signer role', async () => {
    const author = await signIn();
    const admin = await signIn('superadmin');
    const post = await publish(author);
    const signed = new Map<string, Role>();
    const anonymous: string[] = [];
    for (const role of ROLES) {
      const signer = await signIn(role);
      signed.set((await commentOn(signer, post.id, `${role} 实名`, false)).json.comment.id, role);
      anonymous.push((await commentOn(signer, post.id, `${role} 匿名`)).json.comment.id);
    }
    for (const id of [...signed.keys(), ...anonymous]) await reportAs('comment', id);
    const viewers: MemberRow[] = [];
    for (const role of ROLES.filter(canModerateWall)) viewers.push(await signIn(role));
    expect(viewers.map((viewer) => viewer.role)).toEqual(['head_publicity', 'secretary_general', 'president', 'superadmin']);
    const every = [...signed.keys(), ...anonymous].sort();
    const expectedFor = (role: Role) =>
      Object.fromEntries([
        ...anonymous.map((id) => [id, 'all']),
        ...[...signed].map(([id, signer]) => [id, decideWallModeration({ actorRole: role, own: false, signedAuthorRole: signer }) === 'ok' ? 'all' : 'clearing']),
      ]);
    const accessOf = async (viewer: MemberRow, tab: 'reports' | 'hidden') => {
      const result = await tabOf(viewer, tab);
      expect(result.ids, viewer.role).toEqual(every);
      return Object.fromEntries(result.items.map((item) => [item.comment?.id, item.access]));
    };
    for (const viewer of viewers) {
      expect(await accessOf(viewer, 'reports'), viewer.role).toEqual(expectedFor(viewer.role));
      expect(await openWallReportsOf(viewer), viewer.role).toBe(every.length);
    }
    for (const id of every) expect((await send(admin, 'POST', `/moderation/comments/${id}/hide`)).status).toBe(200);
    for (const viewer of viewers) expect(await accessOf(viewer, 'hidden'), viewer.role).toEqual(expectedFor(viewer.role));
  });

  it('follows the viewed role while a system admin tests another one', async () => {
    const author = await signIn();
    const head = await signIn('head_events');
    const testing = await signIn('superadmin', { acting: 'head_publicity' });
    const post = await publish(author);
    const signedComment = (await commentOn(head, post.id, '部长实名', false)).json.comment.id;
    await reportAs('comment', signedComment);
    expect((await tabOf(testing, 'reports')).items.map((item) => [item.comment?.id, item.access])).toEqual([[signedComment, 'clearing']]);
    expect(codeOf(await send(testing, 'POST', `/moderation/comments/${signedComment}/hide`))).toBe('wall_moderation_outranked');
    expect(await openWallReportsOf(testing)).toBe(1);
    d1.rows('UPDATE members SET acting_role = NULL WHERE id = ?', testing.id);
    const real = await findMemberById(d1.db, testing.id);
    if (!real) throw new Error('member missing');
    session.members.set(real.id, real);
    expect((await tabOf(real, 'reports')).items.map((item) => [item.comment?.id, item.access])).toEqual([[signedComment, 'all']]);
    expect(await openWallReportsOf(real)).toBe(1);
  });
});

describe.skipIf(!sqlite)('mutes', () => {
  it('mutes the author of an item again and again without failing, and lifts one', async () => {
    const author = await signIn();
    const moderator = await signIn('head_publicity');
    const post = await publish(author, '第一条');
    const second = await publish(author, '第二条');
    expect((await send(moderator, 'POST', '/moderation/mutes', { targetType: 'post', targetId: post.id, days: 1, reason: '骚扰' })).json).toEqual({ ok: true });
    expect((await send(moderator, 'POST', '/moderation/mutes', { targetType: 'post', targetId: second.id, days: null, reason: '再次骚扰' })).json).toEqual({ ok: true });
    expect((await send(moderator, 'POST', '/moderation/mutes', { targetType: 'post', targetId: post.id, days: 7, reason: '还是骚扰' })).json).toEqual({ ok: true });
    expect(count('SELECT count(*) AS n FROM wall_mutes')).toBe(3);
    expect(codeOf(await send(author, 'POST', '/posts', { ...CRUSH, clientId: cid(), body: '还想发', theme: 'plum' }))).toBe('wall_muted');
    const list = await send<WallMutesResponse>(moderator, 'GET', '/moderation/mutes');
    expect(list.json.mutes.map((mute) => [mute.reason, mute.excerpt, mute.until === 'forever', mute.createdBy?.id]).sort()).toEqual([
      ['再次骚扰', '第二条', true, moderator.id],
      ['还是骚扰', '第一条', false, moderator.id],
      ['骚扰', '第一条', false, moderator.id],
    ]);
    expect(list.text).not.toContain(author.id);
    expect(list.json.mutes[0]?.createdBy).toEqual({ id: moderator.id, displayName: moderator.display_name, avatarKey: null, role: 'head_publicity', title: roleTitle('head_publicity') });
    const notices = await send<WallNoticesResponse>(author, 'GET', '/notices');
    expect(notices.json.notices.filter((notice) => notice.kind === 'muted').map((notice) => [notice.text, notice.until === 'forever'])).toContainEqual(['再次骚扰', true]);
    const forever = list.json.mutes.find((mute) => mute.until === 'forever')?.id;
    expect((await send(moderator, 'POST', `/moderation/mutes/${forever}/lift`)).json).toEqual({ ok: true });
    expect((await send(moderator, 'POST', `/moderation/mutes/${forever}/lift`)).json).toEqual({ ok: true });
    expect(count("SELECT count(*) AS n FROM wall_actions WHERE action = 'unmute'")).toBe(1);
    expect(count("SELECT count(*) AS n FROM wall_actions WHERE action = 'mute'")).toBe(3);
    expect((await send<WallFeedResponse>(author, 'GET', '/posts')).json.viewer.mutedUntil).not.toBe('forever');
    expect(codeOf(await send(moderator, 'POST', '/moderation/mutes/wmu_missing/lift'))).toBe('wall_mute_not_found');
    const own = await publish(moderator);
    expect(codeOf(await send(moderator, 'POST', '/moderation/mutes', { targetType: 'post', targetId: own.id, days: 1, reason: '自己' }))).toBe('wall_moderation_own');
  });

  it('offers canLift exactly when the lift route allows it: never on the viewer, the tier rule only for a signed comment', async () => {
    const author = await signIn();
    const placer = await signIn('superadmin');
    const signerPresident = await signIn('president');
    const signerHead = await signIn('head_events');
    const signerStudent = await signIn();
    const publicity = await signIn('head_publicity');
    const secretary = await signIn('secretary_general');
    const admin = await signIn('superadmin');
    const post = await publish(author, '被禁言的表白');
    const commentBy = async (member: MemberRow, body: string, anonymous: boolean) => (await commentOn(member, post.id, body, anonymous)).json.comment.id;
    const items: ['post' | 'comment', string][] = [
      ['post', post.id],
      ['comment', await commentBy(signerPresident, '主席实名', false)],
      ['comment', await commentBy(signerPresident, '主席匿名', true)],
      ['comment', await commentBy(signerHead, '部长实名', false)],
      ['comment', await commentBy(signerStudent, '同学实名', false)],
      ['comment', await commentBy(publicity, '宣传部长匿名', true)],
    ];
    for (const [targetType, targetId] of items) {
      expect((await send(placer, 'POST', '/moderation/mutes', { targetType, targetId, days: 7, reason: '测试' })).json).toEqual({ ok: true });
    }
    const listOf = async (viewer: MemberRow) => {
      const result = await send<WallMutesResponse>(viewer, 'GET', '/moderation/mutes');
      expect(result.status).toBe(200);
      return result.json.mutes;
    };
    const canLiftOf = async (viewer: MemberRow) => Object.fromEntries((await listOf(viewer)).map((mute) => [mute.excerpt, mute.canLift]));
    // The president's anonymous comment is liftable like anyone's, so canLift never hints at who wrote it. Every viewer
    // gets every mute; those on the viewer (宣传部长's own comment, both of the president's) are never liftable by them.
    // 主席的匿名评论与任何人的一样可以解除，因此 canLift 从不暗示作者是谁。每位查看者都能看到全部禁言；施加在查看者身上的禁言
    // （宣传部长自己的评论、主席的两条）他们自己永远不能解除。
    expect(await canLiftOf(publicity)).toEqual({ 被禁言的表白: true, 主席实名: false, 主席匿名: true, 部长实名: false, 同学实名: true, 宣传部长匿名: false });
    expect(await canLiftOf(secretary)).toEqual({ 被禁言的表白: true, 主席实名: false, 主席匿名: true, 部长实名: true, 同学实名: true, 宣传部长匿名: true });
    expect(await canLiftOf(signerPresident)).toEqual({ 被禁言的表白: true, 主席实名: false, 主席匿名: false, 部长实名: true, 同学实名: true, 宣传部长匿名: true });
    expect(await canLiftOf(admin)).toEqual({ 被禁言的表白: true, 主席实名: true, 主席匿名: true, 部长实名: true, 同学实名: true, 宣传部长匿名: true });
    expect(JSON.stringify(await listOf(publicity))).not.toContain(signerPresident.id);
    expect((await listOf(publicity)).map((mute) => mute.id)).toEqual((await listOf(secretary)).map((mute) => mute.id));

    // The route answers what canLift said. Refusals run first, so no lift changes what a later viewer is offered.
    // 接口的回答与 canLift 一致。先执行被拒绝的请求，因此任何一次解除都不会改变之后查看者得到的结果。
    const onViewer = new Map<MemberRow, string[]>([
      [publicity, ['宣传部长匿名']],
      [signerPresident, ['主席实名', '主席匿名']],
    ]);
    const lists: [MemberRow, WallMutesResponse['mutes']][] = [];
    for (const viewer of [publicity, secretary, signerPresident, admin]) lists.push([viewer, await listOf(viewer)]);
    for (const [viewer, mutes] of lists) {
      for (const mute of mutes.filter((each) => !each.canLift)) {
        const refused = await send(viewer, 'POST', `/moderation/mutes/${mute.id}/lift`);
        const code = onViewer.get(viewer)?.includes(mute.excerpt) ? 'wall_moderation_own' : 'wall_moderation_outranked';
        expect([refused.status, codeOf(refused)], `${viewer.role} ${mute.excerpt}`).toEqual([403, code]);
      }
    }
    const onPublicity = (await listOf(admin)).find((mute) => mute.excerpt === '宣传部长匿名');
    expect(codeOf(await send(publicity, 'POST', `/moderation/mutes/${onPublicity?.id}/lift`))).toBe('wall_moderation_own');
    expect(count("SELECT count(*) AS n FROM wall_actions WHERE action = 'unmute'")).toBe(0);
    for (const [viewer, mutes] of lists) {
      for (const mute of mutes.filter((each) => each.canLift)) {
        expect((await send(viewer, 'POST', `/moderation/mutes/${mute.id}/lift`)).json, `${viewer.role} ${mute.excerpt}`).toEqual({ ok: true });
      }
    }
    expect(count("SELECT count(*) AS n FROM wall_actions WHERE action = 'unmute'")).toBe(items.length);
    expect(await listOf(admin)).toEqual([]);
  });
});

describe.skipIf(!sqlite)('reveal', () => {
  it('shows the author only to wall.reveal holders, with a reason, logged before the member is read', async () => {
    const author = await signIn('student', { name: '被查看的人' });
    const president = await signIn('president');
    const moderator = await signIn('head_publicity');
    const post = await publish(author);
    d1.rows("UPDATE wall_posts SET deleted_at = '2026-01-01T00:00:00.000Z' WHERE id = ?", post.id);
    expect(codeOf(await send(moderator, 'POST', '/moderation/reveal', { targetType: 'post', targetId: post.id, reason: '严重骚扰他人' }))).toBe('wall_forbidden');
    expect(codeOf(await send(president, 'POST', '/moderation/reveal', { targetType: 'post', targetId: post.id, reason: '骚扰' }))).toBe('wall_reveal_reason');
    d1.statements.length = 0;
    const revealed = await send<WallRevealResponse>(president, 'POST', '/moderation/reveal', { targetType: 'post', targetId: post.id, reason: '严重骚扰他人' });
    expect(revealed.status).toBe(200);
    expect(revealed.json.member).toEqual({ id: author.id, displayName: '被查看的人', avatarKey: null, role: 'student', title: null });
    const logged = d1.statements.findIndex((statement) => /INSERT INTO wall_actions/.test(statement.sql));
    const read = d1.statements.findIndex((statement) => /JOIN members m ON m.id = x.author_id/.test(statement.sql));
    expect(logged).toBeGreaterThanOrEqual(0);
    expect(logged).toBeLessThan(read);
    const row = d1.rows<Record<string, unknown>>("SELECT * FROM wall_actions WHERE action = 'reveal_author'")[0];
    expect(row).toMatchObject({ actor_id: president.id, target_id: post.id, reason: '严重骚扰他人' });
    expect(JSON.stringify(row)).not.toContain(author.id);
    const own = await publish(president);
    expect(codeOf(await send(president, 'POST', '/moderation/reveal', { targetType: 'post', targetId: own.id, reason: '严重骚扰他人' }))).toBe('wall_moderation_own');
  });

  it('stops at WALL_DAILY_REVEALS a day', async () => {
    const author = await signIn();
    const admin = await signIn('superadmin');
    const post = await publish(author);
    for (let i = 0; i < WALL_DAILY_REVEALS; i += 1) {
      d1.rows("INSERT INTO wall_actions (id, actor_id, action, created_at) VALUES (?, ?, 'reveal_author', ?)", `wac_seed_${i}`, admin.id, new Date().toISOString());
    }
    const capped = await send(admin, 'POST', '/moderation/reveal', { targetType: 'post', targetId: post.id, reason: '严重骚扰他人' });
    expect([capped.status, codeOf(capped)]).toEqual([429, 'wall_reveal_limit']);
    expect(count("SELECT count(*) AS n FROM wall_actions WHERE action = 'reveal_author'")).toBe(WALL_DAILY_REVEALS);
  });

  it('refuses a signed comment with 400 wall_reveal_signed before logging anything or using the daily cap', async () => {
    const author = await signIn();
    const signer = await signIn('student', { name: '实名的人' });
    const president = await signIn('president');
    const post = await publish(author);
    const signedComment = (await commentOn(signer, post.id, '我是实名', false)).json.comment.id;
    const anonymousComment = (await commentOn(signer, post.id, '我是匿名')).json.comment.id;
    for (let i = 0; i < WALL_DAILY_REVEALS - 1; i += 1) {
      d1.rows("INSERT INTO wall_actions (id, actor_id, action, created_at) VALUES (?, ?, 'reveal_author', ?)", `wac_seed_${i}`, president.id, new Date().toISOString());
    }
    d1.statements.length = 0;
    for (let i = 0; i < 2; i += 1) {
      const refused = await send(president, 'POST', '/moderation/reveal', { targetType: 'comment', targetId: signedComment, reason: '严重骚扰他人' });
      expect([refused.status, refused.json]).toEqual([400, { error: { code: 'wall_reveal_signed', message: '实名内容无需查看作者' } }]);
    }
    expect(d1.statements.filter((statement) => /wall_actions/.test(statement.sql))).toEqual([]);
    expect(count("SELECT count(*) AS n FROM wall_actions WHERE action = 'reveal_author'")).toBe(WALL_DAILY_REVEALS - 1);
    // The cap is untouched: the last reveal of the day still goes through, on the anonymous comment.
    // 每日次数没有被占用：当天最后一次查看仍然可以用在匿名评论上。
    const revealed = await send<WallRevealResponse>(president, 'POST', '/moderation/reveal', { targetType: 'comment', targetId: anonymousComment, reason: '严重骚扰他人' });
    expect(revealed.status).toBe(200);
    expect(revealed.json.member.id).toBe(signer.id);
    // At the cap a signed comment still gets the 400, not the 429: it is refused before the cap is looked at.
    // 达到上限后，实名评论得到的仍然是 400 而不是 429：在检查上限之前就被拒绝。
    expect(codeOf(await send(president, 'POST', '/moderation/reveal', { targetType: 'comment', targetId: signedComment, reason: '严重骚扰他人' }))).toBe('wall_reveal_signed');
    expect(count("SELECT count(*) AS n FROM wall_actions WHERE action = 'reveal_author'")).toBe(WALL_DAILY_REVEALS);
  });
});

describe.skipIf(!sqlite)('action log and settings', () => {
  it('lets 监事 read the log but not act, and every moderator read it', async () => {
    const auditor = await signIn('vp_audit');
    const moderator = await signIn('head_publicity');
    const author = await signIn();
    const post = await publish(author);
    await send(moderator, 'POST', `/moderation/posts/${post.id}/hide`, { reason: '不合适' });
    const log = await send<WallActionsResponse>(auditor, 'GET', '/moderation/actions');
    expect(log.status).toBe(200);
    expect(log.json.actions).toEqual([
      expect.objectContaining({
        action: 'hide_post',
        actor: { id: moderator.id, displayName: moderator.display_name, avatarKey: null, role: 'head_publicity', title: roleTitle('head_publicity') },
        targetId: post.id,
        excerpt: '喜欢你很久了',
        reason: '不合适',
      }),
    ]);
    expect(log.text).not.toContain(author.id);
    expect((await send(moderator, 'GET', '/moderation/actions')).status).toBe(200);
    expect(codeOf(await send(auditor, 'POST', `/moderation/posts/${post.id}/restore`))).toBe('wall_forbidden');
    expect(codeOf(await send(auditor, 'GET', '/moderation/queue'))).toBe('wall_forbidden');
  });

  it('lets only wall.manage change 发布前审核, logging a real change once', async () => {
    const moderator = await signIn('head_publicity');
    const president = await signIn('president');
    expect((await send(moderator, 'GET', '/moderation/settings')).json).toEqual({ reviewMode: 'off' });
    expect(codeOf(await send(moderator, 'POST', '/moderation/settings', { reviewMode: 'all' }))).toBe('wall_forbidden');
    expect((await send(president, 'POST', '/moderation/settings', { reviewMode: 'all' })).json).toEqual({ reviewMode: 'all' });
    expect((await send(president, 'POST', '/moderation/settings', { reviewMode: 'all' })).json).toEqual({ reviewMode: 'all' });
    expect(d1.rows("SELECT actor_id, excerpt FROM wall_actions WHERE action = 'set_review_mode'")).toEqual([{ actor_id: president.id, excerpt: 'all' }]);
    expect(codeOf(await send(president, 'POST', '/moderation/settings', { reviewMode: 'some' }))).toBe('wall_review_mode_invalid');
  });
});

describe.skipIf(!sqlite)('notices', () => {
  it('gives an anonymous comment notice the alias, a signed one the person, and counts unread', async () => {
    const author = await signIn();
    const anon = await signIn('student', { name: '匿名的人' });
    const named = await signIn('student', { name: '署名的人' });
    const post = await publish(author);
    await commentOn(anon, post.id, '悄悄说');
    await commentOn(named, post.id, '大声说', false);
    expect((await send(author, 'GET', '/badge')).json).toEqual({ unread: 2 });
    const list = await send<WallNoticesResponse>(author, 'GET', '/notices');
    expect(list.json.notices).toHaveLength(2);
    expect(list.json.notices.map((notice) => [notice.kind, notice.actor, notice.text, notice.postExcerpt])).toEqual(
      expect.arrayContaining([
        ['comment', { kind: 'signed', person: { id: named.id, displayName: '署名的人', avatarKey: null, role: 'student', title: null } }, '大声说', '喜欢你很久了'],
        ['comment', { kind: 'anonymous', alias: 1 }, '悄悄说', '喜欢你很久了'],
      ]),
    );
    expect(list.text).not.toContain(anon.id);
    expect(list.text).not.toContain('匿名的人');
    expect((await send(author, 'POST', '/notices/read')).json).toEqual({ ok: true });
    expect((await send(author, 'GET', '/badge')).json).toEqual({ unread: 0 });
  });

  it('drops comment and reply notices while their post is taken down, except for its author, and brings them back on restore', async () => {
    const author = await signIn();
    const b = await signIn();
    const c = await signIn();
    const moderator = await signIn('head_publicity');
    const post = await publish(author);
    const first = await commentOn(b, post.id, '一');
    await commentOn(c, post.id, '回复你', true, { replyToCommentId: first.json.comment.id });
    const kinds = async (member: MemberRow) => (await send<WallNoticesResponse>(member, 'GET', '/notices')).json.notices.map((notice) => notice.kind).sort();
    const badge = async (member: MemberRow) => (await send<{ unread: number }>(member, 'GET', '/badge')).json.unread;
    expect([await kinds(b), await badge(b)]).toEqual([['reply'], 1]);
    expect((await send(moderator, 'POST', `/moderation/posts/${post.id}/hide`, { reason: '不合适' })).status).toBe(200);
    // b would open a 404, so the reply notice and its badge go away with the thread.
    // b 打开会得到 404，因此回复消息及其角标随这串评论一起消失。
    expect((await send(b, 'GET', `/posts/${post.id}`)).status).toBe(404);
    expect([await kinds(b), await badge(b)]).toEqual([[], 0]);
    // The author still opens their own hidden post, so their comment notices stay.
    // 作者仍能打开自己被隐藏的帖子，因此其评论消息保留。
    expect(await kinds(author)).toEqual(['comment', 'comment', 'hidden']);
    expect(await badge(author)).toBe(3);
    expect((await send(moderator, 'POST', `/moderation/posts/${post.id}/restore`)).status).toBe(200);
    expect([await kinds(b), await badge(b)]).toEqual([['reply'], 1]);
  });

  it('drops the notices of a deleted post or comment from the list and the badge, but keeps a mute notice', async () => {
    const author = await signIn();
    const fan = await signIn();
    const writer = await signIn();
    const moderator = await signIn('head_publicity');
    const post = await publish(author);
    await send(fan, 'POST', `/posts/${post.id}/like`, { liked: true });
    expect((await send(moderator, 'POST', '/moderation/mutes', { targetType: 'post', targetId: post.id, days: 1, reason: '骚扰' })).status).toBe(200);
    const kinds = async (member: MemberRow) => (await send<WallNoticesResponse>(member, 'GET', '/notices')).json.notices.map((notice) => notice.kind).sort();
    const badge = async (member: MemberRow) => (await send<{ unread: number }>(member, 'GET', '/badge')).json.unread;
    expect([await kinds(author), await badge(author)]).toEqual([['like', 'muted'], 2]);
    expect((await send(author, 'DELETE', `/posts/${post.id}`)).status).toBe(200);
    // The like would open a page that is gone; the mute still stands.
    // 心动消息会打开一个已不存在的页面；禁言依然有效。
    expect([await kinds(author), await badge(author)]).toEqual([['muted'], 1]);

    const other = await publish(fan, '另一条');
    const comment = await commentOn(writer, other.id, '会被隐藏的评论');
    expect((await send(moderator, 'POST', `/moderation/comments/${comment.json.comment.id}/hide`, { reason: '不友善' })).status).toBe(200);
    expect([await kinds(writer), await badge(writer)]).toEqual([['hidden'], 1]);
    expect((await send(writer, 'DELETE', `/comments/${comment.json.comment.id}`)).status).toBe(200);
    expect([await kinds(writer), await badge(writer)]).toEqual([[], 0]);
  });
});

describe.skipIf(!sqlite)('anonymity', () => {
  it('never sends the author of an anonymous post or comment to anyone else', async () => {
    const SECRET = { id: 'mem_ANON_SECRET_AUTHOR', name: '匿名作者绝密姓名', email: 'anon-secret-author@mail.utoronto.ca', avatarKey: 'avatars/anon-secret.webp' };
    // Nobody else in this test holds head_events, so its raw role and its title are markers of this author too.
    // 本测试中没有其他人担任 head_events，因此这个身份本身和它的头衔也都是这位作者的标记。
    const ROLE: Role = 'head_events';
    const author = await signIn(ROLE, SECRET);
    const markers = [SECRET.name, SECRET.email, SECRET.avatarKey, ROLE, roleTitle(ROLE) ?? ROLE];
    const other = await signIn();
    const commenter = await signIn('student', { name: '另一位同学' });
    const moderator = await signIn('head_publicity');
    const auditor = await signIn('vp_audit');
    const president = await signIn('president');

    const post = await publish(author, '匿名表白一');
    const held = await publish(author, '电话 13812345678');
    const otherPost = await publish(other, '别人的表白');
    // The author comments anonymously on someone else's post and as 楼主 on their own.
    // 作者在别人的帖子下匿名评论，在自己的帖子下以楼主身份评论。
    const anonymousComment = await commentOn(author, otherPost.id, '匿名评论', true);
    const opComment = await commentOn(author, post.id, '楼主说', false);
    const responses: Sent<unknown>[] = [];
    const keep = async (result: Promise<Sent<unknown>>) => {
      const value = await result;
      responses.push(value);
      return value;
    };

    for (const viewer of [other, commenter, moderator, auditor, president]) {
      await keep(send(viewer, 'GET', '/posts'));
      await keep(send(viewer, 'GET', '/posts?sort=hot'));
      await keep(send(viewer, 'GET', `/posts/${post.id}`));
      await keep(send(viewer, 'GET', `/posts/${otherPost.id}`));
      await keep(send(viewer, 'GET', `/posts/${held.id}`));
    }
    await keep(send(commenter, 'POST', `/posts/${post.id}/like`, { liked: true }));
    await keep(commentOn(commenter, post.id, '回复楼主', true, { replyToCommentId: opComment.json.comment.id }));
    await keep(commentOn(commenter, otherPost.id, '回复匿名', false, { replyToCommentId: anonymousComment.json.comment.id }));
    await keep(send(other, 'GET', '/notices'));
    await keep(send(other, 'GET', '/badge'));
    await keep(send(commenter, 'POST', '/reports', { targetType: 'post', targetId: post.id, reason: 'spam' }));
    await keep(send(commenter, 'POST', '/reports', { targetType: 'comment', targetId: anonymousComment.json.comment.id, reason: 'spam' }));
    for (const tab of ['pending', 'reports', 'hidden']) await keep(send(moderator, 'GET', `/moderation/queue?tab=${tab}`));
    await keep(send(moderator, 'POST', `/moderation/comments/${anonymousComment.json.comment.id}/hide`, { reason: '测试' }));
    await keep(send(moderator, 'GET', '/moderation/queue?tab=hidden'));
    await keep(send(moderator, 'POST', '/moderation/mutes', { targetType: 'post', targetId: post.id, days: 1, reason: '测试' }));
    await keep(send(moderator, 'POST', '/moderation/mutes', { targetType: 'post', targetId: post.id, days: 7, reason: '测试' }));
    await keep(send(moderator, 'GET', '/moderation/mutes'));
    await keep(send(moderator, 'POST', `/moderation/posts/${held.id}/approve`));
    await keep(send(moderator, 'POST', '/moderation/reports/dismiss', { targetType: 'post', targetId: post.id }));
    await keep(send(moderator, 'GET', '/moderation/actions'));
    await keep(send(auditor, 'GET', '/moderation/actions'));
    await keep(send(president, 'GET', '/moderation/actions'));
    await keep(send(moderator, 'GET', '/moderation/settings'));
    // Moderating it answers the same for every moderator: never outranked, whoever the author is.
    // 处理它对每位管理员的回答都一样：无论作者是谁，从不出现 outranked。
    const lower = await signIn('head_publicity');
    expect((await keep(send(lower, 'POST', `/moderation/posts/${post.id}/hide`))).status).toBe(200);

    expect(responses.length).toBeGreaterThan(30);
    for (const response of responses) {
      // Members who may not open the held post get the plain 404; nothing else fails.
      // 无权打开待审核帖子的成员得到普通的 404；其他请求都不会失败。
      if (response.status === 404) expect(response.json).toEqual({ error: { code: 'wall_post_not_found', message: '这条帖子不存在或已被隐藏' } });
      else expect(response.status, response.text).toBeLessThan(300);
      expect(response.text).not.toContain(SECRET.id);
      for (const marker of markers) expect(response.text).not.toContain(marker);
    }

    // The shapes only officers receive carry exactly their contract fields, so nothing derived from the author can be
    // added to them without failing here.
    // 只有管理人员收到的数据结构只带有契约规定的字段，因此任何由作者派生的字段被加入时都会在这里失败。
    const POST_KEYS = [
      'id',
      'category',
      'kind',
      'anonymous',
      'author',
      'title',
      'body',
      'to',
      'details',
      'media',
      'theme',
      'createdAt',
      'bumpedAt',
      'state',
      'resolvedAt',
      'expiresAt',
      'pinned',
      'likeCount',
      'likedByMe',
      'commentCount',
      'isMine',
      'canDelete',
      'canReport',
      'canInteract',
      'canLike',
      'canModerate',
      'canResolve',
      'canBump',
      'status',
    ];
    const COMMENT_KEYS = ['id', 'postId', 'voice', 'replyTo', 'replyToCommentId', 'body', 'createdAt', 'isMine', 'canDelete', 'canReport', 'canModerate'];
    const sorted = (keys: string[]) => [...keys].sort();
    const queues = responses.filter((response) => (response.json as Partial<WallQueueResponse>).items !== undefined).map((response) => response.json as WallQueueResponse);
    const items = queues.flatMap((queue) => queue.items);
    expect(new Set(items.map((item) => item.targetType))).toEqual(new Set(['post', 'comment']));
    for (const item of items) {
      expect(sorted(Object.keys(item))).toEqual(sorted(['targetType', 'post', 'comment', 'status', 'holds', 'autoHidden', 'hiddenReason', 'reports', 'muted', 'access']));
      expect(sorted(Object.keys(item.post))).toEqual(sorted(item.post.status === 'pending' ? [...POST_KEYS, 'holds'] : POST_KEYS));
      expect(item.post.author).toBeNull();
      if (item.comment) {
        expect(sorted(Object.keys(item.comment))).toEqual(sorted(item.comment.hidden ? [...COMMENT_KEYS, 'hidden'] : COMMENT_KEYS));
        expect(item.comment.voice).toEqual({ kind: 'anonymous', alias: expect.any(Number) });
        if (item.comment.hidden) expect(sorted(Object.keys(item.comment.hidden))).toEqual(['at', 'reason']);
      }
      if (item.reports) expect(sorted(Object.keys(item.reports))).toEqual(['count', 'latestAt', 'notes', 'reasons', 'urgent']);
    }
    const mutes = responses.map((response) => (response.json as Partial<WallMutesResponse>).mutes).find((list) => list !== undefined) ?? [];
    expect(mutes).toHaveLength(2);
    for (const mute of mutes) {
      expect(sorted(Object.keys(mute))).toEqual(sorted(['id', 'targetType', 'excerpt', 'postId', 'until', 'reason', 'createdAt', 'createdBy', 'canLift']));
      expect(mute.createdBy?.id).toBe(moderator.id);
      // Placed from an anonymous post, so it is liftable whatever the author's role (head_events, a peer of the moderator).
      // 来自匿名帖子，因此无论作者是什么身份（head_events，与管理员同级）都可以解除。
      expect(mute.canLift).toBe(true);
    }
    const actions = responses.flatMap((response) => (response.json as Partial<WallActionsResponse>).actions ?? []);
    expect(actions.length).toBeGreaterThan(0);
    for (const action of actions) {
      expect(sorted(Object.keys(action))).toEqual(sorted(['id', 'action', 'actor', 'targetType', 'targetId', 'postId', 'excerpt', 'reason', 'move', 'createdAt']));
      expect([null, moderator.id, lower.id]).toContain(action.actor?.id ?? null);
    }

    // Pushes carry recipient ids for the server only (the author's id legitimately addresses the decision), but no
    // push carries the author's name, avatar, role or title, and an anonymous comment's push never names its writer.
    // 推送事件中的收件人 id 只供服务端使用（作者的 id 用于投递审核结果，这是正当的），但任何推送都不带作者的姓名、头像、身份或头衔，
    // 匿名评论的推送也从不写出评论者。
    const fromAuthor = pushes.filter((event) => event.type === 'comment' && event.commentId === anonymousComment.json.comment.id);
    expect(fromAuthor).toEqual([expect.objectContaining({ signedName: null })]);
    for (const marker of markers) expect(JSON.stringify(pushes)).not.toContain(marker);
    // The single exception: the logged reveal.
    // 唯一的例外：留有记录的查看作者。
    const revealed = await send<WallRevealResponse>(president, 'POST', '/moderation/reveal', { targetType: 'comment', targetId: anonymousComment.json.comment.id, reason: '需要核实身份' });
    expect(revealed.json.member).toEqual({ id: SECRET.id, displayName: SECRET.name, avatarKey: SECRET.avatarKey, role: ROLE, title: roleTitle(ROLE) });
  });
});
