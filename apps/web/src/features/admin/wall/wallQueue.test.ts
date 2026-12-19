import { describe, expect, it } from 'vitest';
import {
  WALL_ACTIONS,
  WALL_CLEARING_ACTION_KINDS,
  WALL_HOLD_REASONS,
  WALL_REPORT_REASONS,
  type WallComment,
  type WallModeration,
  type WallPost,
  type WallQueueItem,
} from '@utmmsc/shared';
import {
  WALL_ACTION_LABELS,
  WALL_CONTACT_LABELS,
  WALL_HOLD_LABELS,
  WALL_REASON_LABELS,
  WALL_TAB_LABELS,
  muteDaysLabel,
  personTitle,
} from './wallLabels';
import {
  appendLogPage,
  appendQueuePage,
  belongsIn,
  countChanges,
  decideItem,
  dropItem,
  hasUrgentReport,
  hideUndoable,
  isQueueTab,
  isRevealAction,
  isSignedComment,
  isSignedItem,
  isWallTarget,
  itemKey,
  itemTarget,
  itemText,
  nextItemAfter,
  queueMediaToken,
  reasonEntries,
  replaceItem,
  shownActionReason,
  shownHiddenReason,
  syncPost,
  wallItemActions,
  wallItemPath,
  wallListPath,
  wallTabCount,
  type WallQueuePage,
} from './wallQueue';

function post(id: string, extra: Partial<WallPost> = {}): WallPost {
  return {
    id,
    category: 'crush',
    kind: 'confess',
    anonymous: true,
    author: null,
    title: null,
    body: `confession ${id}`,
    to: null,
    details: {},
    media: [],
    theme: 'plum',
    createdAt: '2026-12-01T10:00:00.000Z',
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
    canInteract: false,
    canLike: false,
    canModerate: true,
    canResolve: false,
    canBump: false,
    status: 'published',
    ...extra,
  };
}

function comment(id: string, postId: string, extra: Partial<WallComment> = {}): WallComment {
  return {
    id,
    postId,
    voice: { kind: 'anonymous', alias: 1 },
    replyTo: null,
    replyToCommentId: null,
    body: `comment ${id}`,
    createdAt: '2026-12-01T11:00:00.000Z',
    isMine: false,
    canDelete: false,
    canReport: false,
    canModerate: true,
    ...extra,
  };
}

function postItem(id: string, extra: Partial<WallQueueItem> = {}): WallQueueItem {
  return {
    targetType: 'post',
    post: post(id),
    comment: null,
    status: 'published',
    holds: [],
    autoHidden: false,
    hiddenReason: null,
    reports: null,
    muted: false,
    access: 'all',
    ...extra,
  };
}

function commentItem(id: string, postId: string, extra: Partial<WallQueueItem> = {}): WallQueueItem {
  return { ...postItem(postId), targetType: 'comment', comment: comment(id, postId), status: 'visible', ...extra };
}

const reports = (count: number) => ({ count, urgent: false, reasons: { harassment: count }, notes: [], latestAt: '2026-12-02T10:00:00.000Z' });
const pending = (id: string) => postItem(id, { status: 'pending', holds: ['contact', 'link'], post: post(id, { status: 'pending', holds: ['contact', 'link'] }) });
/** An automatic hide as the server sends it on a comment: the auto flag and no reason. */
/** 服务器在评论上发送的自动隐藏：带 auto 标记，没有理由。 */
const AUTO_HIDE: WallModeration = { at: '2026-12-02T10:00:00.000Z', reason: null, auto: true };
/** Content that reports hid, as the queue sends it: autoHidden, no reason, its reports still open. */
/** 队列发送的因投诉而隐藏的内容：autoHidden 为 true，没有理由，投诉仍未处理。 */
const autoHiddenPost = (id: string, extra: Partial<WallQueueItem> = {}) =>
  postItem(id, { status: 'hidden', autoHidden: true, hiddenReason: null, reports: reports(3), post: post(id, { status: 'hidden' }), ...extra });
const autoHiddenComment = (id: string, postId: string, extra: Partial<WallQueueItem> = {}) =>
  commentItem(id, postId, { status: 'hidden', autoHidden: true, hiddenReason: null, reports: reports(3), comment: comment(id, postId, { hidden: AUTO_HIDE }), ...extra });
const page = (items: WallQueueItem[], nextCursor: string | null = null, mediaToken = 'tok'): WallQueuePage => ({ items, nextCursor, mediaToken });

describe('addresses', () => {
  it('leaves ?tab= out for 待审核 and keeps it on every other tab and item', () => {
    expect(wallListPath('pending')).toBe('/admin/wall');
    expect(wallListPath('reports')).toBe('/admin/wall?tab=reports');
    expect(wallListPath('log')).toBe('/admin/wall?tab=log');
    expect(wallItemPath('pending', 'post', 'wp_1')).toBe('/admin/wall/post/wp_1');
    expect(wallItemPath('hidden', 'comment', 'a/b')).toBe('/admin/wall/comment/a%2Fb?tab=hidden');
  });

  it('tells the queue tabs and the target types apart', () => {
    expect(isQueueTab('pending')).toBe(true);
    expect(isQueueTab('hidden')).toBe(true);
    expect(isQueueTab('mutes')).toBe(false);
    expect(isQueueTab('settings')).toBe(false);
    expect(isWallTarget('post')).toBe(true);
    expect(isWallTarget('comment')).toBe(true);
    expect(isWallTarget('member')).toBe(false);
    expect(isWallTarget(undefined)).toBe(false);
  });
});

describe('item keys', () => {
  it('keys an item by the post or comment itself, so a post and its comments stay apart', () => {
    expect(itemKey(postItem('p1'))).toBe('post:p1');
    expect(itemKey(commentItem('c1', 'p1'))).toBe('comment:c1');
    expect(itemTarget(commentItem('c1', 'p1'))).toEqual({ targetType: 'comment', targetId: 'c1' });
    expect(itemText(commentItem('c1', 'p1'))).toBe('comment c1');
    expect(itemText(postItem('p1'))).toBe('confession p1');
  });
});

describe('which list an item belongs to', () => {
  it('holds pending posts, reported items and hidden items, with an auto-hidden reported item in both', () => {
    expect(belongsIn('pending', pending('p1'))).toBe(true);
    expect(belongsIn('pending', postItem('p1'))).toBe(false);
    expect(belongsIn('reports', postItem('p1', { reports: reports(2) }))).toBe(true);
    expect(belongsIn('reports', postItem('p1', { reports: { ...reports(1), count: 0 } }))).toBe(false);
    const autoHidden = autoHiddenPost('p1');
    expect(belongsIn('reports', autoHidden)).toBe(true);
    expect(belongsIn('hidden', autoHidden)).toBe(true);
    expect(belongsIn('hidden', commentItem('c1', 'p1', { status: 'hidden' }))).toBe(true);
  });
});

describe('decisions', () => {
  it('approves and rejects a pending post out of 待审核, clearing every hold', () => {
    const approved = decideItem(pending('p1'), 'approve');
    expect(approved).toMatchObject({ status: 'published', holds: [] });
    expect(approved.post.status).toBe('published');
    expect(approved.post.holds).toBeUndefined();
    expect(belongsIn('pending', approved)).toBe(false);
    const rejected = decideItem(pending('p1'), 'reject', 'no');
    expect(rejected).toMatchObject({ status: 'rejected', holds: [] });
    expect(rejected.post.holds).toBeUndefined();
  });

  it('hides a reported post: reports settled, unpinned, moved to 已隐藏', () => {
    const before = postItem('p1', { reports: reports(2), post: post('p1', { pinned: true }) });
    const after = decideItem(before, 'hide', '骚扰');
    expect(after).toMatchObject({ status: 'hidden', reports: null, autoHidden: false, hiddenReason: '骚扰' });
    expect(after.post.pinned).toBe(false);
    expect(belongsIn('reports', after)).toBe(false);
    expect(belongsIn('hidden', after)).toBe(true);
  });

  it('confirms a hide that reports made with the reason given, or none, as the server stores it', () => {
    // An automatic hide arrives with the auto flag and no reason; confirming it makes it an officer's hide.
    // 自动隐藏带着 auto 标记、不带理由到达；确认隐藏后变为管理员的隐藏。
    const before = autoHiddenPost('p1');
    expect(decideItem(before, 'hide')).toMatchObject({ status: 'hidden', autoHidden: false, hiddenReason: null, reports: null });
    expect(decideItem(before, 'hide', '泄露隐私').hiddenReason).toBe('泄露隐私');
    const comment = autoHiddenComment('c1', 'p1');
    expect(comment.comment?.hidden).toEqual({ at: '2026-12-02T10:00:00.000Z', reason: null, auto: true });
    expect(decideItem(comment, 'hide')).toMatchObject({ status: 'hidden', autoHidden: false, hiddenReason: null, reports: null });
    expect(decideItem(comment, 'hide', '骚扰').hiddenReason).toBe('骚扰');
  });

  it('shows a moderator\'s reason beside hidden content, and none beside a hide that reports made', () => {
    expect(shownHiddenReason(postItem('p1', { status: 'hidden', hiddenReason: '骚扰' }))).toBe('骚扰');
    expect(shownHiddenReason(autoHiddenPost('p1'))).toBeNull();
    expect(shownHiddenReason(autoHiddenComment('c1', 'p1'))).toBeNull();
    // Even a reason that came with an automatic hide anyway stays out of sight.
    // 即使自动隐藏仍带来了理由，也不显示。
    expect(shownHiddenReason(autoHiddenPost('p1', { hiddenReason: 'stray' }))).toBeNull();
    expect(shownHiddenReason(postItem('p1', { status: 'published', hiddenReason: 'stale' }))).toBeNull();
    expect(shownHiddenReason(decideItem(autoHiddenPost('p1'), 'hide', '泄露隐私'))).toBe('泄露隐私');
  });

  it('restores without reopening reports', () => {
    const hidden = commentItem('c1', 'p1', { status: 'hidden', hiddenReason: 'x', reports: null });
    expect(decideItem(hidden, 'restore')).toMatchObject({ status: 'visible', hiddenReason: null, reports: null });
    expect(decideItem(postItem('p1', { status: 'hidden' }), 'restore').status).toBe('published');
  });

  it('dismisses reports, and brings back what the reports hid but not what a person hid', () => {
    const autoHidden = autoHiddenPost('p1');
    expect(decideItem(autoHidden, 'dismiss')).toMatchObject({ status: 'published', autoHidden: false, reports: null });
    const live = postItem('p1', { reports: reports(1) });
    expect(decideItem(live, 'dismiss')).toMatchObject({ status: 'published', reports: null });
    const byHand = postItem('p1', { status: 'hidden', autoHidden: false, reports: reports(1) });
    expect(decideItem(byHand, 'dismiss')).toMatchObject({ status: 'hidden', reports: null });
  });

  it('pins, unpins and marks a mute on this item only', () => {
    expect(decideItem(postItem('p1'), 'pin').post.pinned).toBe(true);
    expect(decideItem(postItem('p1', { post: post('p1', { pinned: true }) }), 'unpin').post.pinned).toBe(false);
    const muted = decideItem(commentItem('c1', 'p1'), 'mute');
    expect(muted.muted).toBe(true);
    expect(muted.status).toBe('visible');
  });

  it('pins the post a comment is on, leaving the comment as it was', () => {
    const pinned = decideItem(commentItem('c1', 'p1', { reports: reports(1) }), 'pin');
    expect(pinned.post.pinned).toBe(true);
    expect(pinned).toMatchObject({ targetType: 'comment', status: 'visible', reports: reports(1) });
  });
});

describe('undo after a hide', () => {
  it('offers undo only when restoring puts the item back exactly as it was', () => {
    expect(hideUndoable(postItem('p1'))).toBe(true);
    expect(hideUndoable(commentItem('c1', 'p1'))).toBe(true);
  });

  it('offers no undo after confirming a hide that reports made, since restoring would put the content back on the wall', () => {
    const autoHidden = autoHiddenPost('p1');
    expect(hideUndoable(autoHidden)).toBe(false);
    expect(hideUndoable(autoHiddenComment('c1', 'p1'))).toBe(false);
    // What undo would have sent is a plain restore, which goes live with the reports still settled and in no queue.
    // 撤销会发出的只是普通的恢复：内容重新上墙，投诉仍是已处理状态，也不在任何队列中。
    const undone = decideItem(decideItem(autoHidden, 'hide'), 'restore');
    expect(undone).toMatchObject({ status: 'published', reports: null });
    expect(['pending', 'reports', 'hidden'].some((tab) => belongsIn(tab as 'pending' | 'reports' | 'hidden', undone))).toBe(false);
  });

  it('offers no undo for reported content, whose settled reports a restore would not reopen', () => {
    expect(hideUndoable(postItem('p1', { reports: reports(1) }))).toBe(false);
    expect(hideUndoable(commentItem('c1', 'p1', { reports: reports(2) }))).toBe(false);
  });

  it('offers no undo for a pinned post, which a restore would not pin again', () => {
    expect(hideUndoable(postItem('p1', { post: post('p1', { pinned: true }) }))).toBe(false);
    // A comment on a pinned post is not unpinned by its hide, so undo still restores it as it was.
    // 隐藏置顶帖子下的评论不会取消帖子的置顶，因此撤销仍能让它回到原来的样子。
    expect(hideUndoable(commentItem('c1', 'p1', { post: post('p1', { pinned: true }) }))).toBe(true);
  });
});

describe('one decision, every list', () => {
  const list = page([postItem('p1', { reports: reports(1) }), commentItem('c1', 'p1', { reports: reports(2) }), postItem('p2', { reports: reports(4) })]);

  it('replaces every copy of the item, or takes it out of a list it left', () => {
    const muted = decideItem(list.items[0]!, 'mute');
    const kept = replaceItem(list, 'reports', 'post:p1', muted);
    expect(kept.items.map(itemKey)).toEqual(['post:p1', 'comment:c1', 'post:p2']);
    expect(kept.items[0]!.muted).toBe(true);
    const hidden = decideItem(list.items[0]!, 'hide');
    expect(replaceItem(list, 'reports', 'post:p1', hidden).items.map(itemKey)).toEqual(['comment:c1', 'post:p2']);
    expect(replaceItem(list, 'reports', 'post:p9', hidden)).toBe(list);
  });

  it('leaves the comment alone when its post is decided', () => {
    const hidden = decideItem(list.items[0]!, 'hide');
    expect(replaceItem(list, 'reports', itemKey(hidden), hidden).items.some((item) => itemKey(item) === 'comment:c1')).toBe(true);
  });

  it('shows a pin or a hidden post on every item that carries the post, its comments included', () => {
    const withComments = page([postItem('p1', { reports: reports(1) }), commentItem('c1', 'p1', { reports: reports(2) }), commentItem('c2', 'p2', { reports: reports(1) })]);
    const pinned = syncPost(withComments, { ...withComments.items[0]!.post, pinned: true });
    expect(pinned.items.map((item) => item.post.pinned)).toEqual([true, true, false]);
    const hidden = decideItem(pinned.items[0]!, 'hide');
    const after = syncPost(replaceItem(pinned, 'reports', 'post:p1', hidden), hidden.post);
    // The post left 投诉; its comment stayed and now shows the post hidden and unpinned, so it offers no pin.
    // 帖子离开了「投诉」；它下面的评论留了下来，现在显示帖子已隐藏且未置顶，因此不再提供置顶。
    expect(after.items.map(itemKey)).toEqual(['comment:c1', 'comment:c2']);
    expect(after.items[0]!.post).toMatchObject({ status: 'hidden', pinned: false });
    expect(wallItemActions(after.items[0]!, 'head_publicity')).toMatchObject({ pin: false, unpin: false });
    expect(syncPost(after, { id: 'p9', status: 'published', pinned: true })).toBe(after);
    expect(syncPost(after, after.items[0]!.post)).toBe(after);
  });

  it('lets a post that left the queue be unpinned from a comment of it that stayed', () => {
    const list2 = page([postItem('p1', { reports: reports(1), post: post('p1', { pinned: true }) }), commentItem('c1', 'p1', { reports: reports(1), post: post('p1', { pinned: true }) })]);
    const dismissed = decideItem(list2.items[0]!, 'dismiss');
    const left = replaceItem(list2, 'reports', 'post:p1', dismissed);
    expect(left.items.map(itemKey)).toEqual(['comment:c1']);
    expect(wallItemActions(left.items[0]!, 'head_publicity')).toMatchObject({ unpin: true, pin: false });
    const unpinned = decideItem(left.items[0]!, 'unpin');
    expect(syncPost(left, unpinned.post).items[0]!.post.pinned).toBe(false);
  });

  it('drops content that is gone, and keeps the page when nothing matched', () => {
    expect(dropItem(list, 'comment:c1').items.map(itemKey)).toEqual(['post:p1', 'post:p2']);
    expect(dropItem(list, 'comment:zz')).toBe(list);
  });

  it('moves the waiting counts by one item, not by its number of reports', () => {
    const reported = postItem('p1', { reports: reports(4) });
    expect(countChanges(reported, decideItem(reported, 'hide'))).toEqual({ pendingWallPosts: 0, openWallReports: -1 });
    expect(countChanges(reported, decideItem(reported, 'dismiss'))).toEqual({ pendingWallPosts: 0, openWallReports: -1 });
    expect(countChanges(pending('p2'), decideItem(pending('p2'), 'approve'))).toEqual({ pendingWallPosts: -1, openWallReports: 0 });
    expect(countChanges(pending('p2'), decideItem(pending('p2'), 'reject'))).toEqual({ pendingWallPosts: -1, openWallReports: 0 });
    const hidden = decideItem(reported, 'hide');
    expect(countChanges(hidden, decideItem(hidden, 'restore'))).toEqual({ pendingWallPosts: 0, openWallReports: 0 });
    expect(countChanges(reported, decideItem(reported, 'mute'))).toEqual({ pendingWallPosts: 0, openWallReports: 0 });
  });

  it('opens the next item after a decision, the previous one at the end, and none when it was alone', () => {
    expect(nextItemAfter(list.items, 'post:p1') && itemKey(nextItemAfter(list.items, 'post:p1')!)).toBe('comment:c1');
    expect(itemKey(nextItemAfter(list.items, 'post:p2')!)).toBe('comment:c1');
    expect(nextItemAfter([postItem('p1')], 'post:p1')).toBeNull();
    expect(nextItemAfter(list.items, 'post:gone')).toBeNull();
  });
});

describe('pages', () => {
  it('adds the next page without repeating items already shown, keeping the newer media token', () => {
    const merged = appendQueuePage(page([postItem('p1'), postItem('p2')], 'c1', 'old'), page([postItem('p2'), commentItem('c3', 'p2')], null, 'new'));
    expect(merged.items.map(itemKey)).toEqual(['post:p1', 'post:p2', 'comment:c3']);
    expect(merged.nextCursor).toBeNull();
    expect(merged.mediaToken).toBe('new');
    // A page from a server that sent no token keeps the one already held.
    // 服务器没有发送令牌的一页保留已有的令牌。
    expect(appendQueuePage(page([], 'c1', 'old'), page([], null, '')).mediaToken).toBe('old');
  });

  it('reads the media token of the queue for the images, or none before a page carried one', () => {
    expect(queueMediaToken(page([], null, 'tok'))).toBe('tok');
    expect(queueMediaToken(page([], null, ''))).toBeNull();
    expect(queueMediaToken(undefined)).toBeNull();
  });

  it('adds the next page of 操作记录 without repeats, and picks out reveals', () => {
    const row = (id: string, action: (typeof WALL_ACTIONS)[number]) => ({
      id,
      action,
      actor: null,
      targetType: null,
      targetId: null,
      postId: null,
      excerpt: null,
      reason: null,
      move: null,
      createdAt: '2026-12-01T00:00:00.000Z',
    });
    const merged = appendLogPage({ actions: [row('a1', 'mute'), row('a2', 'reveal_author')], nextCursor: 'x' }, { actions: [row('a2', 'reveal_author'), row('a3', 'auto_hide')], nextCursor: null });
    expect(merged.actions.map((action) => action.id)).toEqual(['a1', 'a2', 'a3']);
    expect(merged.actions.filter(isRevealAction).map((action) => action.id)).toEqual(['a2']);
  });

  it('shows the officer\'s reason on a log line, and none on an automatic hide, whose label already says why', () => {
    expect(shownActionReason({ action: 'hide_post', reason: '骚扰' })).toBe('骚扰');
    expect(shownActionReason({ action: 'mute', reason: null })).toBeNull();
    expect(shownActionReason({ action: 'auto_hide', reason: null })).toBeNull();
    // Even a reason that came with an automatic hide anyway stays out of the log line.
    // 即使自动隐藏的记录仍带来了理由，也不在这一行显示。
    expect(shownActionReason({ action: 'auto_hide', reason: 'stray' })).toBeNull();
  });
});

describe('what an item still allows', () => {
  const NOTHING = { approve: false, reject: false, hide: false, dismiss: false, restore: false, mute: false, pin: false, unpin: false, move: false, reveal: false };
  const signedBy = (role: 'president' | 'head_technology' | 'student') => ({
    kind: 'signed' as const,
    person: { id: `mem_${role}`, displayName: role, avatarKey: null, role, title: role === 'student' ? null : role },
  });

  it('approves or rejects a pending post, and nothing else of the main decisions', () => {
    expect(wallItemActions(pending('p1'), 'head_publicity')).toEqual({ ...NOTHING, approve: true, reject: true, mute: true, move: true, access: 'all' });
  });

  it('hides or dismisses reported content, and pins a published post', () => {
    expect(wallItemActions(postItem('p1', { reports: reports(1) }), 'head_publicity')).toEqual({ ...NOTHING, hide: true, dismiss: true, mute: true, pin: true, move: true, access: 'all' });
    expect(wallItemActions(commentItem('c1', 'p1', { reports: reports(1) }), 'head_publicity')).toMatchObject({ hide: true, dismiss: true, mute: true, move: false });
  });

  it('confirms or dismisses what reports hid, and restores what a person hid', () => {
    const autoHidden = autoHiddenPost('p1');
    expect(wallItemActions(autoHidden, 'head_publicity')).toMatchObject({ hide: true, dismiss: true, restore: false, pin: false });
    expect(wallItemActions(postItem('p1', { status: 'hidden', post: post('p1', { status: 'hidden' }) }), 'head_publicity')).toMatchObject({ hide: false, dismiss: false, restore: true, pin: false });
  });

  it('unpins a pinned post', () => {
    expect(wallItemActions(postItem('p1', { post: post('p1', { pinned: true }) }), 'head_publicity')).toMatchObject({ pin: false, unpin: true });
  });

  it('pins or unpins the published post a comment is on, and not a post that is off the wall', () => {
    expect(wallItemActions(commentItem('c1', 'p1', { reports: reports(1) }), 'head_publicity')).toMatchObject({ pin: true, unpin: false });
    expect(wallItemActions(commentItem('c1', 'p1', { post: post('p1', { pinned: true }) }), 'head_publicity')).toMatchObject({ pin: false, unpin: true });
    expect(wallItemActions(commentItem('c1', 'p1', { status: 'hidden', post: post('p1', { status: 'hidden' }) }), 'head_publicity')).toMatchObject({ pin: false, unpin: false });
    expect(wallItemActions(commentItem('c1', 'p1', { post: post('p1', { status: undefined }) }), 'head_publicity')).toMatchObject({ pin: false });
  });

  it('offers nothing at all on the viewer\'s own content, not even the pin of its post', () => {
    // The server sends access none to the author alone; every other moderator gets the same item with all or clearing.
    // 服务器只对作者本人发送 none；其他管理员对同一条得到 all 或 clearing。
    const ownPost = postItem('p1', { reports: reports(1), access: 'none', post: post('p1', { canModerate: false }) });
    expect(wallItemActions(ownPost, 'president')).toEqual({ ...NOTHING, access: 'none' });
    const ownPending = { ...pending('p2'), access: 'none' as const };
    expect(wallItemActions(ownPending, 'superadmin')).toEqual({ ...NOTHING, access: 'none' });
    const ownHidden = autoHiddenPost('p3', { access: 'none' });
    expect(wallItemActions(ownHidden, 'head_publicity')).toEqual({ ...NOTHING, access: 'none' });
    // A comment the viewer wrote on someone else's post: the post could be pinned, but the item offers nothing.
    // 查看者在别人帖子下写的评论：帖子本身可以置顶，但这一条不提供任何操作。
    const ownComment = commentItem('c1', 'p4', { reports: reports(1), access: 'none', comment: comment('c1', 'p4', { canModerate: false }) });
    expect(wallItemActions(ownComment, 'president')).toEqual({ ...NOTHING, access: 'none' });
  });

  it('offers only what lets a signed item through or puts it back when the viewer does not outrank its author', () => {
    const senior = signedBy('president');
    const signedPost = (extra: Partial<WallQueueItem>) =>
      postItem('p1', { access: 'clearing', ...extra, post: post('p1', { category: 'events', kind: 'event', anonymous: false, author: senior.person, canModerate: false, ...extra.post }) });
    // Held for review: approve, and nothing that turns it down.
    // 等待审核：可以通过，不能拒绝。
    const held = signedPost({ status: 'pending', holds: ['link'], post: post('p1', { status: 'pending', anonymous: false, author: senior.person, canModerate: false }) });
    expect(wallItemActions(held, 'head_publicity')).toEqual({ ...NOTHING, approve: true, access: 'clearing' });
    // Reported while on the wall: dismiss, never hide, mute, move or pin.
    // 在墙上被投诉：可以驳回，不能隐藏、禁言、移动或置顶。
    expect(wallItemActions(signedPost({ reports: reports(1) }), 'secretary_general')).toEqual({ ...NOTHING, dismiss: true, access: 'clearing' });
    // Taken down by reports: dismissing brings it back, keeping it hidden is not offered.
    // 因投诉被撤下：驳回投诉即可恢复，不提供确认隐藏。
    const autoHidden = signedPost({ status: 'hidden', autoHidden: true, reports: reports(1), post: post('p1', { status: 'hidden', anonymous: false, author: senior.person, canModerate: false }) });
    expect(wallItemActions(autoHidden, 'head_publicity')).toEqual({ ...NOTHING, dismiss: true, access: 'clearing' });
    // Hidden by a person: only someone who could have hidden it brings it back, so nothing is offered.
    // 人工隐藏：只有有权隐藏它的人才能恢复，因此不提供任何操作。
    const hidden = signedPost({ status: 'hidden', post: post('p1', { status: 'hidden', anonymous: false, author: senior.person, canModerate: false }) });
    expect(wallItemActions(hidden, 'head_publicity')).toEqual({ ...NOTHING, access: 'clearing' });
    // Hidden by reports that are all closed since: restore.
    // 因投诉被隐藏、投诉之后都已处理：可以恢复。
    const reportsHid = signedPost({ status: 'hidden', autoHidden: true, post: post('p1', { status: 'hidden', anonymous: false, author: senior.person, canModerate: false }) });
    expect(wallItemActions(reportsHid, 'head_publicity')).toEqual({ ...NOTHING, restore: true, access: 'clearing' });
  });

  it('keeps clearing to the server\'s own list of clearing actions', () => {
    const offered = { approve: 'approve_post', restore: 'restore_post', dismiss: 'dismiss_reports' } as const;
    for (const kind of Object.values(offered)) expect(WALL_CLEARING_ACTION_KINDS as readonly string[]).toContain(kind);
    const peer = commentItem('c1', 'p1', { status: 'hidden', autoHidden: true, reports: null, access: 'clearing', comment: comment('c1', 'p1', { voice: signedBy('head_technology'), canModerate: false }) });
    expect(wallItemActions(peer, 'head_publicity')).toMatchObject({ restore: true, hide: false, mute: false, reveal: false, access: 'clearing' });
  });

  it('still pins the post a comment is on when the viewer may only clear the comment', () => {
    const peer = commentItem('c1', 'p1', { reports: reports(2), access: 'clearing', comment: comment('c1', 'p1', { voice: signedBy('head_technology'), canModerate: false }) });
    expect(wallItemActions(peer, 'head_publicity')).toEqual({ ...NOTHING, dismiss: true, pin: true, access: 'clearing' });
    // The post's own canModerate still decides its pin.
    // 帖子的置顶仍由帖子自己的 canModerate 决定。
    const lockedPost = { ...peer, post: post('p1', { canModerate: false }) };
    expect(wallItemActions(lockedPost, 'head_publicity')).toMatchObject({ pin: false, unpin: false });
  });

  it('offers the decisions on a signed comment the server lets the viewer handle', () => {
    const lower = commentItem('c1', 'p1', { reports: reports(2), comment: comment('c1', 'p1', { voice: signedBy('student'), canModerate: true }) });
    expect(wallItemActions(lower, 'secretary_general')).toMatchObject({ hide: true, dismiss: true, mute: true, access: 'all' });
  });

  it('offers 查看作者 to holders of wall.reveal on anonymous content only, never on a signed comment', () => {
    expect(wallItemActions(postItem('p1', { reports: reports(1) }), 'president').reveal).toBe(true);
    expect(wallItemActions(pending('p1'), 'superadmin').reveal).toBe(true);
    expect(wallItemActions(commentItem('c1', 'p1', { reports: reports(1) }), 'president').reveal).toBe(true);
    expect(wallItemActions(postItem('p1', { reports: reports(1) }), 'head_publicity').reveal).toBe(false);
    expect(wallItemActions(postItem('p1', { reports: reports(1) }), 'secretary_general').reveal).toBe(false);
    const signed = commentItem('c1', 'p1', { reports: reports(1), comment: comment('c1', 'p1', { voice: signedBy('student'), canModerate: true }) });
    expect(isSignedComment(signed)).toBe(true);
    expect(wallItemActions(signed, 'president')).toMatchObject({ reveal: false, hide: true, mute: true });
    expect(isSignedComment(postItem('p1'))).toBe(false);
    // Never on the viewer's own anonymous content.
    // 查看者自己的匿名内容上从不提供。
    expect(wallItemActions(postItem('p1', { reports: reports(1), access: 'none' }), 'president').reveal).toBe(false);
  });

  it('offers no 查看作者 on a signed post, whose author is already shown, but every other decision', () => {
    const author = signedBy('student').person;
    const signedPost = postItem('p1', { reports: reports(1), post: post('p1', { category: 'market', kind: 'sell', anonymous: false, author }) });
    expect(isSignedItem(signedPost)).toBe(true);
    expect(wallItemActions(signedPost, 'president')).toEqual({ ...NOTHING, hide: true, dismiss: true, mute: true, pin: true, move: true, access: 'all' });
    // An anonymous comment on that signed post can still be revealed: the comment is the item.
    // 这条实名帖下的匿名评论仍然可以查看作者：条目是那条评论。
    const anonymousComment = commentItem('c1', 'p1', { reports: reports(1), post: signedPost.post });
    expect(isSignedItem(anonymousComment)).toBe(false);
    expect(wallItemActions(anonymousComment, 'president').reveal).toBe(true);
    expect(isSignedItem(postItem('p2'))).toBe(false);
  });

  it('moves posts that are pending, on the wall or hidden, but not a rejected one, a comment or one the viewer may only clear', () => {
    expect(wallItemActions(pending('p1'), 'head_publicity').move).toBe(true);
    expect(wallItemActions(postItem('p1', { status: 'hidden', post: post('p1', { status: 'hidden' }) }), 'head_publicity').move).toBe(true);
    expect(wallItemActions(postItem('p1', { status: 'rejected', post: post('p1', { status: 'rejected' }) }), 'head_publicity').move).toBe(false);
    expect(wallItemActions(commentItem('c1', 'p1', { reports: reports(1) }), 'head_publicity').move).toBe(false);
    expect(wallItemActions({ ...pending('p1'), access: 'clearing' }, 'head_publicity').move).toBe(false);
  });

  it('lists report reasons most reported first, in the report sheet order on a tie', () => {
    expect(reasonEntries({ reasons: { spam: 1, privacy: 3, harassment: 1, other: 0 } })).toEqual([
      ['privacy', 3],
      ['harassment', 1],
      ['spam', 1],
    ]);
    expect(reasonEntries({ reasons: {} })).toEqual([]);
  });

  it('lists urgent reasons before the rest, however few', () => {
    expect(reasonEntries({ reasons: { spam: 5, scam: 2, threat: 1, about_me: 1 } })).toEqual([
      ['about_me', 1],
      ['threat', 1],
      ['spam', 5],
      ['scam', 2],
    ]);
  });

  it('marks an item urgent only while it has open reports with an urgent reason', () => {
    expect(hasUrgentReport(postItem('p1', { reports: { ...reports(1), urgent: true } }))).toBe(true);
    expect(hasUrgentReport(postItem('p1', { reports: reports(2) }))).toBe(false);
    expect(hasUrgentReport(postItem('p1', { reports: null }))).toBe(false);
    expect(hasUrgentReport(postItem('p1', { reports: { ...reports(1), count: 0, urgent: true } }))).toBe(false);
  });
});

describe('tab counts', () => {
  it('shows what waits in 待审核 and 投诉 and nothing for the other tabs or an empty queue', () => {
    const counts = { pendingWallPosts: 2, openWallReports: 0 };
    expect(wallTabCount('pending', counts)).toBe(2);
    expect(wallTabCount('reports', counts)).toBeNull();
    expect(wallTabCount('reports', { openWallReports: 5 })).toBe(5);
    expect(wallTabCount('hidden', counts)).toBeNull();
    expect(wallTabCount('pending', null)).toBeNull();
  });
});

describe('words', () => {
  const cjk = /[\u4e00-\u9fff]/;

  it('has both languages for every tab, reason, action, hold and contact kind, with no Chinese in the English', () => {
    const pairs = [
      ...Object.values(WALL_TAB_LABELS),
      ...Object.values(WALL_REASON_LABELS),
      ...Object.values(WALL_ACTION_LABELS),
      ...Object.values(WALL_HOLD_LABELS),
      ...Object.values(WALL_CONTACT_LABELS),
    ];
    for (const [zh, en] of pairs) {
      expect(cjk.test(zh)).toBe(true);
      expect(en.length).toBeGreaterThan(0);
      expect(cjk.test(en)).toBe(false);
    }
  });

  it('labels every report reason, hold and action the server can send, and nothing else', () => {
    expect(Object.keys(WALL_ACTION_LABELS).sort()).toEqual([...WALL_ACTIONS].sort());
    expect(Object.keys(WALL_REASON_LABELS).sort()).toEqual([...WALL_REPORT_REASONS].sort());
    expect(Object.keys(WALL_HOLD_LABELS).sort()).toEqual([...WALL_HOLD_REASONS].sort());
  });

  it('words the actions for any post, not only confessions, each as something an officer did', () => {
    for (const [zh, en] of Object.values(WALL_ACTION_LABELS)) {
      expect(zh).not.toContain('表白');
      expect(en.toLowerCase()).not.toContain('confession');
    }
    // Every line an officer wrote reads 「…了…」; only the automatic hide, which nobody did, reads otherwise.
    // 管理人员做的每一行都是「…了…」；只有没人操作的自动隐藏例外。
    for (const [action, [zh]] of Object.entries(WALL_ACTION_LABELS)) {
      if (action !== 'auto_hide') expect(zh).toContain('了');
    }
    expect(WALL_ACTION_LABELS.move_post).toEqual(['移动了帖子分类', 'Moved a post']);
    // A held post may have been moved since, so the chip names the rule and not a category.
    // 被扣下的帖子之后可能被移动过，因此这个标签只说明规则，不说分类。
    expect(WALL_HOLD_LABELS.category).toEqual(['按分类审核', 'Category review']);
    expect(WALL_REASON_LABELS.about_me).toEqual(['这是关于我，请删除', 'This is about me']);
  });

  it('shows a named member\'s title from their role, in the reader\'s language, and none for ordinary members', () => {
    const zh = (role: string) => ({ president: '主席', head_publicity: '宣传部部长' })[role] ?? role;
    const en = (role: string) => ({ president: 'President', head_publicity: 'Head of Publicity' })[role] ?? role;
    const president = { role: 'president' as const, title: '主席' };
    expect(personTitle(president, zh)).toBe('主席');
    expect(personTitle(president, en)).toBe('President');
    expect(personTitle({ role: 'head_publicity', title: '宣传部部长' }, en)).toBe('Head of Publicity');
    expect(personTitle({ role: 'student', title: null }, en)).toBeNull();
  });

  it('says mute lengths in both languages', () => {
    expect(muteDaysLabel(1)).toEqual(['1 天', '1 day']);
    expect(muteDaysLabel(30)).toEqual(['30 天', '30 days']);
    expect(muteDaysLabel(null)).toEqual(['直到解除', 'Until lifted']);
  });
});
