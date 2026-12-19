import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MemberSelf, WallComment, WallFeedResponse, WallMedia, WallPerson, WallPost, WallSearchResponse, WallViewer } from '@utmmsc/shared';
import { createUpdateHolds } from '../../../app/pwa';
import { ApiClientError } from '../../../shared/api/errors';
import { useLocaleStore } from '../../../shared/i18n/locale';
import { useSessionStore } from '../../../shared/session/store';
import { useCommentBarState, type CommentTarget } from '../../moments/comment/useCommentBar';
import {
  WALL_DELETE_FADE_MS,
  WALL_LIKE_RETRY_BASE_MS,
  WALL_REOPEN_REFRESH_MS,
  bindWallSignedToCommentBar,
  bindWallToSession,
  createWallStore,
  wallPersonOf,
  wallSwitchedIdentity,
  type WallStoreApi,
  type WallStoreDeps,
} from './wallStore';
import { effectiveLike } from './wallModel';
import { WALL_LATEST_KEY, wallFeedKey, type WallDraftMedia } from '../model';

interface Deferred<T> {
  promise: Promise<T>;
  resolve(value: T): void;
  reject(error: unknown): void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

type Method = keyof WallStoreApi;
interface Call {
  args: unknown[];
  reply: Deferred<unknown>;
}

const ME: WallPerson = { id: 'mem_me', displayName: '我的真名', avatarKey: 'avatar/mem_me/a.jpg', role: 'student', title: null };

function at(n: number): string {
  return new Date(Date.UTC(2026, 11, 1, 0, n)).toISOString();
}

function post(n: number, extra: Partial<WallPost> = {}): WallPost {
  return {
    id: `w${n}`,
    category: 'crush',
    kind: 'confess',
    anonymous: true,
    author: null,
    title: null,
    body: `表白 ${n}`,
    to: null,
    details: {},
    media: [],
    theme: 'plum',
    createdAt: at(n),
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
    canReport: true,
    canInteract: true,
    canLike: true,
    canModerate: false,
    canResolve: false,
    canBump: false,
    ...extra,
  };
}

function comment(id: string, n: number, extra: Partial<WallComment> = {}): WallComment {
  return {
    id,
    postId: 'w1',
    voice: { kind: 'anonymous', alias: 1 },
    replyTo: null,
    replyToCommentId: null,
    body: id,
    createdAt: at(n),
    isMine: false,
    canDelete: false,
    canReport: true,
    canModerate: false,
    ...extra,
  };
}

const VIEWER: WallViewer = {
  mutedUntil: null,
  muteReason: null,
  canModerate: false,
  canReveal: false,
  canAudit: false,
  canManage: false,
  reviewMode: 'off',
  postsLeft: 5,
  imagesReviewed: false,
  mediaToken: 'tok_media',
};

const feed = (posts: WallPost[], extra: Partial<WallFeedResponse> = {}): WallFeedResponse => ({ pinned: [], posts, nextCursor: null, viewer: VIEWER, ...extra });
const apiError = (status: number, code: string, message = '出错了') => new ApiClientError(status, code, message);

/** A store over a fake API whose every call waits until the test answers it. */
/** 基于替身接口的 store，每次接口调用都等测试给出回复。 */
function harness() {
  const calls: Record<Method, Call[]> = {
    feed: [],
    mine: [],
    search: [],
    post: [],
    create: [],
    remove: [],
    like: [],
    comment: [],
    removeComment: [],
    report: [],
    notices: [],
    markNoticesRead: [],
    hidePost: [],
    hideComment: [],
    restoreComment: [],
    pinPost: [],
    unpinPost: [],
    mute: [],
    resolve: [],
    bump: [],
    upload: [],
  };
  const fake =
    (method: Method) =>
    (...args: unknown[]) => {
      const reply = deferred<unknown>();
      calls[method].push({ args, reply });
      return reply.promise;
    };
  const api = Object.fromEntries((Object.keys(calls) as Method[]).map((method) => [method, fake(method)])) as unknown as WallStoreApi;
  let online = true;
  let clientIds = 0;
  const holds = createUpdateHolds();
  const toasts: string[] = [];
  const deps: WallStoreDeps = {
    api,
    me: () => ME,
    badge: { refresh: vi.fn(() => Promise.resolve()), setUnread: vi.fn() },
    isOnline: () => online,
    makeClientId: () => `cli_${String((clientIds += 1)).padStart(8, '0')}`,
    now: () => Date.now(),
    holdUpdate: () => holds.take(),
    toast: (text) => toasts.push(text),
    announce: vi.fn(),
    revokeUrl: vi.fn(),
  };
  const store = createWallStore(deps);
  const answer = (method: Method, index: number, value: unknown) => calls[method][index]?.reply.resolve(value);
  const fail = (method: Method, index: number, error: unknown) => calls[method][index]?.reply.reject(error);
  const goOffline = () => {
    online = false;
    store.getState().setOnline(false);
  };
  const goOnline = () => {
    online = true;
    store.getState().setOnline(true);
  };
  const like = (postId: string) => {
    const state = store.getState();
    return effectiveLike(state.posts[postId] as WallPost, state.likes[postId]);
  };
  return { store, deps, calls, answer, fail, goOffline, goOnline, holds, toasts, like };
}

const flush = () => vi.advanceTimersByTimeAsync(0);
const LATEST = WALL_LATEST_KEY;
const HOT = wallFeedKey({ sort: 'hot', category: null, open: false });

async function openLatest(h: ReturnType<typeof harness>, posts: WallPost[], extra: Partial<WallFeedResponse> = {}) {
  void h.store.getState().loadList('latest', 'refresh');
  h.answer('feed', h.calls.feed.length - 1, feed(posts, extra));
  await flush();
}

const mineOf: Partial<WallPost> = { isMine: true, canDelete: true, canResolve: true, author: ME };

function sell(n: number, extra: Partial<WallPost> = {}): WallPost {
  return post(n, { category: 'market', kind: 'sell', anonymous: false, author: ME, title: `物品 ${n}`, theme: 'sand', canLike: false, ...extra });
}

async function openDetail(h: ReturnType<typeof harness>, target: WallPost, comments: WallComment[] = []) {
  void h.store.getState().loadDetail(target.id, 'refresh');
  h.answer('post', h.calls.post.length - 1, { post: target, comments, viewer: VIEWER });
  await flush();
}

describe('wall store', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-01T12:00:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('stale answers', () => {
    it('ignores an older page 1 that answers after a newer one', async () => {
      const h = harness();
      void h.store.getState().loadList('latest', 'refresh');
      void h.store.getState().loadList('latest', 'refresh');
      h.answer('feed', 1, feed([post(2), post(1)]));
      await flush();
      h.answer('feed', 0, feed([post(1)]));
      await flush();
      expect(h.store.getState().lists[LATEST]?.ids).toEqual(['w2', 'w1']);
    });

    it('shares a load in flight and reuses a fresh list when opened again', async () => {
      const h = harness();
      void h.store.getState().loadList('hot');
      void h.store.getState().loadList('hot');
      expect(h.calls.feed).toHaveLength(1);
      expect(h.calls.feed[0]?.args).toEqual(['hot', null, { category: null, open: false }]);
      h.answer('feed', 0, feed([post(1)]));
      await flush();
      void h.store.getState().loadList('hot');
      expect(h.calls.feed).toHaveLength(1);
      vi.advanceTimersByTime(WALL_REOPEN_REFRESH_MS);
      void h.store.getState().loadList('hot');
      expect(h.calls.feed).toHaveLength(2);
    });

    it('drops a next page asked for before page 1 was replaced', async () => {
      const h = harness();
      await openLatest(h, [post(3)], { nextCursor: 'c1' });
      void h.store.getState().loadMore('latest');
      void h.store.getState().loadList('latest', 'refresh');
      h.answer('feed', 2, feed([post(4), post(3)], { nextCursor: 'c2' }));
      await flush();
      h.answer('feed', 1, { pinned: [], posts: [post(1)], nextCursor: null, viewer: VIEWER });
      await flush();
      expect(h.store.getState().lists[LATEST]?.ids).toEqual(['w4', 'w3']);
      expect(h.store.getState().lists[LATEST]?.nextCursor).toBe('c2');
    });

    it('ignores an older detail answer, and every answer after a sign-out', async () => {
      const h = harness();
      void h.store.getState().loadDetail('w1', 'refresh');
      void h.store.getState().loadDetail('w1', 'refresh');
      h.answer('post', 1, { post: post(1, { commentCount: 2 }), comments: [comment('c1', 1), comment('c2', 2)], viewer: VIEWER });
      await flush();
      h.answer('post', 0, { post: post(1), comments: [], viewer: VIEWER });
      await flush();
      expect(h.store.getState().details.w1?.comments.map((item) => item.id)).toEqual(['c1', 'c2']);

      void h.store.getState().loadList('latest', 'refresh');
      h.store.getState().reset();
      h.answer('feed', 0, feed([post(1)]));
      await flush();
      expect(h.store.getState().lists[LATEST]).toBeUndefined();
      expect(h.store.getState().posts).toEqual({});
    });

    it('marks the detail unavailable on the one 404 and takes the post off the lists', async () => {
      const h = harness();
      await openLatest(h, [post(1)]);
      void h.store.getState().loadDetail('w1', 'refresh');
      h.fail('post', 0, apiError(404, 'wall_post_not_found', '这条表白不存在或已被隐藏'));
      await flush();
      expect(h.store.getState().details.w1?.status).toBe('unavailable');
      expect(h.store.getState().lists[LATEST]?.ids).toEqual([]);
    });
  });

  describe('心动', () => {
    it('lets the last of five quick taps win against a slow server with one request', async () => {
      const h = harness();
      await openLatest(h, [post(1, { likeCount: 2 })]);
      for (let tap = 0; tap < 5; tap += 1) h.store.getState().toggleLike('w1');
      expect(h.calls.like.map((c) => c.args)).toEqual([['w1', { liked: true }]]);
      expect(h.like('w1')).toEqual({ liked: true, likeCount: 3 });
      h.answer('like', 0, { likedByMe: true, likeCount: 3 });
      await flush();
      expect(h.calls.like).toHaveLength(1);
      expect(h.store.getState().likes.w1).toBeUndefined();
      expect(h.like('w1')).toEqual({ liked: true, likeCount: 3 });
    });

    it('sends the latest wish after the server answered an earlier one', async () => {
      const h = harness();
      await openLatest(h, [post(1)]);
      h.store.getState().toggleLike('w1');
      h.store.getState().toggleLike('w1');
      expect(h.like('w1')).toEqual({ liked: false, likeCount: 0 });
      h.answer('like', 0, { likedByMe: true, likeCount: 1 });
      await flush();
      expect(h.calls.like.map((c) => c.args)).toEqual([
        ['w1', { liked: true }],
        ['w1', { liked: false }],
      ]);
      expect(h.like('w1')).toEqual({ liked: false, likeCount: 0 });
      h.answer('like', 1, { likedByMe: false, likeCount: 0 });
      await flush();
      expect(h.store.getState().likes.w1).toBeUndefined();
      expect(h.store.getState().posts.w1).toMatchObject({ likedByMe: false, likeCount: 0 });
    });

    it('retries with backoff, then reverts with a toast', async () => {
      const h = harness();
      await openLatest(h, [post(1)]);
      h.store.getState().toggleLike('w1');
      h.fail('like', 0, apiError(500, 'internal'));
      await flush();
      await vi.advanceTimersByTimeAsync(WALL_LIKE_RETRY_BASE_MS);
      expect(h.calls.like).toHaveLength(2);
      h.fail('like', 1, apiError(500, 'internal'));
      await flush();
      await vi.advanceTimersByTimeAsync(WALL_LIKE_RETRY_BASE_MS * 2);
      expect(h.calls.like).toHaveLength(3);
      h.fail('like', 2, apiError(500, 'internal'));
      await flush();
      expect(h.like('w1')).toEqual({ liked: false, likeCount: 0 });
      expect(h.toasts).toHaveLength(1);
    });

    it('reverts at once when the viewer is muted, with the server’s words', async () => {
      const h = harness();
      await openLatest(h, [post(1)]);
      h.store.getState().toggleLike('w1');
      h.fail('like', 0, apiError(403, 'wall_muted', '你已被禁言，暂时不能发表白、评论或心动'));
      await flush();
      expect(h.like('w1')).toEqual({ liked: false, likeCount: 0 });
      expect(h.toasts).toEqual(['你已被禁言，暂时不能发表白、评论或心动']);
      await vi.advanceTimersByTimeAsync(WALL_LIKE_RETRY_BASE_MS * 4);
      expect(h.calls.like).toHaveLength(1);
    });

    it('does not even try while the viewer is muted', async () => {
      const h = harness();
      await openLatest(h, [post(1)], { viewer: { ...VIEWER, mutedUntil: 'forever' } });
      h.store.getState().toggleLike('w1');
      expect(h.calls.like).toHaveLength(0);
      expect(h.toasts).toHaveLength(1);
    });
  });

  describe('comments', () => {
    it('shows an anonymous comment at once without the viewer, and takes the server’s alias', async () => {
      const h = harness();
      await openDetail(h, post(1, { commentCount: 1 }), [comment('c1', 1)]);
      const clientId = h.store.getState().sendComment({ postId: 'w1', text: '  加油  ', replyToCommentId: 'c1' });
      expect(clientId).toBe('cli_00000001');
      const pending = h.store.getState().pendingComments.w1?.[0];
      expect(pending).toMatchObject({ body: '加油', anonymous: true, voice: { kind: 'anonymous', alias: null }, replyTo: { commentId: 'c1', voice: { kind: 'anonymous', alias: 1 } } });
      expect(JSON.stringify(pending)).not.toContain(ME.displayName);
      expect(JSON.stringify(pending)).not.toContain(ME.id);
      expect(h.calls.comment[0]?.args).toEqual(['w1', { clientId, body: '加油', anonymous: true, replyToCommentId: 'c1' }]);
      expect(h.holds.held).toBe(true);
      h.answer('comment', 0, { comment: comment('c2', 60, { isMine: true, clientId, voice: { kind: 'anonymous', alias: 2 } }), commentCount: 2 });
      await flush();
      expect(h.store.getState().pendingComments.w1).toBeUndefined();
      expect(h.store.getState().details.w1?.comments.map((item) => item.id)).toEqual(['c1', 'c2']);
      expect(h.store.getState().posts.w1?.commentCount).toBe(2);
      expect(h.holds.held).toBe(false);
    });

    it('always comments as 楼主 on the viewer’s own post, even after choosing 实名', async () => {
      const h = harness();
      await openDetail(h, post(1, { isMine: true }));
      h.store.getState().setSigned('w1', true);
      h.store.getState().sendComment({ postId: 'w1', text: '谢谢', replyToCommentId: null });
      expect(h.store.getState().pendingComments.w1?.[0]).toMatchObject({ anonymous: true, voice: { kind: 'anonymous', alias: 0 } });
      expect(h.calls.comment[0]?.args[1]).toMatchObject({ anonymous: true });
    });

    it('signs one comment when chosen, then falls back to 匿名', async () => {
      const h = harness();
      await openDetail(h, post(1));
      h.store.getState().setSigned('w1', true);
      h.store.getState().sendComment({ postId: 'w1', text: '是我', replyToCommentId: null });
      expect(h.store.getState().pendingComments.w1?.[0]).toMatchObject({ anonymous: false, voice: { kind: 'signed', person: ME } });
      expect(h.calls.comment[0]?.args[1]).toMatchObject({ anonymous: false });
      expect(h.store.getState().signed.w1).toBeUndefined();
      h.store.getState().sendComment({ postId: 'w1', text: '再说一句', replyToCommentId: null });
      expect(h.calls.comment[1]?.args[1]).toMatchObject({ anonymous: true });
    });

    it('refuses contact details before sending and keeps nothing pending', async () => {
      const h = harness();
      await openDetail(h, post(1));
      const clientId = h.store.getState().sendComment({ postId: 'w1', text: '加我微信 abc12345', replyToCommentId: null });
      expect(clientId).toBe('');
      expect(h.calls.comment).toHaveLength(0);
      expect(h.store.getState().pendingComments.w1).toBeUndefined();
      expect(h.toasts).toEqual(['评论里不能留联系方式。实名帖可以点作者名字加好友。']);
    });

    it('marks a failed comment for 重新发送, and the resend uses the same clientId', async () => {
      const h = harness();
      await openDetail(h, post(1));
      const clientId = h.store.getState().sendComment({ postId: 'w1', text: '你好', replyToCommentId: null });
      h.fail('comment', 0, apiError(500, 'internal', '出错了，请稍后再试'));
      await flush();
      expect(h.store.getState().pendingComments.w1?.[0]).toMatchObject({ status: 'failed', retryable: true });
      expect(h.holds.held).toBe(false);
      h.store.getState().resendComment('w1', clientId);
      expect(h.calls.comment[1]?.args[1]).toMatchObject({ clientId });
      h.answer('comment', 1, { comment: comment('c1', 60, { isMine: true, clientId }), commentCount: 1 });
      await flush();
      expect(h.store.getState().pendingComments.w1).toBeUndefined();
    });

    it('does not offer a resend for a refusal that cannot change', async () => {
      const h = harness();
      await openDetail(h, post(1));
      const clientId = h.store.getState().sendComment({ postId: 'w1', text: '你好', replyToCommentId: null });
      h.fail('comment', 0, apiError(400, 'wall_reply_invalid', '无法回复这条评论'));
      await flush();
      expect(h.store.getState().pendingComments.w1?.[0]).toMatchObject({ status: 'failed', retryable: false, failure: '无法回复这条评论' });
      h.store.getState().resendComment('w1', clientId);
      expect(h.calls.comment).toHaveLength(1);
    });

    it('waits offline and sends once on online', async () => {
      const h = harness();
      await openDetail(h, post(1));
      h.goOffline();
      h.store.getState().sendComment({ postId: 'w1', text: '你好', replyToCommentId: null });
      expect(h.calls.comment).toHaveLength(0);
      expect(h.store.getState().pendingComments.w1?.[0]?.status).toBe('waiting');
      h.goOnline();
      expect(h.calls.comment).toHaveLength(1);
    });

    it('sends a comment waiting for the network on every return online, even after its one automatic retry', async () => {
      const h = harness();
      await openDetail(h, post(1));
      const clientId = h.store.getState().sendComment({ postId: 'w1', text: '你好', replyToCommentId: null });
      h.fail('comment', 0, apiError(500, 'internal', '出错了，请稍后再试'));
      await flush();
      h.goOffline();
      h.goOnline();
      // The one automatic retry of a failed comment; the network drops again while it is out.
      // 失败评论的那一次自动重试；发送途中网络再次断开。
      expect(h.calls.comment).toHaveLength(2);
      expect(h.store.getState().pendingComments.w1?.[0]?.autoRetried).toBe(true);
      h.goOffline();
      h.fail('comment', 1, new TypeError('Failed to fetch'));
      await flush();
      expect(h.store.getState().pendingComments.w1?.[0]?.status).toBe('waiting');
      h.goOnline();
      expect(h.calls.comment).toHaveLength(3);
      expect(h.calls.comment[2]?.args[1]).toMatchObject({ clientId });
      h.answer('comment', 2, { comment: comment('c1', 60, { isMine: true, clientId }), commentCount: 1 });
      await flush();
      expect(h.store.getState().pendingComments.w1).toBeUndefined();
      expect(h.holds.held).toBe(false);
    });

    it('lets go of a comment whose answer was lost once a detail shows the server has it', async () => {
      const h = harness();
      await openDetail(h, post(1));
      const clientId = h.store.getState().sendComment({ postId: 'w1', text: '你好', replyToCommentId: null });
      // Online, so the reset connection reads as a failure, not as waiting for the network.
      // 设备在线，因此连接被重置视为失败，而不是等待网络。
      h.fail('comment', 0, new TypeError('Failed to fetch'));
      await flush();
      expect(h.store.getState().pendingComments.w1?.[0]).toMatchObject({ status: 'failed', retryable: true });
      void h.store.getState().loadDetail('w1', 'refresh');
      h.answer('post', 1, { post: post(1, { commentCount: 1 }), comments: [comment('c1', 60, { isMine: true, clientId })], viewer: VIEWER });
      await flush();
      expect(h.store.getState().pendingComments.w1).toBeUndefined();
      expect(h.store.getState().details.w1?.comments.map((item) => item.id)).toEqual(['c1']);
      expect(h.holds.held).toBe(false);
    });

    it('keeps a comment deleted here out of a detail that was already on its way', async () => {
      const h = harness();
      await openDetail(h, post(1, { commentCount: 2 }), [comment('c1', 1, { canDelete: true }), comment('c2', 2)]);
      void h.store.getState().loadDetail('w1', 'refresh');
      const deleting = h.store.getState().deleteComment('w1', 'c1');
      h.answer('removeComment', 0, { ok: true, commentCount: 1 });
      await deleting;
      h.answer('post', 1, { post: post(1, { commentCount: 2 }), comments: [comment('c1', 1), comment('c2', 2)], viewer: VIEWER });
      await flush();
      expect(h.store.getState().details.w1?.comments.map((item) => item.id)).toEqual(['c2']);
    });

    it('rolls a refused comment deletion back', async () => {
      const h = harness();
      await openDetail(h, post(1, { commentCount: 2 }), [comment('c1', 1), comment('c2', 2)]);
      const deleting = h.store.getState().deleteComment('w1', 'c1');
      expect(h.store.getState().details.w1?.comments.map((item) => item.id)).toEqual(['c2']);
      expect(h.store.getState().posts.w1?.commentCount).toBe(1);
      h.fail('removeComment', 0, apiError(403, 'wall_forbidden', '没有权限执行此操作'));
      expect(await deleting).toBe(false);
      expect(h.store.getState().details.w1?.comments.map((item) => item.id)).toEqual(['c1', 'c2']);
      expect(h.store.getState().posts.w1?.commentCount).toBe(2);
      expect(h.toasts).toEqual(['没有权限执行此操作']);
    });
  });

  describe('moderating from the member pages', () => {
    it('keeps a comment a moderator hid in place with its mark, even against a detail that left before', async () => {
      const h = harness();
      await openDetail(h, post(1, { commentCount: 2, canModerate: true }), [comment('c1', 1, { canModerate: true }), comment('c2', 2, { canModerate: true })]);
      void h.store.getState().loadDetail('w1', 'refresh');
      const hiding = h.store.getState().moderateComment('w1', 'c1', ' 不友善 ');
      h.answer('hideComment', 0, { ok: true });
      expect(await hiding).toBe(true);
      expect(h.calls.hideComment[0]?.args).toEqual(['c1', { reason: '不友善' }]);
      expect(h.store.getState().details.w1?.comments[0]?.hidden).toMatchObject({ reason: '不友善' });
      expect(h.store.getState().posts.w1?.commentCount).toBe(1);
      // The detail that left before the hide still says the comment is visible.
      // 隐藏之前发出的详情请求仍然说这条评论可见。
      h.answer('post', 1, { post: post(1, { commentCount: 2, canModerate: true }), comments: [comment('c1', 1, { canModerate: true }), comment('c2', 2, { canModerate: true })], viewer: VIEWER });
      await flush();
      expect(h.store.getState().details.w1?.comments.map((item) => item.id)).toEqual(['c1', 'c2']);
      expect(h.store.getState().details.w1?.comments[0]?.hidden).toMatchObject({ reason: '不友善' });
      expect(h.store.getState().posts.w1?.commentCount).toBe(1);

      const restoring = h.store.getState().restoreComment('w1', 'c1');
      h.answer('restoreComment', 0, { ok: true });
      expect(await restoring).toBe(true);
      expect(h.store.getState().details.w1?.comments[0]).not.toHaveProperty('hidden');
      expect(h.store.getState().posts.w1?.commentCount).toBe(2);
      expect(h.toasts).toEqual(['已隐藏', '已恢复']);
    });

    it('pins a post at the top of 最新 and unpins it back into place', async () => {
      const h = harness();
      await openLatest(h, [post(3, { canModerate: true }), post(2, { canModerate: true }), post(1, { canModerate: true })]);
      void h.store.getState().loadList('latest', 'refresh');
      const pinning = h.store.getState().pinPost('w2', true);
      h.answer('pinPost', 0, { ok: true });
      expect(await pinning).toBe(true);
      expect(h.store.getState().lists[LATEST]).toMatchObject({ pinned: ['w2'], ids: ['w3', 'w1'] });
      expect(h.store.getState().posts.w2?.pinned).toBe(true);
      // A page 1 that left before the pin does not take it back.
      // 置顶之前发出的第一页请求不会把它撤回。
      h.answer('feed', 1, feed([post(3, { canModerate: true }), post(2, { canModerate: true }), post(1, { canModerate: true })]));
      await flush();
      expect(h.store.getState().lists[LATEST]).toMatchObject({ pinned: ['w2'], ids: ['w3', 'w1'] });

      const unpinning = h.store.getState().pinPost('w2', false);
      h.answer('unpinPost', 0, { ok: true });
      expect(await unpinning).toBe(true);
      expect(h.store.getState().lists[LATEST]).toMatchObject({ pinned: [], ids: ['w3', 'w2', 'w1'] });
      expect(h.toasts).toEqual(['已置顶', '已取消置顶']);
    });

    it('says so when every pin is taken, and changes nothing', async () => {
      const h = harness();
      await openLatest(h, [post(2, { canModerate: true }), post(1, { canModerate: true })]);
      const pinning = h.store.getState().pinPost('w1', true);
      h.fail('pinPost', 0, apiError(409, 'wall_pin_limit', '最多置顶 3 条'));
      expect(await pinning).toBe(false);
      expect(h.toasts).toEqual(['最多置顶 3 条']);
      expect(h.store.getState().lists[LATEST]).toMatchObject({ pinned: [], ids: ['w2', 'w1'] });
      expect(h.store.getState().posts.w1?.pinned).toBe(false);
    });
  });

  describe('匿名 / 实名', () => {
    const target = (postId: string, replyTo: CommentTarget['replyTo'] = null): CommentTarget => ({ postId, clubWide: false, replyTo, anchor: () => null });

    afterEach(() => {
      useCommentBarState.setState({ target: null, inset: 0 });
    });

    it('goes back to 匿名 when the bar closes without a send, and keeps 实名 while it only changes target', async () => {
      const h = harness();
      const stop = bindWallSignedToCommentBar(h.store);
      await openDetail(h, post(1));
      useCommentBarState.setState({ target: target('w1') });
      h.store.getState().setSigned('w1', true);
      useCommentBarState.setState({ target: target('w1', { commentId: 'c1', person: { id: 'c1', displayName: '橘子', avatarKey: null } }) });
      expect(h.store.getState().signed.w1).toBe(true);
      // Scrolled away: the bar closes, and the next comment from the 匿名 pill is anonymous.
      // 滚动离开：评论栏关闭，从「匿名」入口开始的下一条评论是匿名的。
      useCommentBarState.setState({ target: null });
      expect(h.store.getState().signed.w1).toBeUndefined();
      useCommentBarState.setState({ target: target('w1') });
      h.store.getState().sendComment({ postId: 'w1', text: '你好', replyToCommentId: null });
      expect(h.calls.comment[0]?.args[1]).toMatchObject({ anonymous: true });
      stop();
    });

    it('goes back to 匿名 when the bar moves to another post', async () => {
      const h = harness();
      const stop = bindWallSignedToCommentBar(h.store);
      await openDetail(h, post(1));
      useCommentBarState.setState({ target: target('w1') });
      h.store.getState().setSigned('w1', true);
      useCommentBarState.setState({ target: target('w2') });
      expect(h.store.getState().signed.w1).toBeUndefined();
      stop();
    });
  });

  describe('the session', () => {
    function member(extra: Partial<MemberSelf> = {}): MemberSelf {
      return {
        id: 'mem_me',
        displayName: '我的真名',
        role: 'superadmin',
        realRole: 'superadmin',
        actingRole: null,
        avatarKey: null,
        ...extra,
      } as MemberSelf;
    }

    afterEach(() => {
      useSessionStore.setState({ token: null, member: null, mediaToken: null });
    });

    /** The member viewing as a student from now on, as refreshMember on focus would set it. */
    /** 从现在起以学生身份查看，与回到前台时 refreshMember 设置的一样。 */
    const becomeStudent = () => useSessionStore.getState().setMember(member({ role: 'student', actingRole: 'student' }));

    it('drops what the last role was told when the viewed role changes, so a test identity never sees it', async () => {
      useSessionStore.setState({ token: 'tok', member: member(), mediaToken: null });
      const h = harness();
      const stop = bindWallToSession(h.store);
      await openDetail(h, post(1, { canModerate: true }), [comment('c1', 1, { canModerate: true, hidden: { at: at(2), reason: null } })]);
      await openLatest(h, [post(1, { canModerate: true })], { viewer: { ...VIEWER, canModerate: true } });
      const resets = h.store.getState().resets;
      becomeStudent();
      expect(h.store.getState().details).toEqual({});
      expect(h.store.getState().posts).toEqual({});
      expect(h.store.getState().lists).toEqual({});
      expect(h.store.getState().viewer).toBeNull();
      // Mounted pages key their loads on this, so they ask again at once.
      // 已打开的页面以它作为加载的依据，因此会立即重新请求。
      expect(h.store.getState().resets).toBe(resets + 1);
      // The next visit asks again instead of reusing what the last role was told.
      // 下次打开时重新请求，而不是沿用上一个身份得到的数据。
      void h.store.getState().loadDetail('w1');
      expect(h.calls.post).toHaveLength(2);
      stop();
    });

    it('keeps the draft and its clientId through a role change', async () => {
      useSessionStore.setState({ token: 'tok', member: member(), mediaToken: null });
      const h = harness();
      const stop = bindWallToSession(h.store);
      h.store.getState().updateDraft({ body: '喜欢你', to: '图书馆三楼的你', theme: 'sage' });
      const draft = h.store.getState().draft;
      becomeStudent();
      expect(h.store.getState().draft).toEqual({
        clientId: 'cli_00000001',
        category: 'crush',
        kind: 'confess',
        anonymous: true,
        title: '',
        to: '图书馆三楼的你',
        body: '喜欢你',
        details: {},
        theme: 'sage',
        media: [],
      });
      expect(h.store.getState().draft).toBe(draft);
      // 发布 afterwards still sends the same clientId, so a post the server already has is never made twice.
      // 之后「发布」仍发送同一个 clientId，服务器已经有的帖子不会被发成两条。
      void h.store.getState().publish();
      expect(h.calls.create[0]?.args[0]).toMatchObject({ clientId: 'cli_00000001', body: '喜欢你' });
      stop();
    });

    it('resolves a 发布 that was on its way across a role change with the post the server made', async () => {
      useSessionStore.setState({ token: 'tok', member: member(), mediaToken: null });
      const h = harness();
      const stop = bindWallToSession(h.store);
      h.store.getState().updateDraft({ body: '喜欢你' });
      const publishing = h.store.getState().publish();
      becomeStudent();
      // The same 发布 is still the one on its way: a second tap joins it instead of sending again.
      // 同一次「发布」仍在进行：再点一次会加入它，而不是再发一次。
      expect(h.store.getState().publish()).toBe(publishing);
      h.answer('create', 0, { post: post(9, { isMine: true, canDelete: true, status: 'published', clientId: 'cli_00000001' }) });
      const outcome = await publishing;
      expect(outcome).toMatchObject({ status: 'published', post: { id: 'w9' } });
      expect(h.store.getState().draft).toBeNull();
      expect(h.calls.create).toHaveLength(1);
      stop();
    });

    it('reports the real refusal of a 发布 that was on its way across a role change', async () => {
      useSessionStore.setState({ token: 'tok', member: member(), mediaToken: null });
      const h = harness();
      const stop = bindWallToSession(h.store);
      h.store.getState().updateDraft({ body: '喜欢你' });
      const publishing = h.store.getState().publish();
      becomeStudent();
      h.fail('create', 0, apiError(403, 'wall_muted', '你已被禁言，暂时不能发表白、评论或心动'));
      expect(await publishing).toEqual({ status: 'failed', message: '你已被禁言，暂时不能发表白、评论或心动', code: 'wall_muted' });
      expect(h.store.getState().draft?.body).toBe('喜欢你');
      stop();
    });

    it('keeps sending, waiting and failed comments through a role change, and they still land', async () => {
      useSessionStore.setState({ token: 'tok', member: member(), mediaToken: null });
      const h = harness();
      const stop = bindWallToSession(h.store);
      await openDetail(h, post(1, { commentCount: 0 }));
      const failed = h.store.getState().sendComment({ postId: 'w1', text: '第一句', replyToCommentId: null });
      h.fail('comment', 0, apiError(500, 'internal', '出错了，请稍后再试'));
      await flush();
      const sending = h.store.getState().sendComment({ postId: 'w1', text: '第二句', replyToCommentId: null });
      h.goOffline();
      const waiting = h.store.getState().sendComment({ postId: 'w1', text: '第三句', replyToCommentId: null });
      becomeStudent();
      expect(h.store.getState().pendingComments.w1?.map((item) => [item.clientId, item.status])).toEqual([
        [failed, 'failed'],
        [sending, 'sending'],
        [waiting, 'waiting'],
      ]);
      // Unsent comments live only in memory, so a waiting app update still may not reload the page.
      // 未发出的评论只保存在内存中，所以等待中的应用更新仍然不能重新加载页面。
      expect(h.holds.held).toBe(true);

      // The page loads the detail again for the new role.
      // 页面以新身份重新加载详情。
      void h.store.getState().loadDetail('w1');
      expect(h.calls.post).toHaveLength(2);
      h.answer('comment', 1, { comment: comment('c2', 60, { isMine: true, clientId: sending }), commentCount: 1 });
      await flush();
      expect(h.store.getState().pendingComments.w1?.map((item) => item.clientId)).toEqual([failed, waiting]);
      h.answer('post', 1, { post: post(1, { commentCount: 0 }), comments: [], viewer: VIEWER });
      await flush();
      // The detail asked before the comment was stored still shows it.
      // 在评论保存之前发出的详情请求，仍然显示这条评论。
      expect(h.store.getState().details.w1?.comments.map((item) => item.id)).toEqual(['c2']);

      h.goOnline();
      expect(h.calls.comment.slice(2).map((call) => (call.args[1] as { clientId: string }).clientId)).toEqual([failed, waiting]);
      h.answer('comment', 2, { comment: comment('c3', 61, { isMine: true, clientId: failed }), commentCount: 2 });
      h.answer('comment', 3, { comment: comment('c4', 62, { isMine: true, clientId: waiting }), commentCount: 3 });
      await flush();
      expect(h.store.getState().pendingComments.w1).toBeUndefined();
      expect(h.store.getState().details.w1?.comments.map((item) => item.id)).toEqual(['c2', 'c3', 'c4']);
      expect(h.holds.held).toBe(false);
      stop();
    });

    it('drops loads that left before a role change, and the next visit loads afresh instead of waiting on them', async () => {
      useSessionStore.setState({ token: 'tok', member: member(), mediaToken: null });
      const h = harness();
      const stop = bindWallToSession(h.store);
      // A first visit still loading when the role changes: without a fresh load it would spin for good.
      // 身份改变时首次访问仍在加载：如果不重新加载，它会一直转圈。
      void h.store.getState().loadList('latest');
      void h.store.getState().loadList('mine');
      void h.store.getState().loadDetail('w1');
      becomeStudent();
      void h.store.getState().loadList('latest');
      void h.store.getState().loadList('mine');
      void h.store.getState().loadDetail('w1');
      expect(h.calls.feed).toHaveLength(2);
      expect(h.calls.mine).toHaveLength(2);
      expect(h.calls.post).toHaveLength(2);

      // The superadmin's answers arrive late and are dropped.
      // 系统管理员身份的回复迟到，被丢弃。
      h.answer('feed', 0, feed([post(5, { canModerate: true })], { viewer: { ...VIEWER, canModerate: true } }));
      h.answer('mine', 0, { posts: [post(6, { isMine: true, canModerate: true })], nextCursor: null });
      h.answer('post', 0, { post: post(1, { canModerate: true }), comments: [comment('c1', 1, { canModerate: true, hidden: { at: at(2), reason: null } })], viewer: { ...VIEWER, canModerate: true } });
      await flush();
      expect(h.store.getState().lists[LATEST]?.status).toBe('loading');
      expect(h.store.getState().lists.mine?.status).toBe('loading');
      expect(h.store.getState().details.w1?.status).toBe('loading');
      expect(h.store.getState().posts).toEqual({});
      expect(h.store.getState().viewer).toBeNull();

      h.answer('feed', 1, feed([post(1)]));
      h.answer('mine', 1, { posts: [], nextCursor: null });
      h.answer('post', 1, { post: post(1), comments: [], viewer: VIEWER });
      await flush();
      expect(h.store.getState().lists[LATEST]).toMatchObject({ status: 'ready', ids: ['w1'] });
      expect(h.store.getState().lists.mine).toMatchObject({ status: 'ready', ids: [] });
      expect(h.store.getState().details.w1).toMatchObject({ status: 'ready', comments: [] });
      expect(h.store.getState().posts.w1?.canModerate).toBe(false);
      expect(h.store.getState().viewer).toEqual(VIEWER);
      stop();
    });

    it('drops a next page that left before a role change', async () => {
      useSessionStore.setState({ token: 'tok', member: member(), mediaToken: null });
      const h = harness();
      const stop = bindWallToSession(h.store);
      await openLatest(h, [post(3)], { nextCursor: 'c1' });
      void h.store.getState().loadMore('latest');
      becomeStudent();
      await openLatest(h, [post(3)], { nextCursor: 'c1' });
      h.answer('feed', 1, { pinned: [], posts: [post(2, { canModerate: true })], nextCursor: null, viewer: VIEWER });
      await flush();
      expect(h.store.getState().lists[LATEST]).toMatchObject({ ids: ['w3'], nextCursor: 'c1', more: 'idle' });
      expect(h.store.getState().posts.w2).toBeUndefined();
      stop();
    });

    it('asks the server again, instead of marking, when a moderator’s 隐藏 answers after a role change', async () => {
      useSessionStore.setState({ token: 'tok', member: member(), mediaToken: null });
      const h = harness();
      const stop = bindWallToSession(h.store);
      await openDetail(h, post(1, { commentCount: 2, canModerate: true }), [comment('c1', 1, { canModerate: true }), comment('c2', 2, { canModerate: true })]);
      const hiding = h.store.getState().moderateComment('w1', 'c1', '不友善');
      becomeStudent();
      void h.store.getState().loadDetail('w1');
      h.answer('post', 1, { post: post(1, { commentCount: 2 }), comments: [comment('c1', 1), comment('c2', 2)], viewer: VIEWER });
      await flush();
      h.answer('hideComment', 0, { ok: true });
      expect(await hiding).toBe(true);
      expect(h.toasts).toEqual(['已隐藏']);
      // A student is never shown a moderator's 已隐藏 mark; the detail is asked for again once the hide is in.
      // 学生身份绝不会看到管理员的「已隐藏」标记；隐藏生效之后重新请求详情。
      expect(h.store.getState().details.w1?.comments.find((item) => item.id === 'c1')).not.toHaveProperty('hidden');
      expect(h.calls.post).toHaveLength(3);
      h.answer('post', 2, { post: post(1, { commentCount: 1 }), comments: [comment('c2', 2)], viewer: VIEWER });
      await flush();
      expect(h.store.getState().details.w1?.comments.map((item) => item.id)).toEqual(['c2']);
      stop();
    });

    it('takes a deleted comment off a detail loaded again after a role change', async () => {
      useSessionStore.setState({ token: 'tok', member: member(), mediaToken: null });
      const h = harness();
      const stop = bindWallToSession(h.store);
      await openDetail(h, post(1, { commentCount: 2 }), [comment('c1', 1, { isMine: true, canDelete: true, canReport: false }), comment('c2', 2)]);
      const deleting = h.store.getState().deleteComment('w1', 'c1');
      becomeStudent();
      void h.store.getState().loadDetail('w1');
      h.answer('post', 1, { post: post(1, { commentCount: 2 }), comments: [comment('c1', 1, { isMine: true, canDelete: true, canReport: false }), comment('c2', 2)], viewer: VIEWER });
      await flush();
      h.answer('removeComment', 0, { ok: true, commentCount: 1 });
      expect(await deleting).toBe(true);
      expect(h.store.getState().details.w1?.comments.map((item) => item.id)).toEqual(['c2']);
      expect(h.store.getState().posts.w1?.commentCount).toBe(1);
      stop();
    });

    it('still empties everything, the draft and unsent comments included, on a sign-out or another member', async () => {
      for (const leave of [() => useSessionStore.getState().clear(), () => useSessionStore.getState().setMember(member({ id: 'mem_other' }))]) {
        useSessionStore.setState({ token: 'tok', member: member(), mediaToken: null });
        const h = harness();
        const stop = bindWallToSession(h.store);
        await openDetail(h, post(1));
        h.store.getState().sendComment({ postId: 'w1', text: '你好', replyToCommentId: null });
        h.store.getState().updateDraft({ body: '喜欢你' });
        const publishing = h.store.getState().publish();
        leave();
        expect(h.store.getState().draft).toBeNull();
        expect(h.store.getState().pendingComments).toEqual({});
        expect(h.store.getState().resets).toBe(1);
        expect(h.holds.held).toBe(false);
        h.answer('create', 0, { post: post(9, { isMine: true, status: 'published' }) });
        expect(await publishing).toMatchObject({ status: 'failed' });
        expect(h.store.getState().posts).toEqual({});
        stop();
      }
    });

    it('signs the viewer’s own comment with the real role, not a test identity', () => {
      expect(wallPersonOf(member({ role: 'student', actingRole: 'student' }))).toEqual({ id: 'mem_me', displayName: '我的真名', avatarKey: null, role: 'superadmin', title: '系统管理员' });
    });
  });

  describe('deleting a post', () => {
    it('fades, then leaves every list; a refusal puts it back where it was', async () => {
      const h = harness();
      await openLatest(h, [post(3), post(2, { isMine: true, canDelete: true }), post(1)]);
      const deleting = h.store.getState().deletePost('w2');
      expect(h.store.getState().deleting.w2).toBe(true);
      await vi.advanceTimersByTimeAsync(WALL_DELETE_FADE_MS);
      expect(h.store.getState().lists[LATEST]?.ids).toEqual(['w3', 'w1']);
      h.fail('remove', 0, apiError(500, 'internal', '出错了，请稍后再试'));
      expect(await deleting).toBe(false);
      expect(h.store.getState().lists[LATEST]?.ids).toEqual(['w3', 'w2', 'w1']);
      expect(h.store.getState().deleting.w2).toBeUndefined();
    });

    it('stays gone after the server agreed, even against a page that left before', async () => {
      const h = harness();
      await openLatest(h, [post(2, { isMine: true, canDelete: true }), post(1)]);
      void h.store.getState().loadList('latest', 'refresh');
      const deleting = h.store.getState().deletePost('w2');
      h.answer('remove', 0, { ok: true });
      await vi.advanceTimersByTimeAsync(WALL_DELETE_FADE_MS);
      expect(await deleting).toBe(true);
      h.answer('feed', 1, feed([post(2), post(1)]));
      await flush();
      expect(h.store.getState().lists[LATEST]?.ids).toEqual(['w1']);
    });
  });

  describe('publishing', () => {
    it('keeps one clientId per draft, so a resend after a lost answer is the same post', async () => {
      const h = harness();
      h.store.getState().updateDraft({ body: '  喜欢你  ', to: ' 图书馆  三楼的你 ', theme: 'sage' });
      const first = h.store.getState().publish();
      expect(h.store.getState().publish()).toBe(first);
      h.fail('create', 0, new TypeError('Failed to fetch'));
      expect((await first).status).toBe('failed');
      const second = h.store.getState().publish();
      const body = { clientId: 'cli_00000001', category: 'crush', kind: 'confess', anonymous: true, body: '喜欢你', to: '图书馆 三楼的你', theme: 'sage' };
      expect(h.calls.create.map((call) => call.args[0])).toEqual([body, body]);
      h.answer('create', 1, { post: post(9, { isMine: true, status: 'pending', holds: ['contact'] }) });
      expect(await second).toMatchObject({ status: 'pending' });
      expect(h.store.getState().draft).toBeNull();
    });
  });

  describe('search', () => {
    const found = (posts: WallPost[], extra: Partial<WallSearchResponse> = {}): WallSearchResponse => ({ posts, nextCursor: null, viewer: VIEWER, ...extra });

    it('asks nothing below two characters, sends the cleaned words, and clears the results when they get short again', async () => {
      const h = harness();
      await h.store.getState().search(' 台 ', null);
      expect(h.calls.search).toHaveLength(0);
      expect(h.store.getState().lists.search).toBeUndefined();
      void h.store.getState().search('  台灯\n 二手 ', null);
      expect(h.calls.search[0]?.args).toEqual(['台灯 二手', null, null]);
      expect(h.store.getState().lists.search?.status).toBe('loading');
      h.answer('search', 0, found([post(2), post(1)], { nextCursor: 's1' }));
      await flush();
      expect(h.store.getState().searchQuery).toEqual({ q: '台灯 二手', category: null });
      expect(h.store.getState().lists.search).toMatchObject({ ids: ['w2', 'w1'], nextCursor: 's1', status: 'ready' });
      expect(h.store.getState().mediaToken).toBe('tok_media');
      await h.store.getState().search('台', null);
      expect(h.store.getState().searchQuery).toBeNull();
      expect(h.store.getState().lists.search).toBeUndefined();
      expect(h.calls.search).toHaveLength(1);
    });

    it('cuts the words at forty characters', () => {
      const h = harness();
      void h.store.getState().search('图'.repeat(50), 'ask');
      expect(h.calls.search[0]?.args).toEqual(['图'.repeat(40), 'ask', null]);
    });

    it('answers the same search from what is shown, and pages it', async () => {
      const h = harness();
      void h.store.getState().search('台灯', 'market');
      h.answer('search', 0, found([post(3)], { nextCursor: 's1' }));
      await flush();
      void h.store.getState().search('台灯', 'market');
      expect(h.calls.search).toHaveLength(1);
      void h.store.getState().loadMore('search');
      expect(h.calls.search[1]?.args).toEqual(['台灯', 'market', 's1']);
      h.answer('search', 1, found([post(2)]));
      await flush();
      expect(h.store.getState().lists.search).toMatchObject({ ids: ['w3', 'w2'], nextCursor: null });
    });

    it('starts new words from nothing and drops what the old search still had on its way', async () => {
      const h = harness();
      void h.store.getState().search('台灯', null);
      h.answer('search', 0, found([post(3)], { nextCursor: 's1' }));
      await flush();
      void h.store.getState().loadMore('search');
      void h.store.getState().search('台灯', 'market');
      expect(h.store.getState().lists.search).toMatchObject({ ids: [], status: 'loading' });
      expect(h.calls.search[2]?.args).toEqual(['台灯', 'market', null]);
      h.answer('search', 1, found([post(2)]));
      await flush();
      expect(h.store.getState().lists.search?.ids).toEqual([]);
      void h.store.getState().search('二手书', null);
      h.answer('search', 2, found([post(5)]));
      await flush();
      expect(h.store.getState().lists.search?.ids).toEqual([]);
      h.answer('search', 3, found([post(4)]));
      await flush();
      expect(h.store.getState().lists.search?.ids).toEqual(['w4']);
      expect(h.store.getState().searchQuery).toEqual({ q: '二手书', category: null });
    });

    it('keeps the words through a role change and asks again for the new role', async () => {
      const h = harness();
      void h.store.getState().search('台灯', null);
      h.answer('search', 0, found([post(3)]));
      await flush();
      h.store.getState().resetView();
      expect(h.store.getState().lists.search).toBeUndefined();
      expect(h.store.getState().searchQuery).toEqual({ q: '台灯', category: null });
      void h.store.getState().search('台灯', null);
      expect(h.calls.search).toHaveLength(2);
    });
  });

  describe('feeds by category', () => {
    it('asks for a chip and the open switch, and keeps each list apart', async () => {
      const h = harness();
      const key = wallFeedKey({ sort: 'latest', category: 'market', open: true });
      void h.store.getState().loadList(key);
      expect(h.calls.feed[0]?.args).toEqual(['latest', null, { category: 'market', open: true }]);
      h.answer('feed', 0, feed([sell(2)], { pinned: [sell(9, { pinned: true })], nextCursor: 'm1' }));
      await flush();
      void h.store.getState().loadMore(key);
      expect(h.calls.feed[1]?.args).toEqual(['latest', 'm1', { category: 'market', open: true }]);
      h.answer('feed', 1, feed([sell(1)]));
      await flush();
      expect(h.store.getState().lists[key]).toMatchObject({ pinned: ['w9'], ids: ['w2', 'w1'] });
      expect(h.store.getState().lists[LATEST]).toBeUndefined();
    });

    it('takes no pinned posts from 热门', async () => {
      const h = harness();
      void h.store.getState().loadList('hot');
      h.answer('feed', 0, feed([post(2)], { pinned: [post(9, { pinned: true })] }));
      await flush();
      expect(h.store.getState().lists[HOT]).toMatchObject({ pinned: [], ids: ['w2'] });
    });
  });

  describe('标记完成 and 擦亮', () => {
    const OPEN = wallFeedKey({ sort: 'latest', category: 'market', open: true });

    async function openListing(h: ReturnType<typeof harness>, posts: WallPost[]) {
      void h.store.getState().loadList(OPEN, 'refresh');
      h.answer('feed', h.calls.feed.length - 1, feed(posts));
      await flush();
    }

    it('marks a listing done with the server copy, once at a time, and says what it became', async () => {
      const h = harness();
      await openListing(h, [sell(2, mineOf), sell(1, mineOf)]);
      const resolving = h.store.getState().resolvePost('w2', true);
      expect(await h.store.getState().resolvePost('w2', true)).toBe(false);
      expect(h.calls.resolve.map((call) => call.args)).toEqual([['w2', true]]);
      h.answer('resolve', 0, { post: sell(2, { ...mineOf, state: 'resolved', resolvedAt: at(30) }) });
      expect(await resolving).toBe(true);
      expect(h.store.getState().posts.w2?.state).toBe('resolved');
      expect(h.store.getState().lists[OPEN]?.ids).toEqual(['w1']);
      expect(h.toasts).toEqual(['已标记为已出']);
      const reopening = h.store.getState().resolvePost('w2', false);
      h.answer('resolve', 1, { post: sell(2, mineOf) });
      expect(await reopening).toBe(true);
      expect(h.store.getState().lists[OPEN]?.ids).toEqual(['w2', 'w1']);
      expect(h.toasts[1]).toBe('已重新开放');
    });

    it('says what a listing became in English as the label reads, not lowercased', async () => {
      useLocaleStore.setState({ locale: 'en' });
      try {
        const h = harness();
        const wanted = (n: number, extra: Partial<WallPost> = {}) => sell(n, { kind: 'buy', ...mineOf, ...extra });
        await openListing(h, [wanted(2)]);
        const resolving = h.store.getState().resolvePost('w2', true);
        h.answer('resolve', 0, { post: wanted(2, { state: 'resolved', resolvedAt: at(30) }) });
        await resolving;
        expect(h.toasts).toEqual(['Marked: Got it']);
      } finally {
        useLocaleStore.setState({ locale: 'zh' });
      }
    });

    it('keeps the change over a page that left before it', async () => {
      const h = harness();
      await openListing(h, [sell(2, mineOf), sell(1, mineOf)]);
      void h.store.getState().loadList(OPEN, 'refresh');
      const resolving = h.store.getState().resolvePost('w2', true);
      h.answer('resolve', 0, { post: sell(2, { ...mineOf, state: 'resolved', resolvedAt: at(30) }) });
      await resolving;
      h.answer('feed', 1, feed([sell(2, mineOf), sell(1, mineOf)]));
      await flush();
      expect(h.store.getState().posts.w2?.state).toBe('resolved');
      expect(h.store.getState().lists[OPEN]?.ids).toEqual(['w1']);
    });

    it('bumps a listing to the top of 最新', async () => {
      const h = harness();
      await openListing(h, [sell(3), sell(2), sell(1, { ...mineOf, canBump: true })]);
      const bumping = h.store.getState().bumpPost('w1');
      expect(h.calls.bump[0]?.args).toEqual(['w1']);
      h.answer('bump', 0, { post: sell(1, { ...mineOf, bumpedAt: at(40), canBump: false, bumpAvailableAt: at(40 + 7 * 24 * 60) }) });
      expect(await bumping).toBe(true);
      expect(h.store.getState().lists[OPEN]?.ids).toEqual(['w1', 'w3', 'w2']);
      expect(h.store.getState().posts.w1?.canBump).toBe(false);
      expect(h.toasts).toEqual(['已擦亮']);
    });

    it('says why a bump was refused, and takes a post the server no longer has off the lists', async () => {
      const h = harness();
      await openListing(h, [sell(2, mineOf), sell(1, mineOf)]);
      const early = h.store.getState().bumpPost('w1');
      h.fail('bump', 0, apiError(409, 'wall_bump_early', '每 7 天只能擦亮一次'));
      expect(await early).toBe(false);
      expect(h.toasts).toEqual(['每 7 天只能擦亮一次']);
      expect(h.store.getState().lists[OPEN]?.ids).toEqual(['w2', 'w1']);
      const gone = h.store.getState().resolvePost('w2', true);
      h.fail('resolve', 0, apiError(404, 'wall_post_not_found', '这条帖子不存在或已被隐藏'));
      expect(await gone).toBe(false);
      expect(h.store.getState().lists[OPEN]?.ids).toEqual(['w1']);
    });
  });

  describe('comment voice by category', () => {
    it('signs by default under a listing, lets the viewer choose 匿名 for one comment, then goes back to the default', async () => {
      const h = harness();
      await openDetail(h, sell(1));
      h.store.getState().sendComment({ postId: 'w1', text: '还在吗', replyToCommentId: null });
      expect(h.store.getState().pendingComments.w1?.[0]).toMatchObject({ anonymous: false, voice: { kind: 'signed', person: ME } });
      expect(h.calls.comment[0]?.args[1]).toMatchObject({ anonymous: false });
      h.store.getState().setSigned('w1', false);
      h.store.getState().sendComment({ postId: 'w1', text: '我想要', replyToCommentId: null });
      expect(h.calls.comment[1]?.args[1]).toMatchObject({ anonymous: true });
      expect(h.store.getState().signed.w1).toBeUndefined();
      h.store.getState().sendComment({ postId: 'w1', text: '再问一下', replyToCommentId: null });
      expect(h.calls.comment[2]?.args[1]).toMatchObject({ anonymous: false });
    });

    it('replies signed and marked 楼主 under the viewer’s own signed post', async () => {
      const h = harness();
      await openDetail(h, sell(1, mineOf));
      h.store.getState().setSigned('w1', false);
      h.store.getState().sendComment({ postId: 'w1', text: '还在', replyToCommentId: null });
      expect(h.store.getState().pendingComments.w1?.[0]).toMatchObject({ anonymous: false, voice: { kind: 'signed', person: ME, op: true } });
      expect(h.calls.comment[0]?.args[1]).toMatchObject({ anonymous: false });
    });
  });

  describe('drafts', () => {
    const PHOTO: WallMedia = { key: `wall/${'a'.repeat(32)}.jpg`, previewKey: `wall/${'b'.repeat(32)}.jpg`, width: 800, height: 600 };
    const photo = (id: string, extra: Partial<WallDraftMedia> = {}): WallDraftMedia => ({ id, localUrl: `blob:${id}`, status: 'uploading', progress: 0, media: null, failure: null, ...extra });

    it('starts in a category with its first kind and identity, and follows a category change', () => {
      const h = harness();
      h.store.getState().startDraft('market');
      expect(h.store.getState().draft).toMatchObject({ clientId: 'cli_00000001', category: 'market', kind: 'sell', anonymous: false });
      h.store.getState().updateDraft({ category: 'vent' });
      expect(h.store.getState().draft).toMatchObject({ category: 'vent', kind: 'vent', anonymous: true });
      h.store.getState().updateDraft({ category: 'ask', anonymous: false });
      expect(h.store.getState().draft).toMatchObject({ category: 'ask', kind: 'question', anonymous: false });
      h.store.getState().updateDraft({ kind: 'sell' });
      expect(h.store.getState().draft?.kind).toBe('question');
      expect(h.store.getState().draft?.clientId).toBe('cli_00000001');
    });

    it('tracks photos, lets go of their thumbnails when they leave, and waits for uploads before sending', async () => {
      const h = harness();
      h.store.getState().startDraft('market');
      h.store.getState().updateDraft({ title: '台灯', details: { price: '40', area: 'utm' } });
      h.store.getState().addDraftMedia(photo('p1'));
      h.store.getState().addDraftMedia(photo('p2'));
      h.store.getState().addDraftMedia(photo('p1'));
      expect(h.store.getState().draft?.media.map((item) => item.id)).toEqual(['p1', 'p2']);
      expect(await h.store.getState().publish()).toMatchObject({ status: 'failed', code: 'wall_uploads_pending' });
      expect(h.calls.create).toHaveLength(0);
      h.store.getState().updateDraftMedia('p1', { status: 'done', progress: 1, media: PHOTO });
      h.store.getState().removeDraftMedia('p2');
      expect(h.deps.revokeUrl).toHaveBeenCalledWith('blob:p2');
      void h.store.getState().publish();
      expect(h.calls.create[0]?.args[0]).toEqual({
        clientId: 'cli_00000001',
        category: 'market',
        kind: 'sell',
        anonymous: false,
        body: '',
        title: '台灯',
        details: { price: 40, area: 'utm' },
        media: [PHOTO],
      });
      h.answer('create', 0, { post: sell(9, { isMine: true, status: 'published', clientId: 'cli_00000001' }) });
      await flush();
      expect(h.store.getState().draft).toBeNull();
      expect(h.deps.revokeUrl).toHaveBeenCalledWith('blob:p1');
    });

    it('says which field is missing before sending', async () => {
      const h = harness();
      h.store.getState().startDraft('market');
      h.store.getState().updateDraft({ title: '台灯', details: { area: 'utm' } });
      expect(await h.store.getState().publish()).toEqual({ status: 'failed', message: '请填写价格', code: 'wall_details_invalid' });
    });

    it('names a field the way its row does, and says an end date must come after the move-in date', async () => {
      const h = harness();
      h.store.getState().startDraft('market');
      h.store.getState().updateDraft({ kind: 'buy', title: '想收台灯', details: { price: '四十', area: 'utm' } });
      expect(await h.store.getState().publish()).toMatchObject({ status: 'failed', message: '预算填写不正确' });
      h.store.getState().startDraft('housing');
      h.store.getState().updateDraft({ kind: 'sublet', title: '暑假转租', details: { rent: '850', area: 'erin_mills', room: 'master', start: '2027-05-01', end: '2027-04-01' } });
      expect(await h.store.getState().publish()).toMatchObject({ status: 'failed', message: '结束日期要晚于起租日期' });
      expect(h.calls.create).toHaveLength(0);
    });

    it('waits for photos still uploading, and says so', async () => {
      const h = harness();
      h.store.getState().startDraft('lost');
      h.store.getState().updateDraft({ title: '丢了学生卡', details: { place: '图书馆', date: '2026-11-30' } });
      h.store.getState().addDraftMedia(photo('p1'));
      expect(await h.store.getState().publish()).toMatchObject({ status: 'failed', message: '图片还在上传，请稍候', code: 'wall_uploads_pending' });
    });

    describe('identity through a category switch (WEB-01)', () => {
      it('keeps an anonymous draft anonymous, even into 失物, whose default is signed', () => {
        const h = harness();
        h.store.getState().startDraft('ask');
        expect(h.store.getState().draft?.anonymous).toBe(true);
        h.store.getState().updateDraft({ body: '学生卡丢了', category: 'lost' });
        expect(h.store.getState().draft).toMatchObject({ category: 'lost', anonymous: true, body: '学生卡丢了' });
        h.store.getState().updateDraft({ category: 'vent' });
        expect(h.store.getState().draft?.anonymous).toBe(true);
      });

      it('signs a draft only where the category must be signed', () => {
        const h = harness();
        h.store.getState().startDraft('vent');
        h.store.getState().updateDraft({ category: 'market' });
        expect(h.store.getState().draft).toMatchObject({ category: 'market', anonymous: false });
      });

      it('gives an unconfirmed signed draft the new category’s default', () => {
        const h = harness();
        h.store.getState().startDraft('lost');
        expect(h.store.getState().draft?.anonymous).toBe(false);
        h.store.getState().updateDraft({ category: 'crush' });
        expect(h.store.getState().draft?.anonymous).toBe(true);
        h.store.getState().startDraft('market');
        h.store.getState().updateDraft({ category: 'lost' });
        expect(h.store.getState().draft?.anonymous).toBe(false);
        expect(h.store.getState().draft?.signedConfirmed).toBeUndefined();
      });

      it('keeps 实名 the member chose and confirmed in this draft, and only in this draft', () => {
        const h = harness();
        h.store.getState().startDraft('ask');
        h.store.getState().updateDraft({ anonymous: false });
        expect(h.store.getState().draft).toMatchObject({ anonymous: false, signedConfirmed: true });
        h.store.getState().updateDraft({ category: 'vent' });
        expect(h.store.getState().draft).toMatchObject({ category: 'vent', anonymous: false });
        h.store.getState().startDraft('ask');
        expect(h.store.getState().draft?.signedConfirmed).toBeUndefined();
        h.store.getState().updateDraft({ category: 'lost' });
        h.store.getState().updateDraft({ anonymous: false });
        // 实名 in 失物 needs no confirm, so it does not count as one.
        // 失物的「实名」不需要确认，因此不算确认过。
        expect(h.store.getState().draft?.signedConfirmed).toBeUndefined();
        h.store.getState().updateDraft({ category: 'crush' });
        expect(h.store.getState().draft?.anonymous).toBe(true);
      });

      it('lets the caller say the identity, which the switch then keeps', () => {
        const h = harness();
        h.store.getState().startDraft('ask');
        h.store.getState().updateDraft({ category: 'lost', anonymous: false });
        expect(h.store.getState().draft?.anonymous).toBe(false);
      });

      it('agrees with the rule for every pair of categories', () => {
        expect(wallSwitchedIdentity({ anonymous: true }, 'housing')).toBe(false);
        expect(wallSwitchedIdentity({ anonymous: true }, 'lost')).toBe(true);
        expect(wallSwitchedIdentity({ anonymous: false }, 'lost')).toBe(false);
        expect(wallSwitchedIdentity({ anonymous: false }, 'ask')).toBe(true);
        expect(wallSwitchedIdentity({ anonymous: false, signedConfirmed: true }, 'ask')).toBe(false);
      });
    });

    it('lets go of every thumbnail when the draft is cleared', () => {
      const h = harness();
      h.store.getState().startDraft('lost');
      h.store.getState().addDraftMedia(photo('p1'));
      h.store.getState().clearDraft();
      expect(h.store.getState().draft).toBeNull();
      expect(h.deps.revokeUrl).toHaveBeenCalledWith('blob:p1');
    });

    it('hands a photo to the upload with its progress and cancel', async () => {
      const h = harness();
      const file = new Blob(['x'], { type: 'image/jpeg' });
      const controller = new AbortController();
      const onProgress = vi.fn();
      const uploading = h.store.getState().uploadImage(file, { signal: controller.signal, onProgress });
      expect(h.calls.upload[0]?.args).toEqual([file, { signal: controller.signal, onProgress }]);
      h.answer('upload', 0, { key: PHOTO.key, width: 800, height: 600 });
      expect(await uploading).toEqual({ key: PHOTO.key, width: 800, height: 600 });
    });
  });

  describe('media token renewal (WEB-02)', () => {
    /** A token as the API signs it: base64url(JSON payload).signature, exp in ms. */
    /** 与接口签发的格式相同的令牌：base64url(JSON 负载).签名，exp 为毫秒。 */
    const token = (exp: number, tag = 'x') => `${Buffer.from(JSON.stringify({ kind: 'member', member: 'mem_me', exp, tag })).toString('base64url')}.sig`;
    const now = () => Date.now();
    const withPhoto = (n: number, extra: Partial<WallMedia> = {}): WallPost =>
      post(n, { media: [{ key: `wall/${'c'.repeat(32)}.jpg`, previewKey: `wall/${'d'.repeat(32)}.jpg`, width: 800, height: 600, ...extra }] });

    it('takes 我的帖子’s own media token, with no load of the wall for one', async () => {
      const h = harness();
      void h.store.getState().loadList('mine');
      h.answer('mine', 0, { posts: [sell(1, mineOf)], nextCursor: null, mediaToken: 'tok_mine' });
      await flush();
      expect(h.store.getState().mediaToken).toBe('tok_mine');
      expect(h.calls.feed).toHaveLength(0);
    });

    it('asks for nothing while the token is good for a while yet', async () => {
      const h = harness();
      await openLatest(h, [withPhoto(1)], { viewer: { ...VIEWER, mediaToken: token(now() + 6 * 3_600_000) } });
      await h.store.getState().renewMediaToken();
      expect(h.calls.mine).toHaveLength(0);
    });

    it('renews a token about to run out, with the fresh photos of posts already shown', async () => {
      const h = harness();
      const own = sell(2, { ...mineOf, status: 'pending', media: [{ key: `wall/${'e'.repeat(32)}.jpg`, previewKey: `wall/${'f'.repeat(32)}.jpg`, width: 1, height: 1, token: 'own_old' }] });
      await openLatest(h, [withPhoto(1)], { viewer: { ...VIEWER, mediaToken: token(now() + 5 * 60_000) } });
      void h.store.getState().loadList('mine');
      h.answer('mine', 0, { posts: [own], nextCursor: null, mediaToken: token(now() + 5 * 60_000) });
      await flush();
      h.store.getState().toggleLike('w1');
      const likeCount = h.like('w1').likeCount;
      const renewing = h.store.getState().renewMediaToken();
      expect(h.store.getState().renewMediaToken()).toBe(renewing);
      expect(h.calls.mine).toHaveLength(2);
      const fresh = token(now() + 30 * 3_600_000, 'new');
      h.answer('mine', 1, { posts: [{ ...own, media: [{ ...own.media[0]!, token: 'own_new' }], likeCount: 99 }], nextCursor: null, mediaToken: fresh });
      await renewing;
      expect(h.store.getState().mediaToken).toBe(fresh);
      expect(h.store.getState().posts.w2?.media[0]?.token).toBe('own_new');
      // Only the photos move.
      // 只有照片改变。
      expect(h.store.getState().posts.w2?.likeCount).toBe(own.likeCount);
      expect(h.like('w1').likeCount).toBe(likeCount);
    });

    it('renews a missing token only when photos are shown and nothing on its way brings one', async () => {
      const h = harness();
      await h.store.getState().renewMediaToken();
      expect(h.calls.mine).toHaveLength(0);
      await openLatest(h, [withPhoto(1)], { viewer: { ...VIEWER, mediaToken: '' } });
      expect(h.store.getState().mediaToken).toBeNull();
      void h.store.getState().loadDetail('w1');
      void h.store.getState().renewMediaToken();
      expect(h.calls.mine).toHaveLength(0);
      h.answer('post', 0, { post: withPhoto(1), comments: [], viewer: { ...VIEWER, mediaToken: '' } });
      await flush();
      void h.store.getState().renewMediaToken();
      expect(h.calls.mine).toHaveLength(1);
    });

    it('renews after an image failed at most once a minute, so a photo that is gone cannot loop', async () => {
      const h = harness();
      await openLatest(h, [withPhoto(1)], { viewer: { ...VIEWER, mediaToken: token(now() + 6 * 3_600_000) } });
      void h.store.getState().renewMediaToken({ force: true });
      h.answer('mine', 0, { posts: [], nextCursor: null, mediaToken: 'tok_2' });
      await flush();
      expect(h.store.getState().mediaToken).toBe('tok_2');
      await h.store.getState().renewMediaToken({ force: true });
      expect(h.calls.mine).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(60_000);
      void h.store.getState().renewMediaToken({ force: true });
      expect(h.calls.mine).toHaveLength(2);
    });

    it('drops a renewal that answers after a sign-out or a role change, and forgets the old role’s token', async () => {
      const self = { id: 'mem_me', displayName: '我的真名', role: 'president', avatarKey: null } as MemberSelf;
      useSessionStore.setState({ token: 'tok', member: self, mediaToken: null });
      const h = harness();
      const stop = bindWallToSession(h.store);
      try {
        await openLatest(h, [withPhoto(1)], { viewer: { ...VIEWER, canModerate: true, mediaToken: 'tok_moderator' } });
        void h.store.getState().renewMediaToken({ force: true });
        useSessionStore.setState({ member: { ...self, role: 'student' } });
        expect(h.store.getState().mediaToken).toBeNull();
        h.answer('mine', 0, { posts: [], nextCursor: null, mediaToken: 'tok_moderator_2' });
        await flush();
        expect(h.store.getState().mediaToken).toBeNull();
      } finally {
        stop();
        useSessionStore.setState({ token: null, member: null, mediaToken: null });
      }
    });
  });

  describe('notices', () => {
    it('marks everything read once loaded and clears the badge', async () => {
      const h = harness();
      void h.store.getState().loadNotices();
      h.answer('notices', 0, {
        notices: [{ id: 'n1', kind: 'like', createdAt: at(1), read: false, postId: 'w1', commentId: null, actor: null, text: null, postExcerpt: '表白 1' }],
        nextCursor: null,
      });
      await flush();
      expect(h.calls.markNoticesRead).toHaveLength(1);
      expect(h.store.getState().notices.items[0]?.read).toBe(false);
      h.answer('markNoticesRead', 0, { ok: true });
      await flush();
      expect(h.deps.badge.setUnread).toHaveBeenCalledWith(0);
    });
  });
});
