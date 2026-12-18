import { describe, expect, it } from 'vitest';
import { WALL_ACTIONS, type WallComment, type WallModeration, type WallPost, type WallQueueItem } from '@utmmsc/shared';
import { WALL_ACTION_LABELS, WALL_CONTACT_LABELS, WALL_REASON_LABELS, WALL_TAB_LABELS, muteDaysLabel, personTitle } from './wallLabels';
import {
  appendLogPage,
  appendQueuePage,
  belongsIn,
  countChanges,
  decideItem,
  dropItem,
  hideUndoable,
  isQueueTab,
  isRevealAction,
  isSignedComment,
  isWallTarget,
  itemKey,
  itemTarget,
  itemText,
  nextItemAfter,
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
    body: `confession ${id}`,
    to: null,
    theme: 'plum',
    createdAt: '2026-12-01T10:00:00.000Z',
    pinned: false,
    likeCount: 0,
    likedByMe: false,
    commentCount: 0,
    isMine: false,
    canDelete: false,
    canReport: false,
    canInteract: false,
    canModerate: true,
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
    holdReason: null,
    autoHidden: false,
    hiddenReason: null,
    reports: null,
    muted: false,
    ...extra,
  };
}

function commentItem(id: string, postId: string, extra: Partial<WallQueueItem> = {}): WallQueueItem {
  return { ...postItem(postId), targetType: 'comment', comment: comment(id, postId), status: 'visible', ...extra };
}

const reports = (count: number) => ({ count, reasons: { harassment: count }, notes: [], latestAt: '2026-12-02T10:00:00.000Z' });
const pending = (id: string) => postItem(id, { status: 'pending', holdReason: 'contact', post: post(id, { status: 'pending' }) });
/** An automatic hide as the server sends it on a comment: the auto flag and no reason. */
/** 服务器在评论上发送的自动隐藏：带 auto 标记，没有理由。 */
const AUTO_HIDE: WallModeration = { at: '2026-12-02T10:00:00.000Z', reason: null, auto: true };
/** Content that reports hid, as the queue sends it: autoHidden, no reason, its reports still open. */
/** 队列发送的因投诉而隐藏的内容：autoHidden 为 true，没有理由，投诉仍未处理。 */
const autoHiddenPost = (id: string, extra: Partial<WallQueueItem> = {}) =>
  postItem(id, { status: 'hidden', autoHidden: true, hiddenReason: null, reports: reports(3), post: post(id, { status: 'hidden' }), ...extra });
const autoHiddenComment = (id: string, postId: string, extra: Partial<WallQueueItem> = {}) =>
  commentItem(id, postId, { status: 'hidden', autoHidden: true, hiddenReason: null, reports: reports(3), comment: comment(id, postId, { hidden: AUTO_HIDE }), ...extra });
const page = (items: WallQueueItem[], nextCursor: string | null = null): WallQueuePage => ({ items, nextCursor });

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
  it('approves and rejects a pending post out of 待审核', () => {
    const approved = decideItem(pending('p1'), 'approve');
    expect(approved).toMatchObject({ status: 'published', holdReason: null });
    expect(approved.post.status).toBe('published');
    expect(belongsIn('pending', approved)).toBe(false);
    expect(decideItem(pending('p1'), 'reject', 'no').status).toBe('rejected');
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
  it('adds the next page without repeating items already shown', () => {
    const merged = appendQueuePage(page([postItem('p1'), postItem('p2')], 'c1'), page([postItem('p2'), commentItem('c3', 'p2')], null));
    expect(merged.items.map(itemKey)).toEqual(['post:p1', 'post:p2', 'comment:c3']);
    expect(merged.nextCursor).toBeNull();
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
  const NOTHING = { approve: false, reject: false, hide: false, dismiss: false, restore: false, mute: false, pin: false, unpin: false, reveal: false, outranked: false };
  const signedBy = (role: 'president' | 'head_technology' | 'student') => ({
    kind: 'signed' as const,
    person: { id: `mem_${role}`, displayName: role, avatarKey: null, role, title: role === 'student' ? null : role },
  });

  it('approves or rejects a pending post, and nothing else of the main decisions', () => {
    expect(wallItemActions(pending('p1'), 'head_publicity')).toEqual({ ...NOTHING, approve: true, reject: true, mute: true });
  });

  it('hides or dismisses reported content, and pins a published post', () => {
    expect(wallItemActions(postItem('p1', { reports: reports(1) }), 'head_publicity')).toEqual({ ...NOTHING, hide: true, dismiss: true, mute: true, pin: true });
    expect(wallItemActions(commentItem('c1', 'p1', { reports: reports(1) }), 'head_publicity')).toMatchObject({ hide: true, dismiss: true, mute: true });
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

  it('offers nothing on a signed comment the server says the viewer may not touch, and says why', () => {
    // A tier 1 head reading a comment signed by a tier 1 peer: the server sends canModerate false, and refuses every action.
    // 一级部长查看同为一级的成员实名发表的评论：服务器发送 canModerate 为 false，并拒绝每一项操作。
    const peer = commentItem('c1', 'p1', { reports: reports(2), comment: comment('c1', 'p1', { voice: signedBy('head_technology'), canModerate: false }) });
    expect(wallItemActions(peer, 'head_publicity')).toEqual({ ...NOTHING, pin: true, outranked: true });
    const hiddenByReports = { ...peer, status: 'hidden' as const, autoHidden: true, comment: comment('c1', 'p1', { voice: signedBy('head_technology'), canModerate: false, hidden: AUTO_HIDE }) };
    expect(wallItemActions(hiddenByReports, 'head_publicity')).toMatchObject({ hide: false, dismiss: false, restore: false, mute: false, outranked: true });
    const hiddenByHand = { ...peer, status: 'hidden' as const, reports: null };
    expect(wallItemActions(hiddenByHand, 'head_publicity')).toMatchObject({ restore: false, mute: false, outranked: true });
  });

  it('offers the decisions on a signed comment the server lets the viewer handle', () => {
    const lower = commentItem('c1', 'p1', { reports: reports(2), comment: comment('c1', 'p1', { voice: signedBy('student'), canModerate: true }) });
    expect(wallItemActions(lower, 'secretary_general')).toMatchObject({ hide: true, dismiss: true, mute: true, outranked: false });
  });

  it('never reads an anonymous comment as outranked', () => {
    const anonymous = commentItem('c1', 'p1', { reports: reports(1), comment: comment('c1', 'p1', { canModerate: false }) });
    expect(wallItemActions(anonymous, 'head_publicity')).toMatchObject({ hide: false, mute: false, outranked: false });
  });

  it('offers nothing on a post the server says the viewer may not touch, 查看作者 included', () => {
    const own = postItem('p1', { reports: reports(1), post: post('p1', { canModerate: false }) });
    expect(wallItemActions(own, 'president')).toEqual(NOTHING);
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
  });

  it('lists report reasons most reported first, in the report sheet order on a tie', () => {
    expect(reasonEntries({ reasons: { spam: 1, privacy: 3, harassment: 1, other: 0 } })).toEqual([
      ['privacy', 3],
      ['harassment', 1],
      ['spam', 1],
    ]);
    expect(reasonEntries({ reasons: {} })).toEqual([]);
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

  it('has both languages for every tab, reason, action and contact kind, with no Chinese in the English', () => {
    const pairs = [
      ...Object.values(WALL_TAB_LABELS),
      ...Object.values(WALL_REASON_LABELS),
      ...Object.values(WALL_ACTION_LABELS),
      ...Object.values(WALL_CONTACT_LABELS),
    ];
    for (const [zh, en] of pairs) {
      expect(cjk.test(zh)).toBe(true);
      expect(en.length).toBeGreaterThan(0);
      expect(cjk.test(en)).toBe(false);
    }
    expect(Object.keys(WALL_ACTION_LABELS).sort()).toEqual([...WALL_ACTIONS].sort());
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
