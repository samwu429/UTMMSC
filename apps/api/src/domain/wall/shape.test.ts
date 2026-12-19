import { describe, expect, it } from 'vitest';
import { decideWallModeration, ROLES, roleTitle, WALL_ACTIONS, WALL_CLEARING_ACTION_KINDS } from '@utmmsc/shared';
import {
  isWallClearingAction,
  readWallMoveMeta,
  summarizeWallReports,
  toWallAction,
  toWallComment,
  toWallMute,
  toWallNotice,
  toWallPost,
  toWallQueueItem,
  toWallVoice,
  wallActionDecision,
  wallCommentDecision,
  wallItemDecision,
  wallMoveMeta,
  wallPostDecision,
  wallQueueAccess,
  type WallCommentRecord,
  type WallMuteRecord,
  type WallNoticeRecord,
  type WallPostRecord,
  type WallQueueRecord,
  type WallReader,
} from './shape';

const AUTHOR = 'mem_secret_author';
const AT = '2026-10-24T12:00:00.000Z';

/** Two days after AT, when shapes are built unless a test says otherwise. */
/** AT 之后两天；除非测试另有说明，都在这个时刻组装。 */
const NOW = new Date('2026-10-26T12:00:00.000Z');
const DAY = 86_400_000;

function post(patch: Partial<WallPostRecord> = {}): WallPostRecord {
  return {
    id: 'wps_1',
    authorId: AUTHOR,
    clientId: 'cid_0123456789',
    category: 'crush',
    kind: 'confess',
    anonymous: true,
    author: null,
    title: null,
    body: '喜欢你很久了',
    to: '图书馆三楼的你',
    details: {},
    media: [],
    theme: 'plum',
    status: 'published',
    holds: [],
    autoHidden: false,
    moderatedAt: null,
    moderationReason: null,
    pinned: false,
    likeCount: 2,
    commentCount: 1,
    createdAt: '2026-10-24T11:00:00.000Z',
    publishedAt: AT,
    feedAt: AT,
    bumpedAt: null,
    resolvedAt: null,
    expiresAt: null,
    deleted: false,
    likedByMe: false,
    ...patch,
  };
}

/** A signed 二手 listing by AUTHOR, a student. */
/** AUTHOR（学生）发布的一条实名二手帖。 */
function listing(patch: Partial<WallPostRecord> = {}): WallPostRecord {
  return post({
    category: 'market',
    kind: 'sell',
    anonymous: false,
    author: { id: AUTHOR, displayName: '张三', avatarKey: null, role: 'student' },
    title: '宜家台灯',
    body: '',
    to: null,
    details: { price: 15, area: 'utm' },
    media: [{ key: `wall/${'a'.repeat(32)}.jpg`, previewKey: `wall/${'b'.repeat(32)}.jpg`, width: 1200, height: 900 }],
    theme: 'plum',
    expiresAt: new Date(Date.parse(AT) + 30 * DAY).toISOString(),
    ...patch,
  });
}

function comment(patch: Partial<WallCommentRecord> = {}): WallCommentRecord {
  return {
    id: 'wcm_1',
    postId: 'wps_1',
    authorId: AUTHOR,
    postAuthorId: 'mem_post_author',
    clientId: 'cid_comment_1',
    voice: { anonymous: true, alias: 1 },
    replyToCommentId: null,
    replyTo: null,
    body: '加油',
    createdAt: AT,
    hiddenAt: null,
    hiddenReason: null,
    autoHidden: false,
    deleted: false,
    ...patch,
  };
}

/**
 * Every field a WallPost carries for any reader; status, holds, moderation, clientId and bumpAvailableAt come on top.
 * WallPost 对任何读者都带有的字段；status、holds、moderation、clientId 和 bumpAvailableAt 在此之外。
 */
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
];
/** Every field a WallComment carries for any reader; clientId and hidden come on top. */
/** WallComment 对任何读者都带有的字段；clientId 和 hidden 在此之外。 */
const COMMENT_KEYS = ['id', 'postId', 'voice', 'replyTo', 'replyToCommentId', 'body', 'createdAt', 'isMine', 'canDelete', 'canReport', 'canModerate'];

const member: WallReader = { id: 'mem_reader', role: 'student', muted: false };
const moderator: WallReader = { id: 'mem_mod', role: 'head_publicity', muted: false };
const author: WallReader = { id: AUTHOR, role: 'student', muted: false };

describe('toWallPost', () => {
  it('shows another member the same anonymous post whoever wrote it, without status, clientId or moderation', () => {
    const shaped = toWallPost(post(), member, NOW);
    expect(shaped).toEqual({
      id: 'wps_1',
      category: 'crush',
      kind: 'confess',
      anonymous: true,
      author: null,
      title: null,
      body: '喜欢你很久了',
      to: '图书馆三楼的你',
      details: {},
      media: [],
      theme: 'plum',
      createdAt: AT,
      bumpedAt: null,
      state: 'open',
      resolvedAt: null,
      expiresAt: null,
      pinned: false,
      likeCount: 2,
      likedByMe: false,
      commentCount: 1,
      isMine: false,
      canDelete: false,
      canReport: true,
      canInteract: true,
      canLike: true,
      canModerate: false,
      canResolve: false,
      canBump: false,
    });
    expect(JSON.stringify(toWallPost(post({ authorId: 'mem_someone_else' }), member, NOW))).toBe(JSON.stringify(shaped));
    expect(JSON.stringify(shaped)).not.toContain(AUTHOR);
  });

  it('never carries an author on an anonymous post, even when one was read by mistake', () => {
    const leaked = post({ author: { id: AUTHOR, displayName: '张三', avatarKey: null, role: 'student' } });
    for (const reader of [member, moderator, author]) {
      expect(toWallPost(leaked, reader, NOW).author).toBeNull();
      expect(JSON.stringify(toWallPost(leaked, reader, NOW))).not.toContain('张三');
    }
  });

  it('names the author of a signed post to every reader, with their real role and title', () => {
    const person = { id: AUTHOR, displayName: '张三', avatarKey: null, role: 'student', title: roleTitle('student') };
    for (const reader of [member, moderator, author]) expect(toWallPost(listing(), reader, NOW).author).toEqual(person);
    const shaped = toWallPost(listing(), member, NOW);
    expect(shaped).toMatchObject({ category: 'market', kind: 'sell', anonymous: false, title: '宜家台灯', body: '', details: { price: 15, area: 'utm' } });
    expect(shaped.media).toEqual([{ key: `wall/${'a'.repeat(32)}.jpg`, previewKey: `wall/${'b'.repeat(32)}.jpg`, width: 1200, height: 900 }]);
    expect(Object.keys(shaped).sort()).toEqual([...POST_KEYS].sort());
  });

  it('shows the category colour, or the pick where the category has none', () => {
    expect(toWallPost(listing({ theme: 'plum' }), member, NOW).theme).toBe('sand');
    expect(toWallPost(post({ category: 'vent', kind: 'vent', theme: 'mist' }), member, NOW).theme).toBe('mist');
    expect(toWallPost(post({ category: 'ask', kind: 'question', theme: 'plum' }), member, NOW).theme).toBe('mist');
  });

  it('has no 心动 on a listing, and none for a muted reader', () => {
    expect(toWallPost(listing(), member, NOW)).toMatchObject({ canInteract: true, canLike: false });
    expect(toWallPost(post({ category: 'events', kind: 'event', anonymous: false }), member, NOW).canLike).toBe(true);
    expect(toWallPost(post(), { ...member, muted: true }, NOW)).toMatchObject({ canInteract: false, canLike: false });
  });

  it('reads the state from resolvedAt and expiresAt at `now`', () => {
    expect(toWallPost(listing(), member, NOW).state).toBe('open');
    expect(toWallPost(listing({ resolvedAt: AT }), member, NOW).state).toBe('resolved');
    expect(toWallPost(listing({ expiresAt: NOW.toISOString() }), member, NOW).state).toBe('expired');
    expect(toWallPost(listing({ expiresAt: new Date(NOW.getTime() + 1).toISOString() }), member, NOW).state).toBe('open');
  });

  it('lets only the author resolve a published post whose kind has a resolved wording', () => {
    expect(toWallPost(listing(), author, NOW).canResolve).toBe(true);
    expect(toWallPost(listing({ resolvedAt: AT }), author, NOW).canResolve).toBe(true);
    expect(toWallPost(listing(), member, NOW).canResolve).toBe(false);
    expect(toWallPost(listing({ status: 'pending' }), author, NOW).canResolve).toBe(false);
    expect(toWallPost(post(), author, NOW).canResolve).toBe(false);
    expect(toWallPost(post({ kind: 'seek' }), author, NOW).canResolve).toBe(true);
  });

  it('lets the author 擦亮 a bumpable listing WALL_BUMP_DAYS after its feed time, and says when before that', () => {
    const fresh = toWallPost(listing(), author, NOW);
    expect(fresh.canBump).toBe(false);
    expect(fresh.bumpAvailableAt).toBe(new Date(Date.parse(AT) + 7 * DAY).toISOString());
    const due = toWallPost(listing(), author, new Date(Date.parse(AT) + 7 * DAY));
    expect(due.canBump).toBe(true);
    expect(due).not.toHaveProperty('bumpAvailableAt');
    // Others never learn the timing; resolved, pending and unbumpable posts have none.
    // 其他人从不知道擦亮时间；已解决、待审核和不可擦亮的帖子都没有。
    expect(toWallPost(listing(), member, NOW)).not.toHaveProperty('bumpAvailableAt');
    expect(toWallPost(listing({ resolvedAt: AT }), author, NOW)).not.toHaveProperty('bumpAvailableAt');
    expect(toWallPost(listing({ status: 'pending', feedAt: null }), author, NOW)).not.toHaveProperty('bumpAvailableAt');
    expect(toWallPost(listing({ category: 'lost', kind: 'lost' }), author, new Date(Date.parse(AT) + 30 * DAY)).canBump).toBe(false);
  });

  it('tells the author it is theirs, with the status, clientId and the moderator reason but never the moderator', () => {
    const shaped = toWallPost(post({ status: 'rejected', moderatedAt: AT, moderationReason: '含有隐私', publishedAt: null }), author, NOW);
    expect(shaped).toMatchObject({ isMine: true, canDelete: true, canReport: false, canInteract: false, status: 'rejected', clientId: 'cid_0123456789' });
    expect(shaped.moderation).toEqual({ at: AT, reason: '含有隐私' });
    expect(shaped.createdAt).toBe('2026-10-24T11:00:00.000Z');
    expect(toWallPost(post({ status: 'pending', holds: ['contact'], publishedAt: null }), author, NOW).holds).toEqual(['contact']);
  });

  it('gives moderators the status and every hold in WALL_HOLD_REASONS order, but not the clientId or the author', () => {
    const shaped = toWallPost(post({ status: 'pending', holds: ['review', 'image', 'contact'], publishedAt: null }), moderator, NOW);
    expect(shaped).toMatchObject({ status: 'pending', holds: ['contact', 'image', 'review'], canModerate: true, isMine: false });
    expect(shaped).not.toHaveProperty('clientId');
    expect(shaped).not.toHaveProperty('moderation');
    expect(JSON.stringify(shaped)).not.toContain(AUTHOR);
    // The exact fields, so a field derived from the author cannot be added without failing here.
    // 字段完全固定，因此添加任何由作者派生的字段都会在这里失败。
    expect(Object.keys(shaped).sort()).toEqual([...POST_KEYS, 'holds', 'status'].sort());
    expect(Object.keys(toWallPost(post({ status: 'hidden', autoHidden: true, moderatedAt: AT, holds: ['contact'] }), moderator, NOW)).sort()).toEqual([...POST_KEYS, 'status'].sort());
    expect(toWallPost(post({ status: 'pending', holds: ['contact'] }), member, NOW)).not.toHaveProperty('holds');
  });

  it('applies the tier rule to signed posts only', () => {
    const president: WallReader = { id: 'mem_pres', role: 'president', muted: false };
    expect(toWallPost(listing(), moderator, NOW).canModerate).toBe(true);
    expect(toWallPost(listing({ author: { id: AUTHOR, displayName: '主席', avatarKey: null, role: 'president' } }), moderator, NOW).canModerate).toBe(false);
    expect(toWallPost(post(), moderator, NOW).canModerate).toBe(true);
    expect(toWallPost(post({ authorId: moderator.id }), moderator, NOW).canModerate).toBe(false);
    expect(toWallPost(listing({ author: { id: AUTHOR, displayName: '部长', avatarKey: null, role: 'head_publicity' } }), president, NOW).canModerate).toBe(true);
    expect(wallPostDecision(listing({ author: { id: AUTHOR, displayName: '主席', avatarKey: null, role: 'president' } }), moderator)).toBe('outranked');
    expect(wallPostDecision(post(), member)).toBe('no_permission');
  });

  it('tells the author an automatic hide by `auto` and no reason, and a later moderator hide by its reason', () => {
    const auto = toWallPost(post({ status: 'hidden', autoHidden: true, moderatedAt: AT, moderationReason: null }), author, NOW);
    expect(auto.moderation).toEqual({ at: AT, reason: null, auto: true });
    // Even a reason left on an automatic hide is never sent with it.
    // 即使自动隐藏留有理由，也从不随之发出。
    expect(toWallPost(post({ status: 'hidden', autoHidden: true, moderatedAt: AT, moderationReason: '旧理由' }), author, NOW).moderation).toEqual({ at: AT, reason: null, auto: true });
    const confirmed = toWallPost(post({ status: 'hidden', autoHidden: false, moderatedAt: AT, moderationReason: '不合适' }), author, NOW);
    expect(confirmed.moderation).toEqual({ at: AT, reason: '不合适' });
    expect(confirmed.moderation).not.toHaveProperty('auto');
  });
});

describe('toWallComment', () => {
  it('shows an anonymous comment as its alias only', () => {
    const shaped = toWallComment(comment(), member);
    expect(shaped.voice).toEqual({ kind: 'anonymous', alias: 1 });
    expect(shaped).toMatchObject({ isMine: false, canDelete: false, canReport: true, canModerate: false });
    expect(shaped).not.toHaveProperty('clientId');
    expect(JSON.stringify(shaped)).not.toContain(AUTHOR);
  });

  it('shows a signed comment with its signer, real role and title', () => {
    const shaped = toWallComment(comment({ voice: { anonymous: false, signer: { id: AUTHOR, displayName: '张三', avatarKey: 'avatars/z.webp', role: 'president' } } }), member);
    expect(shaped.voice).toEqual({ kind: 'signed', person: { id: AUTHOR, displayName: '张三', avatarKey: 'avatars/z.webp', role: 'president', title: roleTitle('president') } });
  });

  it('marks the signed author of a signed post as op, and nobody else', () => {
    const signer = { id: AUTHOR, displayName: '张三', avatarKey: null, role: 'student' as const };
    const op = toWallComment(comment({ voice: { anonymous: false, signer, op: true }, replyTo: { anonymous: false, signer, op: true } }), member);
    expect(op.voice).toEqual({ kind: 'signed', person: { ...signer, title: null }, op: true });
    expect(op.replyTo).toEqual({ kind: 'signed', person: { ...signer, title: null }, op: true });
    expect(toWallVoice({ anonymous: false, signer })).not.toHaveProperty('op');
    expect(toWallVoice({ anonymous: false, signer, op: false })).not.toHaveProperty('op');
    expect(toWallVoice({ anonymous: true, alias: 0 })).toEqual({ kind: 'anonymous', alias: 0 });
  });

  it('gives a moderator a hidden anonymous comment with exactly the fields of the hide, never the author', () => {
    const shaped = toWallComment(comment({ hiddenAt: AT, hiddenReason: '不友善' }), moderator);
    expect(Object.keys(shaped).sort()).toEqual([...COMMENT_KEYS, 'hidden'].sort());
    expect(shaped.voice).toEqual({ kind: 'anonymous', alias: 1 });
    expect(Object.keys(shaped.hidden ?? {}).sort()).toEqual(['at', 'reason']);
    expect(JSON.stringify(shaped)).not.toContain(AUTHOR);
  });

  it('marks an automatic hide with `auto` and no reason, for the author and for moderators', () => {
    const hidden = comment({ hiddenAt: AT, hiddenReason: null, autoHidden: true });
    expect(toWallComment(hidden, author).hidden).toEqual({ at: AT, reason: null, auto: true });
    expect(toWallComment(hidden, moderator).hidden).toEqual({ at: AT, reason: null, auto: true });
    expect(toWallComment(comment({ hiddenAt: AT, hiddenReason: '不友善', autoHidden: false }), moderator).hidden).toEqual({ at: AT, reason: '不友善' });
  });

  it('lets the post author delete it, and gives the hide to its author and to moderators only', () => {
    expect(toWallComment(comment(), { ...member, id: 'mem_post_author' }).canDelete).toBe(true);
    const hidden = comment({ hiddenAt: AT, hiddenReason: '不友善' });
    expect(toWallComment(hidden, author).hidden).toEqual({ at: AT, reason: '不友善' });
    expect(toWallComment(hidden, moderator).hidden).toEqual({ at: AT, reason: '不友善' });
    expect(toWallComment(hidden, member)).not.toHaveProperty('hidden');
  });

  it('applies the tier rule only to signed comments', () => {
    expect(wallCommentDecision(comment(), moderator)).toBe('ok');
    expect(wallCommentDecision(comment({ voice: { anonymous: false, signer: { id: 'x', displayName: 'x', avatarKey: null, role: 'president' } } }), moderator)).toBe('outranked');
    expect(wallCommentDecision(comment({ authorId: moderator.id }), moderator)).toBe('own');
  });
});

describe('toWallNotice', () => {
  const base: WallNoticeRecord = {
    id: 'wnt_1',
    kind: 'like',
    createdAt: AT,
    read: false,
    postId: 'wps_1',
    commentId: null,
    voice: null,
    commentBody: null,
    text: null,
    until: null,
    auto: false,
    postExcerpt: '喜欢你很久了',
  };

  it('never names a liker or a moderator', () => {
    expect(toWallNotice(base)).toMatchObject({ kind: 'like', actor: null, text: null });
    expect(toWallNotice({ ...base, kind: 'hidden', text: '不友善' })).toMatchObject({ actor: null, text: '不友善' });
    expect(toWallNotice({ ...base, kind: 'muted', text: '骚扰', until: null })).toMatchObject({ actor: null, until: 'forever' });
  });

  it('says an automatic hide with `auto` and no text, and a moderator hide with its reason', () => {
    const auto = toWallNotice({ ...base, kind: 'hidden', text: null, auto: true });
    expect(auto).toMatchObject({ kind: 'hidden', actor: null, text: null, auto: true });
    expect(toWallNotice({ ...base, kind: 'hidden', text: '旧理由', auto: true }).text).toBeNull();
    const moderated = toWallNotice({ ...base, kind: 'hidden', text: '不友善' });
    expect(moderated).toMatchObject({ text: '不友善' });
    expect(moderated).not.toHaveProperty('auto');
    // Only a hidden notice can be automatic.
    // 只有 hidden 消息可能是自动的。
    expect(toWallNotice({ ...base, kind: 'restored', auto: true })).not.toHaveProperty('auto');
  });

  it('gives a comment notice the comment voice as the post shows it', () => {
    expect(toWallNotice({ ...base, kind: 'comment', commentId: 'wcm_1', voice: { anonymous: true, alias: 2 }, commentBody: '加油' })).toMatchObject({
      actor: { kind: 'anonymous', alias: 2 },
      text: '加油',
    });
  });
});

describe('reports, mutes and actions', () => {
  it('summarizes reports without anyone, newest note first', () => {
    expect(summarizeWallReports([])).toBeNull();
    expect(
      summarizeWallReports([
        { reason: 'spam', note: null, createdAt: '2026-10-24T01:00:00.000Z' },
        { reason: 'spam', note: '旧', createdAt: '2026-10-24T02:00:00.000Z' },
        { reason: 'privacy', note: '新', createdAt: '2026-10-24T03:00:00.000Z' },
      ]),
    ).toEqual({ count: 3, urgent: true, reasons: { privacy: 1, spam: 2 }, notes: ['新', '旧'], latestAt: '2026-10-24T03:00:00.000Z' });
    expect(summarizeWallReports([{ reason: 'spam', note: null, createdAt: AT }])?.urgent).toBe(false);
    for (const reason of ['about_me', 'privacy', 'sexual', 'threat'] as const) expect(summarizeWallReports([{ reason, note: null, createdAt: AT }])?.urgent, reason).toBe(true);
  });

  it('shapes a mute and an action with the officer and their real role, never the author, in exactly these fields', () => {
    const officer = { id: 'mem_mod', displayName: '宣传部长', avatarKey: null, role: 'head_publicity' as const };
    const person = { id: 'mem_mod', displayName: '宣传部长', avatarKey: null, role: 'head_publicity', title: roleTitle('head_publicity') };
    const mute = toWallMute(
      { id: 'wmu_1', targetType: 'post', postId: 'wps_1', excerpt: '喜欢', until: null, reason: '骚扰', createdAt: AT, createdBy: officer, own: false, signedAuthorRole: null },
      'president',
    );
    expect(mute).toEqual({ id: 'wmu_1', targetType: 'post', excerpt: '喜欢', postId: 'wps_1', until: 'forever', reason: '骚扰', createdAt: AT, createdBy: person, canLift: true });
    const action = toWallAction({ id: 'wac_2', action: 'hide_post', actor: officer, targetType: 'post', targetId: 'wps_1', postId: 'wps_1', excerpt: '喜欢', reason: '不合适', meta: null, createdAt: AT });
    expect(action).toEqual({ id: 'wac_2', action: 'hide_post', actor: person, targetType: 'post', targetId: 'wps_1', postId: 'wps_1', excerpt: '喜欢', reason: '不合适', move: null, createdAt: AT });
    expect(toWallAction({ id: 'wac_1', action: 'auto_hide', actor: null, targetType: 'post', targetId: 'wps_1', postId: 'wps_1', excerpt: '喜欢', reason: null, meta: null, createdAt: AT }).actor).toBeNull();
  });

  it('says where a move took the post, from the meta it stored, and nothing for any other row', () => {
    const base = { id: 'wac_3', actor: null, targetType: 'post' as const, targetId: 'wps_1', postId: 'wps_1', excerpt: '台灯', reason: null, createdAt: AT };
    const meta = wallMoveMeta({ from: { category: 'crush', kind: 'confess' }, to: { category: 'vent', kind: 'rant' } });
    expect(JSON.parse(meta)).toEqual({ from: { category: 'crush', kind: 'confess' }, to: { category: 'vent', kind: 'rant' } });
    expect(toWallAction({ ...base, action: 'move_post', meta }).move).toEqual({ from: { category: 'crush', kind: 'confess' }, to: { category: 'vent', kind: 'rant' } });
    // A move logged before the column existed, unreadable JSON, and an unknown category or a kind of another category
    // all read as no move; so does meta on any other action.
    // 在该列出现之前记录的移动、无法读取的 JSON、未知的分类或属于其他分类的小类，都按没有移动读取；其他操作上的 meta 也是如此。
    for (const bad of [null, '', '{', 'null', '[]', '{"from":{"category":"crush","kind":"confess"}}', '{"from":{"category":"crush","kind":"confess"},"to":{"category":"gossip","kind":"rant"}}', '{"from":{"category":"crush","kind":"sell"},"to":{"category":"vent","kind":"rant"}}']) {
      expect(toWallAction({ ...base, action: 'move_post', meta: bad }).move, String(bad)).toBeNull();
    }
    expect(toWallAction({ ...base, action: 'hide_post', meta }).move).toBeNull();
    expect(readWallMoveMeta('move_post', meta)).toEqual({ from: { category: 'crush', kind: 'confess' }, to: { category: 'vent', kind: 'rant' } });
  });
});

describe('moderation access', () => {
  const president = { id: 'mem_pres', displayName: '主席', avatarKey: null, role: 'president' as const };

  it('lets the clearing actions past the tier rule, and nothing past own', () => {
    const outranked = { own: false, signedAuthorRole: 'president' as const };
    for (const action of WALL_ACTIONS) {
      const clearing = (WALL_CLEARING_ACTION_KINDS as readonly string[]).includes(action);
      expect(isWallClearingAction(action), action).toBe(clearing);
      const restoring = action === 'restore_post' || action === 'restore_comment';
      // Restoring passes only for a hide that reports placed; a person's hide keeps the tier rule.
      // 恢复只对投诉造成的隐藏放行；人工隐藏仍适用档位规则。
      expect(wallActionDecision('head_publicity', outranked, action, true), action).toBe(clearing ? 'ok' : 'outranked');
      expect(wallActionDecision('head_publicity', outranked, action), action).toBe(clearing && !restoring ? 'ok' : 'outranked');
      expect(wallActionDecision('head_publicity', { own: true, signedAuthorRole: null }, action), action).toBe('own');
      expect(wallActionDecision('head_publicity', { own: true, signedAuthorRole: 'student' }, action), action).toBe('own');
      expect(wallActionDecision('student', outranked, action), action).toBe('no_permission');
      expect(wallActionDecision('head_publicity', { own: false, signedAuthorRole: null }, action), action).toBe('ok');
    }
    expect(WALL_CLEARING_ACTION_KINDS).toEqual(['approve_post', 'restore_post', 'restore_comment', 'dismiss_reports']);
    // Same-tier peers clear each other: the secretary-general and the president are both tier 2.
    // 同档位的管理员可以互相放行：秘书长和主席都是档位 2。
    expect(wallActionDecision('secretary_general', outranked, 'approve_post')).toBe('ok');
    expect(wallActionDecision('secretary_general', outranked, 'reject_post')).toBe('outranked');
  });

  it('maps every decision to an access, for every viewer, own or not, and every signer', () => {
    expect(wallQueueAccess('ok')).toBe('all');
    expect(wallQueueAccess('outranked')).toBe('clearing');
    expect(wallQueueAccess('own')).toBe('none');
    expect(wallQueueAccess('no_permission')).toBe('none');
    for (const viewer of ROLES) {
      for (const own of [false, true]) {
        for (const signer of [null, ...ROLES]) {
          const decision = decideWallModeration({ actorRole: viewer, own, signedAuthorRole: signer ?? undefined });
          const access = wallQueueAccess(wallItemDecision(viewer, { own, signedAuthorRole: signer }));
          expect(access, `${viewer} ${own} ${signer}`).toBe(decision === 'ok' ? 'all' : decision === 'outranked' ? 'clearing' : 'none');
        }
      }
    }
  });

  const record = (patch: Partial<WallQueueRecord> = {}): WallQueueRecord => ({ targetType: 'post', post: post(), comment: null, reports: [], muted: false, at: AT, ...patch });

  it('builds the same queue item for every moderator but the access, which is none only for the author', () => {
    const peer: WallReader = { id: 'mem_peer', role: 'secretary_general', muted: false };
    const own = toWallQueueItem(record({ post: post({ authorId: moderator.id, status: 'pending', holds: ['link'], publishedAt: null }) }), moderator, NOW);
    const other = toWallQueueItem(record({ post: post({ authorId: moderator.id, status: 'pending', holds: ['link'], publishedAt: null }) }), peer, NOW);
    expect(own.access).toBe('none');
    expect(other.access).toBe('all');
    expect(own).toMatchObject({ targetType: 'post', status: 'pending', holds: ['link'], autoHidden: false, hiddenReason: null, reports: null, muted: false });
    expect({ ...own, access: 'all', post: { ...own.post, isMine: false, canDelete: false, canModerate: true, clientId: undefined } }).toEqual({ ...other, post: { ...other.post, clientId: undefined } });
    expect(JSON.stringify(other)).not.toContain(moderator.id);
  });

  it('decides a comment item on the comment and a post item on the post', () => {
    const signedByPresident = comment({ authorId: president.id, voice: { anonymous: false, signer: president }, hiddenAt: AT, hiddenReason: '不友善' });
    const listingByPresident = listing({ authorId: president.id, author: president });
    expect(toWallQueueItem(record({ post: listingByPresident }), moderator, NOW).access).toBe('clearing');
    expect(toWallQueueItem(record({ post: listingByPresident }), { ...moderator, role: 'superadmin' }, NOW).access).toBe('all');
    // A comment by the moderator on the president's post: decided on the comment.
    // 管理员在主席帖子下的评论：按评论判断。
    expect(toWallQueueItem(record({ targetType: 'comment', post: listingByPresident, comment: comment({ authorId: moderator.id }) }), moderator, NOW).access).toBe('none');
    const hidden = toWallQueueItem(record({ targetType: 'comment', post: post({ authorId: moderator.id }), comment: signedByPresident }), moderator, NOW);
    expect(hidden).toMatchObject({ targetType: 'comment', status: 'hidden', hiddenReason: '不友善', autoHidden: false, access: 'clearing' });
    expect(toWallQueueItem(record({ targetType: 'comment', comment: comment({ hiddenAt: AT, autoHidden: true, hiddenReason: '旧理由' }) }), moderator, NOW)).toMatchObject({
      status: 'hidden',
      autoHidden: true,
      hiddenReason: null,
      access: 'all',
    });
    expect(toWallQueueItem(record({ targetType: 'comment', comment: comment() }), moderator, NOW)).toMatchObject({ status: 'visible', holds: [] });
  });
});

describe('WallMute.canLift', () => {
  const base: WallMuteRecord = { id: 'wmu_1', targetType: 'comment', postId: 'wps_1', excerpt: '喜欢', until: null, reason: '骚扰', createdAt: AT, createdBy: null, own: false, signedAuthorRole: null };

  it('is false for a mute on the viewer, and decided by the tier rule only for a mute from a signed comment', () => {
    expect(toWallMute(base, 'head_publicity').canLift).toBe(true);
    expect(toWallMute({ ...base, own: true }, 'head_publicity').canLift).toBe(false);
    expect(toWallMute({ ...base, own: true }, 'superadmin').canLift).toBe(false);
    expect(toWallMute({ ...base, signedAuthorRole: 'president' }, 'head_publicity').canLift).toBe(false);
    expect(toWallMute({ ...base, signedAuthorRole: 'head_events' }, 'head_publicity').canLift).toBe(false);
    expect(toWallMute({ ...base, signedAuthorRole: 'student' }, 'head_publicity').canLift).toBe(true);
    expect(toWallMute({ ...base, signedAuthorRole: 'head_events' }, 'president').canLift).toBe(true);
    expect(toWallMute({ ...base, signedAuthorRole: 'secretary_general' }, 'president').canLift).toBe(false);
    expect(toWallMute({ ...base, signedAuthorRole: 'superadmin' }, 'superadmin').canLift).toBe(true);
    // A role without wall.moderate never lifts anything.
    // 没有 wall.moderate 的身份不能解除任何禁言。
    expect(toWallMute(base, 'vp_audit').canLift).toBe(false);
  });

  it('is exactly decideWallModeration, the check of POST /mutes/:id/lift, for every viewer and signer', () => {
    for (const viewer of ROLES) {
      for (const own of [false, true]) {
        for (const signer of [null, ...ROLES]) {
          const expected = decideWallModeration({ actorRole: viewer, own, signedAuthorRole: signer ?? undefined });
          expect(wallItemDecision(viewer, { own, signedAuthorRole: signer })).toBe(expected);
          expect(toWallMute({ ...base, own, signedAuthorRole: signer }, viewer).canLift, `${viewer} ${own} ${signer}`).toBe(expected === 'ok');
        }
      }
    }
  });
});
