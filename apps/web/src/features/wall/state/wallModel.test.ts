import { describe, expect, it } from 'vitest';
import type { WallComment, WallMedia, WallPerson, WallPost, WallViewer } from '@utmmsc/shared';
import {
  WALL_LATEST_KEY,
  WALL_MINE_PATH,
  afterWallPublish,
  initialWallState,
  newWallDraft,
  readWallCategoryParam,
  wallDraftDetails,
  wallFeedKey,
  wallFeedQuery,
  wallFeedQueryOf,
  wallListKey,
  wallNewPath,
  wallPostBody,
  wallPostPath,
  type LocalWallComment,
  type WallDraft,
  type WallState,
} from '../model';
import {
  LIKE_RETRIES,
  appendPage,
  applyDetail,
  applyFirstPage,
  applyPostUpdate,
  commentViews,
  commentsSigned,
  confirmComment,
  effectiveLike,
  feedHolds,
  feedTime,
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
  withViewer,
} from './wallModel';

const LATEST = WALL_LATEST_KEY;
const HOT = wallFeedKey({ sort: 'hot', category: null, open: false });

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
  return applyFirstPage(state, LATEST, { posts, nextCursor: null }, 1);
}

describe('wall lists', () => {
  it('replaces page 1, keeps pinned apart, and appends next pages once per id', () => {
    let state = applyFirstPage(initialWallState(), LATEST, { pinned: [post(9, { pinned: true })], posts: [post(3), post(2), post(9)], nextCursor: 'c1' }, 1);
    expect(state.lists[LATEST]).toMatchObject({ pinned: ['w9'], ids: ['w3', 'w2'], nextCursor: 'c1', status: 'ready' });
    state = appendPage(state, LATEST, { posts: [post(2), post(1)], nextCursor: null });
    expect(state.lists[LATEST]?.ids).toEqual(['w3', 'w2', 'w1']);
  });

  it('keeps an unchanged post object, so cards do not re-render', () => {
    const first = loaded([post(1)]);
    const again = loaded([post(1)], first);
    expect(again.posts.w1).toBe(first.posts.w1);
  });

  it('keeps a confirmed 心动 over an older page', () => {
    let state = loaded([post(1)]);
    state = likeSettled(likeStarted(tapLike(state, 'w1').state, 'w1'), 'w1', { likedByMe: true, likeCount: 1 }).state;
    state = applyFirstPage(state, LATEST, { posts: [post(1)], nextCursor: null }, 2, new Set(['w1']));
    expect(state.posts.w1).toMatchObject({ likedByMe: true, likeCount: 1 });
  });

  it('puts a published post on 最新 and 我的帖子, and a held one on 我的帖子 only', () => {
    let state = applyFirstPage(loaded([post(1)]), 'mine', { posts: [], nextCursor: null }, 1);
    state = insertPublished(state, post(2, { isMine: true, status: 'published' }));
    state = insertPublished(state, post(3, { isMine: true, status: 'pending', holds: ['contact'] }));
    expect(state.lists[LATEST]?.ids).toEqual(['w2', 'w1']);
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
  it('shows the viewer as 楼主 on their own anonymous post, whatever they chose', () => {
    expect(localVoiceFor({ isMine: true, anonymous: true, author: null }, [], false, ME)).toEqual({ kind: 'anonymous', alias: 0 });
    expect(localVoiceFor({ isMine: true, anonymous: true, author: null }, [], true, ME)).toEqual({ kind: 'anonymous', alias: 0 });
  });

  it('shows the viewer signed and marked 楼主 on their own signed post', () => {
    const author: WallPerson = { ...ME, title: '社员' };
    expect(localVoiceFor({ isMine: true, anonymous: false, author }, [], true, ME)).toEqual({ kind: 'signed', person: author, op: true });
    expect(localVoiceFor({ isMine: true, anonymous: false, author: null }, [], true, ME)).toEqual({ kind: 'signed', person: ME, op: true });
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

  it('signs when the viewer chose it; on their own post the post decides', () => {
    expect(localVoiceFor({ isMine: false }, [], false, ME)).toEqual({ kind: 'signed', person: ME });
    let state = loaded([post(1), post(2, { isMine: true }), post(3, { isMine: true, anonymous: false, category: 'market', kind: 'sell', author: ME })]);
    state = setSigned(setSigned(setSigned(state, 'w1', true), 'w2', true), 'w3', false);
    expect(commentsSigned(state, 'w1')).toBe(true);
    expect(commentsSigned(state, 'w2')).toBe(false);
    expect(commentsSigned(state, 'w3')).toBe(true);
    expect(commentsSigned(setSigned(state, 'w1', false), 'w1')).toBe(false);
  });

  it('starts each post from its category’s comment voice, and goes back to it when the choice is cleared', () => {
    let state = loaded([post(1), post(2, { category: 'vent', kind: 'vent' }), post(3, { category: 'ask', kind: 'question' }), post(4, { category: 'market', kind: 'sell', anonymous: false })]);
    state = applyFirstPage(state, wallFeedKey({ sort: 'latest', category: 'events', open: false }), { posts: [post(5, { category: 'events', kind: 'event', anonymous: false })], nextCursor: null }, 1);
    expect(['w1', 'w2', 'w3', 'w4', 'w5'].map((id) => commentsSigned(state, id))).toEqual([false, false, false, true, true]);
    state = setSigned(setSigned(state, 'w1', true), 'w4', false);
    expect(commentsSigned(state, 'w1')).toBe(true);
    expect(commentsSigned(state, 'w4')).toBe(false);
    state = setSigned(setSigned(state, 'w1', null), 'w4', null);
    expect(state.signed).toEqual({});
    expect(commentsSigned(state, 'w1')).toBe(false);
    expect(commentsSigned(state, 'w4')).toBe(true);
    expect(setSigned(state, 'w1', null)).toBe(state);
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
    let state = applyFirstPage(initialWallState(), LATEST, { pinned: [post(9, { pinned: true })], posts: [post(4), post(3), post(2)], nextCursor: null }, 1);
    state = setPinned(state, 'w3', true);
    expect(state.lists[LATEST]).toMatchObject({ pinned: ['w3', 'w9'], ids: ['w4', 'w2'] });
    expect(state.posts.w3?.pinned).toBe(true);
    expect(setPinned(state, 'w3', true)).toBe(state);
  });

  it('puts an unpinned post back at its place in time, or leaves it to a later page', () => {
    let state = applyFirstPage(initialWallState(), LATEST, { pinned: [post(3, { pinned: true }), post(1, { pinned: true })], posts: [post(5), post(4), post(2)], nextCursor: 'c1' }, 1);
    state = setPinned(state, 'w3', false);
    expect(state.lists[LATEST]).toMatchObject({ pinned: ['w1'], ids: ['w5', 'w4', 'w3', 'w2'] });
    expect(state.posts.w3?.pinned).toBe(false);
    // Older than everything loaded while more pages remain: the page that holds it brings it.
    // 比已加载的都旧且还有后续分页：由包含它的那一页带上它。
    state = setPinned(state, 'w1', false);
    expect(state.lists[LATEST]).toMatchObject({ pinned: [], ids: ['w5', 'w4', 'w3', 'w2'] });
    expect(state.posts.w1?.pinned).toBe(false);
  });

  it('marks a post pinned even when 最新 is not loaded, and leaves other lists in place', () => {
    let state = applyFirstPage(initialWallState(), HOT, { posts: [post(2), post(1)], nextCursor: null }, 1);
    state = setPinned(state, 'w1', true);
    expect(state.posts.w1?.pinned).toBe(true);
    expect(state.lists[HOT]?.ids).toEqual(['w2', 'w1']);
    expect(state.lists[LATEST]).toBeUndefined();
  });
});

describe('after 发布', () => {
  it('opens the post or 我的帖子 while the composer is open, and moves nobody once it was left', () => {
    expect(afterWallPublish({ status: 'published', postId: 'w1' }, true)).toEqual({ go: wallPostPath('w1'), toast: null });
    expect(afterWallPublish({ status: 'pending', postId: 'w1' }, true)).toEqual({ go: WALL_MINE_PATH, toast: 'review' });
    expect(afterWallPublish({ status: 'published', postId: 'w1' }, false)).toEqual({ go: null, toast: 'posted' });
    expect(afterWallPublish({ status: 'pending', postId: 'w1' }, false)).toEqual({ go: null, toast: 'review' });
  });
});

describe('wall post deletion', () => {
  it('takes the post off every list and puts it back where it was when refused', () => {
    let state = applyFirstPage(initialWallState(), LATEST, { pinned: [], posts: [post(3), post(2), post(1)], nextCursor: null }, 1);
    state = applyFirstPage(state, HOT, { posts: [post(2), post(3)], nextCursor: null }, 1);
    state = hidePost(state, 'w2');
    expect(state.lists[LATEST]?.ids).toEqual(['w3', 'w1']);
    expect(state.lists[HOT]?.ids).toEqual(['w3']);
    const back = restoreHiddenPost(state, 'w2');
    expect(back.lists[LATEST]?.ids).toEqual(['w3', 'w2', 'w1']);
    expect(back.lists[HOT]?.ids).toEqual(['w2', 'w3']);
    expect(back.deletedPosts.w2).toBeUndefined();
  });

  it('keeps a post being deleted out of a page that arrives meanwhile', () => {
    let state = loaded([post(2), post(1)]);
    state = hidePost(state, 'w2');
    state = applyFirstPage(state, LATEST, { posts: [post(2), post(1)], nextCursor: null }, 2);
    expect(state.lists[LATEST]?.ids).toEqual(['w1']);
  });

  it('marks the detail unavailable when the post is gone', () => {
    let state = applyDetail(loaded([post(1)]), 'w1', { post: post(1), comments: [] }, 1);
    state = removePost(state, 'w1');
    expect(state.lists[LATEST]?.ids).toEqual([]);
    expect(state.details.w1?.status).toBe('unavailable');
  });
});

const MARKET = wallFeedKey({ sort: 'latest', category: 'market', open: false });
const MARKET_OPEN = wallFeedKey({ sort: 'latest', category: 'market', open: true });
const CRUSH = wallFeedKey({ sort: 'latest', category: 'crush', open: false });

function sell(n: number, extra: Partial<WallPost> = {}): WallPost {
  return post(n, { category: 'market', kind: 'sell', anonymous: false, author: ME, title: `物品 ${n}`, theme: 'sand', canLike: false, ...extra });
}

describe('wall list keys', () => {
  it('keys a feed by sort, category and the open switch, sharing one list where they show the same posts', () => {
    expect(WALL_LATEST_KEY).toBe('feed:latest:all');
    expect(wallFeedKey({ sort: 'hot', category: null, open: false })).toBe('feed:hot:all');
    expect(wallFeedKey({ sort: 'hot', category: 'crush', open: false })).toBe('feed:hot:crush');
    expect(MARKET_OPEN).toBe('feed:latest:market:open');
    expect(MARKET).toBe('feed:latest:market');
    // 热门 of a listing is refused by the API, so it is 最新; the switch means nothing outside a listing.
    // 接口拒绝信息类的「热门」，因此按「最新」；开关在信息类之外没有意义。
    expect(wallFeedKey({ sort: 'hot', category: 'market', open: true })).toBe(MARKET_OPEN);
    expect(wallFeedKey({ sort: 'latest', category: 'crush', open: true })).toBe(CRUSH);
    expect(wallFeedKey({ sort: 'latest', category: null, open: true })).toBe(LATEST);
    expect(wallFeedQuery('hot', 'housing', false)).toEqual({ sort: 'latest', category: 'housing', open: false });
  });

  it('reads a feed key back into its query, and nothing from 我的帖子 or the search', () => {
    for (const query of [
      { sort: 'latest', category: null, open: false },
      { sort: 'hot', category: 'vent', open: false },
      { sort: 'latest', category: 'lost', open: true },
    ] as const) {
      expect(wallFeedQueryOf(wallFeedKey(query))).toEqual(query);
    }
    expect(wallFeedQueryOf('mine')).toBeNull();
    expect(wallFeedQueryOf('search')).toBeNull();
    expect(wallListKey('latest')).toBe(LATEST);
    expect(wallListKey('hot')).toBe('feed:hot:all');
    expect(wallListKey('mine')).toBe('mine');
  });

  it('builds the composer link with the chip, and reads only real categories back', () => {
    expect(wallNewPath()).toBe('/discover/wall/new');
    expect(wallNewPath('market')).toBe('/discover/wall/new?category=market');
    expect(readWallCategoryParam('housing')).toBe('housing');
    expect(readWallCategoryParam('nope')).toBeNull();
    expect(readWallCategoryParam(null)).toBeNull();
  });

  it('filters like the server: category, open only, and no listings or closed posts in 热门', () => {
    const open = sell(1);
    const sold = sell(2, { state: 'resolved', resolvedAt: at(3) });
    expect(feedHolds({ sort: 'latest', category: null, open: false }, sold)).toBe(true);
    expect(feedHolds({ sort: 'latest', category: 'market', open: true }, open)).toBe(true);
    expect(feedHolds({ sort: 'latest', category: 'market', open: true }, sold)).toBe(false);
    expect(feedHolds({ sort: 'latest', category: 'crush', open: false }, open)).toBe(false);
    expect(feedHolds({ sort: 'hot', category: null, open: false }, open)).toBe(false);
    expect(feedHolds({ sort: 'hot', category: null, open: false }, post(3))).toBe(true);
    expect(feedHolds({ sort: 'hot', category: null, open: false }, post(4, { category: 'ask', kind: 'question', state: 'resolved' }))).toBe(false);
  });

  it('keeps lists of different chips apart, each with its own pages', () => {
    let state = applyFirstPage(loaded([post(2), sell(1)]), MARKET_OPEN, { posts: [sell(1)], nextCursor: 'm1' }, 1);
    state = applyFirstPage(state, CRUSH, { posts: [post(2)], nextCursor: null }, 1);
    state = appendPage(state, MARKET_OPEN, { posts: [sell(0)], nextCursor: null });
    expect(state.lists[LATEST]?.ids).toEqual(['w2', 'w1']);
    expect(state.lists[MARKET_OPEN]).toMatchObject({ ids: ['w1', 'w0'], nextCursor: null });
    expect(state.lists[CRUSH]?.ids).toEqual(['w2']);
  });

  it('puts a new post on 全部 and its own chip, not on another chip, 热门 or the search', () => {
    let state = applyFirstPage(loaded([post(1)]), MARKET_OPEN, { posts: [], nextCursor: null }, 1);
    state = applyFirstPage(state, CRUSH, { posts: [post(1)], nextCursor: null }, 1);
    state = applyFirstPage(state, HOT, { posts: [post(1)], nextCursor: null }, 1);
    state = applyFirstPage(state, 'search', { posts: [], nextCursor: null }, 1);
    state = insertPublished(state, sell(5, { isMine: true, status: 'published' }));
    expect(state.lists[LATEST]?.ids).toEqual(['w5', 'w1']);
    expect(state.lists[MARKET_OPEN]?.ids).toEqual(['w5']);
    expect(state.lists[CRUSH]?.ids).toEqual(['w1']);
    expect(state.lists[HOT]?.ids).toEqual(['w1']);
    expect(state.lists.search?.ids).toEqual([]);
  });

  it('pins into every 最新 the post fits, and unpins back into each', () => {
    let state = applyFirstPage(loaded([sell(3), post(2), sell(1)]), MARKET_OPEN, { posts: [sell(3), sell(1)], nextCursor: null }, 1);
    state = applyFirstPage(state, CRUSH, { posts: [post(2)], nextCursor: null }, 1);
    state = setPinned(state, 'w1', true);
    expect(state.lists[LATEST]).toMatchObject({ pinned: ['w1'], ids: ['w3', 'w2'] });
    expect(state.lists[MARKET_OPEN]).toMatchObject({ pinned: ['w1'], ids: ['w3'] });
    expect(state.lists[CRUSH]).toMatchObject({ pinned: [], ids: ['w2'] });
    state = setPinned(state, 'w1', false);
    expect(state.lists[LATEST]).toMatchObject({ pinned: [], ids: ['w3', 'w2', 'w1'] });
    expect(state.lists[MARKET_OPEN]).toMatchObject({ pinned: [], ids: ['w3', 'w1'] });
  });
});

describe('wall resolve and 擦亮', () => {
  it('takes a resolved post off 只看进行中 and 热门 but keeps it on 全部, its chip and 我的帖子', () => {
    let state = applyFirstPage(loaded([sell(2), sell(1)]), MARKET_OPEN, { posts: [sell(2), sell(1)], nextCursor: null }, 1);
    state = applyFirstPage(state, MARKET, { posts: [sell(2), sell(1)], nextCursor: null }, 1);
    state = applyFirstPage(state, 'mine', { posts: [sell(2), sell(1)], nextCursor: null }, 1);
    const sold = sell(2, { state: 'resolved', resolvedAt: at(9), canBump: false });
    state = applyPostUpdate(state, sold, 'resolve');
    expect(state.posts.w2).toBe(sold);
    expect(state.lists[MARKET_OPEN]?.ids).toEqual(['w1']);
    expect(state.lists[MARKET]?.ids).toEqual(['w2', 'w1']);
    expect(state.lists[LATEST]?.ids).toEqual(['w2', 'w1']);
    expect(state.lists.mine?.ids).toEqual(['w2', 'w1']);

    let hot = applyFirstPage(loaded([post(4, { category: 'ask', kind: 'question' })]), HOT, { posts: [post(4, { category: 'ask', kind: 'question' })], nextCursor: null }, 1);
    hot = applyPostUpdate(hot, post(4, { category: 'ask', kind: 'question', state: 'resolved', resolvedAt: at(9) }), 'resolve');
    expect(hot.lists[HOT]?.ids).toEqual([]);
  });

  it('puts a reopened post back into 只看进行中 at its place in time', () => {
    let state = applyFirstPage(initialWallState(), MARKET_OPEN, { posts: [sell(3), sell(1)], nextCursor: null }, 1);
    state = applyPostUpdate(state, sell(2, { state: 'resolved', resolvedAt: at(9) }), 'resolve');
    expect(state.lists[MARKET_OPEN]?.ids).toEqual(['w3', 'w1']);
    state = applyPostUpdate(state, sell(2), 'resolve');
    expect(state.lists[MARKET_OPEN]?.ids).toEqual(['w3', 'w2', 'w1']);
  });

  it('moves a bumped post to the top of every 最新 it fits, below the pinned ones, and orders by the bump', () => {
    let state = applyFirstPage(initialWallState(), LATEST, { pinned: [post(9, { pinned: true })], posts: [post(5), sell(3), sell(1)], nextCursor: 'c1' }, 1);
    state = applyFirstPage(state, MARKET_OPEN, { posts: [sell(3), sell(1)], nextCursor: null }, 1);
    state = applyFirstPage(state, 'mine', { posts: [sell(3), sell(1)], nextCursor: null }, 1);
    const bumped = sell(1, { bumpedAt: at(20), canBump: false, bumpAvailableAt: at(20 + 7 * 24 * 60) });
    state = applyPostUpdate(state, bumped, 'bump');
    expect(state.lists[LATEST]).toMatchObject({ pinned: ['w9'], ids: ['w1', 'w5', 'w3'] });
    expect(state.lists[MARKET_OPEN]?.ids).toEqual(['w1', 'w3']);
    expect(state.lists.mine?.ids).toEqual(['w3', 'w1']);
    expect(feedTime(bumped)).toBe(at(20));
    expect(applyPostUpdate(state, bumped, 'bump').lists[LATEST]).toBe(state.lists[LATEST]);
  });

  it('lays only the changed fields over the stored post for an answer that left before the change', () => {
    let state = loaded([sell(1, { commentCount: 4 })]);
    state = applyPostUpdate(state, sell(1, { commentCount: 0, state: 'resolved', resolvedAt: at(9), bumpAvailableAt: at(30) }), 'resolve', { merge: true });
    expect(state.posts.w1).toMatchObject({ commentCount: 4, state: 'resolved', resolvedAt: at(9), bumpAvailableAt: at(30) });
    state = applyPostUpdate(state, sell(1, { commentCount: 0 }), 'resolve', { merge: true });
    expect(state.posts.w1).toMatchObject({ commentCount: 4, state: 'open', resolvedAt: null });
    expect(state.posts.w1 && 'bumpAvailableAt' in state.posts.w1).toBe(false);
    // A post not shown is not brought back by a merge.
    // 合并不会把没有显示的帖子带回来。
    expect(applyPostUpdate(state, sell(8), 'bump', { merge: true })).toBe(state);
  });
});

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
  mediaToken: 'tok_1',
};

describe('wall media token', () => {
  it('keeps the latest token from any answer with a viewer, and the same objects when nothing changed', () => {
    let state = applyFirstPage(initialWallState(), LATEST, { posts: [post(1)], nextCursor: null, viewer: VIEWER }, 1);
    expect(state.mediaToken).toBe('tok_1');
    const again = withViewer(state, { ...VIEWER });
    expect(again).toBe(state);
    state = applyDetail(state, 'w1', { post: post(1), comments: [], viewer: { ...VIEWER, mediaToken: 'tok_2' } }, 2);
    expect(state.mediaToken).toBe('tok_2');
    state = appendPage(state, LATEST, { posts: [post(0)], nextCursor: null, viewer: { ...VIEWER, mediaToken: 'tok_3' } });
    expect(state.mediaToken).toBe('tok_3');
    expect(withViewer(state, undefined)).toBe(state);
  });
});

const PHOTO: WallMedia = { key: `wall/${'a'.repeat(32)}.jpg`, previewKey: `wall/${'b'.repeat(32)}.jpg`, width: 800, height: 600 };
const NOW = new Date('2026-12-18T17:00:00Z');

function draft(extra: Partial<WallDraft> = {}): WallDraft {
  return { ...newWallDraft('cli_1'), ...extra };
}

describe('wall post body', () => {
  it('starts a draft from the category: its first kind and its default identity', () => {
    expect(newWallDraft('c', 'crush')).toMatchObject({ category: 'crush', kind: 'confess', anonymous: true, theme: 'plum', media: [], details: {} });
    expect(newWallDraft('c', 'market')).toMatchObject({ category: 'market', kind: 'sell', anonymous: false });
    expect(newWallDraft('c', 'ask')).toMatchObject({ kind: 'question', anonymous: true });
  });

  it('sends a confession with its 致 line and colour, and nothing a confession does not take', () => {
    const result = wallPostBody(draft({ body: '  你好  ', to: ' 图书馆\n的你 ', theme: 'sage', title: '忽略' }), NOW);
    expect(result).toEqual({ ok: true, body: { clientId: 'cli_1', category: 'crush', kind: 'confess', anonymous: true, body: '你好', to: '图书馆 的你', theme: 'sage' } });
  });

  it('sends a listing with its title, read fields and stored photos, and the category’s own colour', () => {
    const result = wallPostBody(
      draft({
        category: 'market',
        kind: 'sell',
        anonymous: false,
        title: ' 台灯 ',
        body: '',
        theme: 'ink',
        details: { price: '$40', area: 'erin_mills', place: '忽略' },
        media: [{ id: 'm1', localUrl: 'blob:1', status: 'done', progress: 1, media: PHOTO, failure: null }],
      }),
      NOW,
    );
    expect(result).toEqual({
      ok: true,
      body: { clientId: 'cli_1', category: 'market', kind: 'sell', anonymous: false, body: '', title: '台灯', details: { price: 40, area: 'erin_mills' }, media: [PHOTO] },
    });
  });

  it('refuses what the API would refuse, with its code, before sending', () => {
    expect(wallPostBody(draft({ body: '   ' }), NOW)).toEqual({ ok: false, problem: { code: 'wall_text_empty' } });
    expect(wallPostBody(draft({ category: 'market', kind: 'sell', anonymous: false, details: { price: 4, area: 'utm' } }), NOW)).toEqual({ ok: false, problem: { code: 'wall_title_required' } });
    expect(wallPostBody(draft({ category: 'market', kind: 'sell', anonymous: true, title: '台灯', details: { price: 4, area: 'utm' } }), NOW)).toEqual({ ok: false, problem: { code: 'wall_signed_only' } });
    expect(wallPostBody(draft({ category: 'market', kind: 'sell', anonymous: false, title: '台灯', details: { area: 'utm' } }), NOW)).toEqual({
      ok: false,
      problem: { code: 'wall_details_invalid', field: 'price', missing: true },
    });
    expect(wallPostBody(draft({ category: 'market', kind: 'sell', anonymous: false, title: '台灯', details: { price: '四十', area: 'utm' } }), NOW)).toEqual({
      ok: false,
      problem: { code: 'wall_details_invalid', field: 'price', missing: false },
    });
    expect(wallPostBody(draft({ body: '你好', media: [{ id: 'm1', localUrl: 'blob:1', status: 'done', progress: 1, media: PHOTO, failure: null }] }), NOW)).toEqual({
      ok: false,
      problem: { code: 'wall_media_too_many' },
    });
    expect(
      wallPostBody(draft({ category: 'vent', kind: 'vent', body: '你好', media: [{ id: 'm1', localUrl: 'blob:1', status: 'uploading', progress: 0.5, media: null, failure: null }] }), NOW),
    ).toEqual({ ok: false, problem: { code: 'wall_uploads_pending' } });
  });

  it('reads typed numbers, drops empty fields and leaves other text for the rules to refuse', () => {
    expect(wallDraftDetails({ price: ' 40 ', rent: '', spots: 3, place: '  ', area: 'utm', time: '7点' })).toEqual({ price: 40, spots: 3, area: 'utm', time: '7点' });
    expect(wallDraftDetails({ price: '40块' })).toEqual({ price: '40块' });
  });
});
