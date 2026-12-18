import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MemberSelf, WallComment, WallFeedResponse, WallPerson, WallPost, WallViewer } from '@utmmsc/shared';
import { createUpdateHolds } from '../../../app/pwa';
import { ApiClientError } from '../../../shared/api/errors';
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
  type WallStoreApi,
  type WallStoreDeps,
} from './wallStore';
import { effectiveLike } from './wallModel';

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
    body: `表白 ${n}`,
    to: null,
    theme: 'plum',
    createdAt: at(n),
    pinned: false,
    likeCount: 0,
    likedByMe: false,
    commentCount: 0,
    isMine: false,
    canDelete: false,
    canReport: true,
    canInteract: true,
    canModerate: false,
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

const VIEWER: WallViewer = { mutedUntil: null, muteReason: null, canModerate: false, canReveal: false, canAudit: false, canManage: false, reviewMode: 'off', postsLeft: 5 };

const feed = (posts: WallPost[], extra: Partial<WallFeedResponse> = {}): WallFeedResponse => ({ pinned: [], posts, nextCursor: null, viewer: VIEWER, ...extra });
const apiError = (status: number, code: string, message = '出错了') => new ApiClientError(status, code, message);

/** A store over a fake API whose every call waits until the test answers it. */
/** 基于替身接口的 store，每次接口调用都等测试给出回复。 */
function harness() {
  const calls: Record<Method, Call[]> = {
    feed: [],
    mine: [],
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

async function openLatest(h: ReturnType<typeof harness>, posts: WallPost[], extra: Partial<WallFeedResponse> = {}) {
  void h.store.getState().loadList('latest', 'refresh');
  h.answer('feed', h.calls.feed.length - 1, feed(posts, extra));
  await flush();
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
      expect(h.store.getState().lists.latest?.ids).toEqual(['w2', 'w1']);
    });

    it('shares a load in flight and reuses a fresh list when opened again', async () => {
      const h = harness();
      void h.store.getState().loadList('hot');
      void h.store.getState().loadList('hot');
      expect(h.calls.feed).toHaveLength(1);
      expect(h.calls.feed[0]?.args).toEqual(['hot', null]);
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
      expect(h.store.getState().lists.latest?.ids).toEqual(['w4', 'w3']);
      expect(h.store.getState().lists.latest?.nextCursor).toBe('c2');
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
      expect(h.store.getState().lists.latest).toBeUndefined();
      expect(h.store.getState().posts).toEqual({});
    });

    it('marks the detail unavailable on the one 404 and takes the post off the lists', async () => {
      const h = harness();
      await openLatest(h, [post(1)]);
      void h.store.getState().loadDetail('w1', 'refresh');
      h.fail('post', 0, apiError(404, 'wall_post_not_found', '这条表白不存在或已被隐藏'));
      await flush();
      expect(h.store.getState().details.w1?.status).toBe('unavailable');
      expect(h.store.getState().lists.latest?.ids).toEqual([]);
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
      expect(h.toasts).toEqual(['评论里不能留联系方式，可以直接私信对方']);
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
      expect(h.store.getState().lists.latest).toMatchObject({ pinned: ['w2'], ids: ['w3', 'w1'] });
      expect(h.store.getState().posts.w2?.pinned).toBe(true);
      // A page 1 that left before the pin does not take it back.
      // 置顶之前发出的第一页请求不会把它撤回。
      h.answer('feed', 1, feed([post(3, { canModerate: true }), post(2, { canModerate: true }), post(1, { canModerate: true })]));
      await flush();
      expect(h.store.getState().lists.latest).toMatchObject({ pinned: ['w2'], ids: ['w3', 'w1'] });

      const unpinning = h.store.getState().pinPost('w2', false);
      h.answer('unpinPost', 0, { ok: true });
      expect(await unpinning).toBe(true);
      expect(h.store.getState().lists.latest).toMatchObject({ pinned: [], ids: ['w3', 'w2', 'w1'] });
      expect(h.toasts).toEqual(['已置顶', '已取消置顶']);
    });

    it('says so when every pin is taken, and changes nothing', async () => {
      const h = harness();
      await openLatest(h, [post(2, { canModerate: true }), post(1, { canModerate: true })]);
      const pinning = h.store.getState().pinPost('w1', true);
      h.fail('pinPost', 0, apiError(409, 'wall_pin_limit', '最多置顶 3 条'));
      expect(await pinning).toBe(false);
      expect(h.toasts).toEqual(['最多置顶 3 条']);
      expect(h.store.getState().lists.latest).toMatchObject({ pinned: [], ids: ['w2', 'w1'] });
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
      expect(h.store.getState().draft).toEqual({ clientId: 'cli_00000001', body: '喜欢你', to: '图书馆三楼的你', theme: 'sage' });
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
      expect(h.store.getState().lists.latest?.status).toBe('loading');
      expect(h.store.getState().lists.mine?.status).toBe('loading');
      expect(h.store.getState().details.w1?.status).toBe('loading');
      expect(h.store.getState().posts).toEqual({});
      expect(h.store.getState().viewer).toBeNull();

      h.answer('feed', 1, feed([post(1)]));
      h.answer('mine', 1, { posts: [], nextCursor: null });
      h.answer('post', 1, { post: post(1), comments: [], viewer: VIEWER });
      await flush();
      expect(h.store.getState().lists.latest).toMatchObject({ status: 'ready', ids: ['w1'] });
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
      expect(h.store.getState().lists.latest).toMatchObject({ ids: ['w3'], nextCursor: 'c1', more: 'idle' });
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
      expect(h.store.getState().lists.latest?.ids).toEqual(['w3', 'w1']);
      h.fail('remove', 0, apiError(500, 'internal', '出错了，请稍后再试'));
      expect(await deleting).toBe(false);
      expect(h.store.getState().lists.latest?.ids).toEqual(['w3', 'w2', 'w1']);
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
      expect(h.store.getState().lists.latest?.ids).toEqual(['w1']);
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
      expect(h.calls.create.map((call) => call.args[0])).toEqual([
        { clientId: 'cli_00000001', body: '喜欢你', to: '图书馆 三楼的你', theme: 'sage' },
        { clientId: 'cli_00000001', body: '喜欢你', to: '图书馆 三楼的你', theme: 'sage' },
      ]);
      h.answer('create', 1, { post: post(9, { isMine: true, status: 'pending', holdReason: 'contact' }) });
      expect(await second).toMatchObject({ status: 'pending' });
      expect(h.store.getState().draft).toBeNull();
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
