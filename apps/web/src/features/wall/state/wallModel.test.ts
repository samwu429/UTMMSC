import { describe, expect, it } from 'vitest';
import type { WallComment, WallPerson, WallPost } from '@utmmsc/shared';
import { WALL_MINE_PATH, afterWallPublish, initialWallState, wallPostPath, type LocalWallComment, type WallState } from '../model';
import {
  LIKE_RETRIES,
  appendPage,
  applyDetail,
  applyFirstPage,
  commentViews,
  commentsSigned,
  confirmComment,
  effectiveLike,
  forgetHiddenComment,
  hideComment,
  hidePost,
  insertPublished,
  likeFailed,
  likeSettled,
  likeStarted,
  localVoiceFor,
  markCommentHidden,
  removePost,
  restoreHiddenComment,
  restoreHiddenPost,
  setPinned,
  setSigned,
  tapLike,
  wakeLikes,
} from './wallModel';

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

const ME: WallPerson = { id: 'mem_me', displayName: '我', avatarKey: 'avatar/mem_me/a.jpg', role: 'student', title: null };

function local(clientId: string, extra: Partial<LocalWallComment> = {}): LocalWallComment {
  return {
    clientId,
    postId: 'w1',
    body: '你好',
    anonymous: true,
    voice: { kind: 'anonymous', alias: null },
    replyTo: null,
    createdAt: at(50),
    status: 'sending',
    failure: null,
    retryable: true,
    autoRetried: false,
    ...extra,
  };
}

function loaded(posts: WallPost[], state: WallState = initialWallState()): WallState {
  return applyFirstPage(state, 'latest', { posts, nextCursor: null }, 1);
}

describe('wall lists', () => {
  it('replaces page 1, keeps pinned apart, and appends next pages once per id', () => {
    let state = applyFirstPage(initialWallState(), 'latest', { pinned: [post(9, { pinned: true })], posts: [post(3), post(2), post(9)], nextCursor: 'c1' }, 1);
    expect(state.lists.latest).toMatchObject({ pinned: ['w9'], ids: ['w3', 'w2'], nextCursor: 'c1', status: 'ready' });
    state = appendPage(state, 'latest', { posts: [post(2), post(1)], nextCursor: null });
    expect(state.lists.latest?.ids).toEqual(['w3', 'w2', 'w1']);
  });

  it('keeps an unchanged post object, so cards do not re-render', () => {
    const first = loaded([post(1)]);
    const again = loaded([post(1)], first);
    expect(again.posts.w1).toBe(first.posts.w1);
  });

  it('keeps a confirmed 心动 over an older page', () => {
    let state = loaded([post(1)]);
    state = likeSettled(likeStarted(tapLike(state, 'w1').state, 'w1'), 'w1', { likedByMe: true, likeCount: 1 }).state;
    state = applyFirstPage(state, 'latest', { posts: [post(1)], nextCursor: null }, 2, new Set(['w1']));
    expect(state.posts.w1).toMatchObject({ likedByMe: true, likeCount: 1 });
  });

  it('puts a published post on 最新 and 我的表白, and a held one on 我的表白 only', () => {
    let state = applyFirstPage(loaded([post(1)]), 'mine', { posts: [], nextCursor: null }, 1);
    state = insertPublished(state, post(2, { isMine: true, status: 'published' }));
    state = insertPublished(state, post(3, { isMine: true, status: 'pending', holdReason: 'contact' }));
    expect(state.lists.latest?.ids).toEqual(['w2', 'w1']);
    expect(state.lists.mine?.ids).toEqual(['w3', 'w2']);
  });
});

describe('wall 心动', () => {
  it('flips the wish at once and sends only when nothing is in flight', () => {
    let state = loaded([post(1, { likeCount: 4 })]);
    const first = tapLike(state, 'w1');
    expect(first.send).toBe(true);
    state = likeStarted(first.state, 'w1');
    expect(effectiveLike(state.posts.w1 as WallPost, state.likes.w1)).toEqual({ liked: true, likeCount: 5 });
    const second = tapLike(state, 'w1');
    expect(second.send).toBe(false);
    expect(effectiveLike(second.state.posts.w1 as WallPost, second.state.likes.w1)).toEqual({ liked: false, likeCount: 4 });
  });

  it('lets the last tap win: an answer that differs from it asks for one more request', () => {
    let state = likeStarted(tapLike(loaded([post(1)]), 'w1').state, 'w1');
    state = tapLike(state, 'w1').state;
    const settled = likeSettled(state, 'w1', { likedByMe: true, likeCount: 1 });
    expect(settled.resend).toBe(true);
    expect(settled.state.likes.w1).toMatchObject({ desired: false, confirmed: true, inFlight: false });
    expect(effectiveLike(settled.state.posts.w1 as WallPost, settled.state.likes.w1)).toEqual({ liked: false, likeCount: 0 });
  });

  it('retries a failure, then goes back to what the server said; a final refusal goes back at once', () => {
    let state = likeStarted(tapLike(loaded([post(1)]), 'w1').state, 'w1');
    for (let attempt = 1; attempt <= LIKE_RETRIES; attempt += 1) {
      const result = likeFailed(state, 'w1', false);
      expect(result.retry).toBe(true);
      state = likeStarted(result.state, 'w1');
    }
    const last = likeFailed(state, 'w1', false);
    expect(last).toMatchObject({ retry: false, reverted: true });
    expect(last.state.likes.w1).toBeUndefined();

    const refused = likeFailed(likeStarted(tapLike(loaded([post(1)]), 'w1').state, 'w1'), 'w1', false, true);
    expect(refused).toMatchObject({ retry: false, reverted: true });
  });

  it('waits offline and wakes on online', () => {
    const offline = { ...loaded([post(1)]), online: false };
    const tapped = tapLike(offline, 'w1');
    expect(tapped.send).toBe(false);
    expect(tapped.state.likes.w1?.waiting).toBe(true);
    const woken = wakeLikes({ ...tapped.state, online: true });
    expect(woken.send).toEqual(['w1']);
  });
});

describe('wall comments', () => {
  it('shows the viewer as 楼主 on their own post, whatever they chose', () => {
    expect(localVoiceFor({ isMine: true }, [], false, ME)).toEqual({ kind: 'anonymous', alias: 0 });
    expect(localVoiceFor({ isMine: true }, [], true, ME)).toEqual({ kind: 'anonymous', alias: 0 });
  });

  it('reuses the alias of the viewer’s earlier anonymous comment, else none yet, never the viewer', () => {
    const earlier = [comment('c1', 1, { voice: { kind: 'anonymous', alias: 3 } }), comment('c2', 2, { voice: { kind: 'anonymous', alias: 5 }, isMine: true })];
    expect(localVoiceFor({ isMine: false }, earlier, true, ME)).toEqual({ kind: 'anonymous', alias: 5 });
    expect(localVoiceFor({ isMine: false }, earlier.slice(0, 1), true, ME)).toEqual({ kind: 'anonymous', alias: null });
    // The viewer's own signed comment does not lend its name to an anonymous one.
    // 查看者自己的实名评论不会把名字借给匿名评论。
    const signedBefore = [comment('c3', 3, { voice: { kind: 'signed', person: ME }, isMine: true })];
    expect(localVoiceFor({ isMine: false }, signedBefore, true, ME)).toEqual({ kind: 'anonymous', alias: null });
  });

  it('signs only when the viewer chose it and only on someone else’s post', () => {
    expect(localVoiceFor({ isMine: false }, [], false, ME)).toEqual({ kind: 'signed', person: ME });
    let state = loaded([post(1), post(2, { isMine: true })]);
    state = setSigned(setSigned(state, 'w1', true), 'w2', true);
    expect(commentsSigned(state, 'w1')).toBe(true);
    expect(commentsSigned(state, 'w2')).toBe(false);
    expect(commentsSigned(setSigned(state, 'w1', false), 'w1')).toBe(false);
  });

  it('lets the server copy replace the local one under the same row key, with the server count', () => {
    let state = applyDetail(loaded([post(1, { commentCount: 1 })]), 'w1', { post: post(1, { commentCount: 1 }), comments: [comment('c1', 1)] }, 1);
    state = { ...state, pendingComments: { w1: [local('cli_1')] } };
    const before = commentViews(state.details.w1?.comments ?? [], state.pendingComments.w1);
    expect(before.map((view) => view.key)).toEqual(['c1', 'local:cli_1']);
    state = confirmComment(state, 'w1', 'cli_1', { comment: comment('c2', 51, { isMine: true, clientId: 'cli_1', voice: { kind: 'anonymous', alias: 2 } }), commentCount: 2 });
    const after = commentViews(state.details.w1?.comments ?? [], state.pendingComments.w1);
    expect(after.map((view) => view.key)).toEqual(['c1', 'local:cli_1']);
    expect(state.pendingComments.w1).toBeUndefined();
    expect(state.posts.w1?.commentCount).toBe(2);
  });

  it('shows a comment once when the server lists it while its local copy still waits (its own answer was lost)', () => {
    let state = applyDetail(loaded([post(1)]), 'w1', { post: post(1), comments: [] }, 1);
    state = { ...state, pendingComments: { w1: [local('cli_1', { status: 'failed', failure: '出错了' }), local('cli_2')] } };
    const stored = comment('c7', 7, { isMine: true, clientId: 'cli_1' });
    // The rows never carry the same key twice, even before the store tidies the pending list.
    // 即使在 store 整理等待列表之前，各行也不会出现重复的 key。
    const views = commentViews([stored], state.pendingComments.w1);
    expect(views.map((view) => view.key)).toEqual(['local:cli_1', 'local:cli_2']);
    expect(views.map((view) => view.type)).toEqual(['server', 'local']);
    // A detail answer that has it takes the failed copy off the pending list, so 发送失败 and the update hold go.
    // 包含它的详情回复会把失败的副本从等待列表中拿掉，「发送失败」和更新保持因此一并消失。
    state = applyDetail(state, 'w1', { post: post(1, { commentCount: 1 }), comments: [stored] }, 2);
    expect(state.pendingComments.w1?.map((item) => item.clientId)).toEqual(['cli_2']);
  });

  it('marks a comment a moderator hid in place, and moves the count only once', () => {
    let state = applyDetail(loaded([post(1, { commentCount: 2 })]), 'w1', { post: post(1, { commentCount: 2 }), comments: [comment('c1', 1), comment('c2', 2)] }, 1);
    const hidden = { at: at(9), reason: '不友善' };
    state = markCommentHidden(state, 'w1', 'c1', hidden, { count: true });
    expect(state.details.w1?.comments.map((item) => item.id)).toEqual(['c1', 'c2']);
    expect(state.details.w1?.comments[0]?.hidden).toEqual(hidden);
    expect(state.posts.w1?.commentCount).toBe(1);
    // Laid again over a late answer, it changes nothing that already agrees.
    // 在迟到的回复上再次应用时，已经一致的部分不会改变。
    expect(markCommentHidden(state, 'w1', 'c1', hidden, { count: true })).toBe(state);
    state = markCommentHidden(state, 'w1', 'c1', null, { count: true });
    expect(state.details.w1?.comments[0]).not.toHaveProperty('hidden');
    expect(state.posts.w1?.commentCount).toBe(2);
    const late = markCommentHidden(state, 'w1', 'c2', hidden);
    expect(late.details.w1?.comments[1]?.hidden).toEqual(hidden);
    expect(late.posts.w1?.commentCount).toBe(2);
  });

  it('keeps a comment confirmed while an older detail request was out', () => {
    let state = applyDetail(loaded([post(1)]), 'w1', { post: post(1), comments: [] }, 1);
    state = confirmComment(state, 'w1', 'cli_1', { comment: comment('c9', 9, { isMine: true }), commentCount: 1 });
    state = applyDetail(state, 'w1', { post: post(1), comments: [comment('c1', 1)] }, 2, { sentMeanwhile: new Set(['c9']) });
    expect(state.details.w1?.comments.map((item) => item.id)).toEqual(['c1', 'c9']);
  });

  it('rolls a refused comment deletion back to its place and count', () => {
    let state = applyDetail(loaded([post(1, { commentCount: 3 })]), 'w1', { post: post(1, { commentCount: 3 }), comments: [comment('c1', 1), comment('c2', 2), comment('c3', 3)] }, 1);
    state = hideComment(state, 'w1', 'c2');
    expect(state.details.w1?.comments.map((item) => item.id)).toEqual(['c1', 'c3']);
    expect(state.posts.w1?.commentCount).toBe(2);
    const back = restoreHiddenComment(state, 'c2');
    expect(back.details.w1?.comments.map((item) => item.id)).toEqual(['c1', 'c2', 'c3']);
    expect(back.posts.w1?.commentCount).toBe(3);
    const kept = forgetHiddenComment(state, 'c2', 2);
    expect(kept.deletedComments.c2).toBeUndefined();
    expect(kept.posts.w1?.commentCount).toBe(2);
  });
});

describe('wall pins', () => {
  it('puts a pinned post first among the pinned ones and takes it out of the stream', () => {
    let state = applyFirstPage(initialWallState(), 'latest', { pinned: [post(9, { pinned: true })], posts: [post(4), post(3), post(2)], nextCursor: null }, 1);
    state = setPinned(state, 'w3', true);
    expect(state.lists.latest).toMatchObject({ pinned: ['w3', 'w9'], ids: ['w4', 'w2'] });
    expect(state.posts.w3?.pinned).toBe(true);
    expect(setPinned(state, 'w3', true)).toBe(state);
  });

  it('puts an unpinned post back at its place in time, or leaves it to a later page', () => {
    let state = applyFirstPage(initialWallState(), 'latest', { pinned: [post(3, { pinned: true }), post(1, { pinned: true })], posts: [post(5), post(4), post(2)], nextCursor: 'c1' }, 1);
    state = setPinned(state, 'w3', false);
    expect(state.lists.latest).toMatchObject({ pinned: ['w1'], ids: ['w5', 'w4', 'w3', 'w2'] });
    expect(state.posts.w3?.pinned).toBe(false);
    // Older than everything loaded while more pages remain: the page that holds it brings it.
    // 比已加载的都旧且还有后续分页：由包含它的那一页带上它。
    state = setPinned(state, 'w1', false);
    expect(state.lists.latest).toMatchObject({ pinned: [], ids: ['w5', 'w4', 'w3', 'w2'] });
    expect(state.posts.w1?.pinned).toBe(false);
  });

  it('marks a post pinned even when 最新 is not loaded, and leaves other lists in place', () => {
    let state = applyFirstPage(initialWallState(), 'hot', { posts: [post(2), post(1)], nextCursor: null }, 1);
    state = setPinned(state, 'w1', true);
    expect(state.posts.w1?.pinned).toBe(true);
    expect(state.lists.hot?.ids).toEqual(['w2', 'w1']);
    expect(state.lists.latest).toBeUndefined();
  });
});

describe('after 发布', () => {
  it('opens the post or 我的表白 while the composer is open, and moves nobody once it was left', () => {
    expect(afterWallPublish({ status: 'published', postId: 'w1' }, true)).toEqual({ go: wallPostPath('w1'), toast: null });
    expect(afterWallPublish({ status: 'pending', postId: 'w1' }, true)).toEqual({ go: WALL_MINE_PATH, toast: 'review' });
    expect(afterWallPublish({ status: 'published', postId: 'w1' }, false)).toEqual({ go: null, toast: 'posted' });
    expect(afterWallPublish({ status: 'pending', postId: 'w1' }, false)).toEqual({ go: null, toast: 'review' });
  });
});

describe('wall post deletion', () => {
  it('takes the post off every list and puts it back where it was when refused', () => {
    let state = applyFirstPage(initialWallState(), 'latest', { pinned: [], posts: [post(3), post(2), post(1)], nextCursor: null }, 1);
    state = applyFirstPage(state, 'hot', { posts: [post(2), post(3)], nextCursor: null }, 1);
    state = hidePost(state, 'w2');
    expect(state.lists.latest?.ids).toEqual(['w3', 'w1']);
    expect(state.lists.hot?.ids).toEqual(['w3']);
    const back = restoreHiddenPost(state, 'w2');
    expect(back.lists.latest?.ids).toEqual(['w3', 'w2', 'w1']);
    expect(back.lists.hot?.ids).toEqual(['w2', 'w3']);
    expect(back.deletedPosts.w2).toBeUndefined();
  });

  it('keeps a post being deleted out of a page that arrives meanwhile', () => {
    let state = loaded([post(2), post(1)]);
    state = hidePost(state, 'w2');
    state = applyFirstPage(state, 'latest', { posts: [post(2), post(1)], nextCursor: null }, 2);
    expect(state.lists.latest?.ids).toEqual(['w1']);
  });

  it('marks the detail unavailable when the post is gone', () => {
    let state = applyDetail(loaded([post(1)]), 'w1', { post: post(1), comments: [] }, 1);
    state = removePost(state, 'w1');
    expect(state.lists.latest?.ids).toEqual([]);
    expect(state.details.w1?.status).toBe('unavailable');
  });
});
