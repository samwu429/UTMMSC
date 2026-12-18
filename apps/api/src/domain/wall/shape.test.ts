import { describe, expect, it } from 'vitest';
import { decideWallModeration, ROLES, roleTitle } from '@utmmsc/shared';
import {
  summarizeWallReports,
  toWallAction,
  toWallComment,
  toWallMute,
  toWallNotice,
  toWallPost,
  wallCommentDecision,
  wallItemDecision,
  type WallCommentRecord,
  type WallMuteRecord,
  type WallNoticeRecord,
  type WallPostRecord,
  type WallReader,
} from './shape';

const AUTHOR = 'mem_secret_author';
const AT = '2026-10-24T12:00:00.000Z';

function post(patch: Partial<WallPostRecord> = {}): WallPostRecord {
  return {
    id: 'wps_1',
    authorId: AUTHOR,
    clientId: 'cid_0123456789',
    body: '喜欢你很久了',
    to: '图书馆三楼的你',
    theme: 'plum',
    status: 'published',
    holdReason: null,
    autoHidden: false,
    moderatedAt: null,
    moderationReason: null,
    pinned: false,
    likeCount: 2,
    commentCount: 1,
    createdAt: '2026-10-24T11:00:00.000Z',
    publishedAt: AT,
    deleted: false,
    likedByMe: false,
    ...patch,
  };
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

/** Every field a WallPost carries for any reader; status, holdReason, moderation and clientId come on top. */
/** WallPost 对任何读者都带有的字段；status、holdReason、moderation 和 clientId 在此之外。 */
const POST_KEYS = ['id', 'body', 'to', 'theme', 'createdAt', 'pinned', 'likeCount', 'likedByMe', 'commentCount', 'isMine', 'canDelete', 'canReport', 'canInteract', 'canModerate'];
/** Every field a WallComment carries for any reader; clientId and hidden come on top. */
/** WallComment 对任何读者都带有的字段；clientId 和 hidden 在此之外。 */
const COMMENT_KEYS = ['id', 'postId', 'voice', 'replyTo', 'replyToCommentId', 'body', 'createdAt', 'isMine', 'canDelete', 'canReport', 'canModerate'];

const member: WallReader = { id: 'mem_reader', role: 'student', muted: false };
const moderator: WallReader = { id: 'mem_mod', role: 'head_publicity', muted: false };
const author: WallReader = { id: AUTHOR, role: 'student', muted: false };

describe('toWallPost', () => {
  it('shows another member the same post whoever wrote it, without status, clientId or moderation', () => {
    const shaped = toWallPost(post(), member);
    expect(shaped).toEqual({
      id: 'wps_1',
      body: '喜欢你很久了',
      to: '图书馆三楼的你',
      theme: 'plum',
      createdAt: AT,
      pinned: false,
      likeCount: 2,
      likedByMe: false,
      commentCount: 1,
      isMine: false,
      canDelete: false,
      canReport: true,
      canInteract: true,
      canModerate: false,
    });
    expect(JSON.stringify(toWallPost(post({ authorId: 'mem_someone_else' }), member))).toBe(JSON.stringify(shaped));
    expect(JSON.stringify(shaped)).not.toContain(AUTHOR);
  });

  it('tells the author it is theirs, with the status, clientId and the moderator reason but never the moderator', () => {
    const shaped = toWallPost(post({ status: 'rejected', moderatedAt: AT, moderationReason: '含有隐私', publishedAt: null }), author);
    expect(shaped).toMatchObject({ isMine: true, canDelete: true, canReport: false, canInteract: false, status: 'rejected', clientId: 'cid_0123456789' });
    expect(shaped.moderation).toEqual({ at: AT, reason: '含有隐私' });
    expect(shaped.createdAt).toBe('2026-10-24T11:00:00.000Z');
    expect(toWallPost(post({ status: 'pending', holdReason: 'contact', publishedAt: null }), author).holdReason).toBe('contact');
  });

  it('gives moderators the status and hold reason, but not the clientId or the author', () => {
    const shaped = toWallPost(post({ status: 'pending', holdReason: 'review', publishedAt: null }), moderator);
    expect(shaped).toMatchObject({ status: 'pending', holdReason: 'review', canModerate: true, isMine: false });
    expect(shaped).not.toHaveProperty('clientId');
    expect(shaped).not.toHaveProperty('moderation');
    expect(JSON.stringify(shaped)).not.toContain(AUTHOR);
    // The exact fields, so a field derived from the author cannot be added without failing here.
    // 字段完全固定，因此添加任何由作者派生的字段都会在这里失败。
    expect(Object.keys(shaped).sort()).toEqual([...POST_KEYS, 'holdReason', 'status'].sort());
    expect(Object.keys(toWallPost(post({ status: 'hidden', autoHidden: true, moderatedAt: AT }), moderator)).sort()).toEqual([...POST_KEYS, 'status'].sort());
  });

  it('tells the author an automatic hide by `auto` and no reason, and a later moderator hide by its reason', () => {
    const auto = toWallPost(post({ status: 'hidden', autoHidden: true, moderatedAt: AT, moderationReason: null }), author);
    expect(auto.moderation).toEqual({ at: AT, reason: null, auto: true });
    // Even a reason left on an automatic hide is never sent with it.
    // 即使自动隐藏留有理由，也从不随之发出。
    expect(toWallPost(post({ status: 'hidden', autoHidden: true, moderatedAt: AT, moderationReason: '旧理由' }), author).moderation).toEqual({ at: AT, reason: null, auto: true });
    const confirmed = toWallPost(post({ status: 'hidden', autoHidden: false, moderatedAt: AT, moderationReason: '不合适' }), author);
    expect(confirmed.moderation).toEqual({ at: AT, reason: '不合适' });
    expect(confirmed.moderation).not.toHaveProperty('auto');
  });

  it('stops a muted reader from interacting', () => {
    expect(toWallPost(post(), { ...member, muted: true }).canInteract).toBe(false);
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
    ).toEqual({ count: 3, reasons: { privacy: 1, spam: 2 }, notes: ['新', '旧'], latestAt: '2026-10-24T03:00:00.000Z' });
  });

  it('shapes a mute and an action with the officer and their real role, never the author, in exactly these fields', () => {
    const officer = { id: 'mem_mod', displayName: '宣传部长', avatarKey: null, role: 'head_publicity' as const };
    const person = { id: 'mem_mod', displayName: '宣传部长', avatarKey: null, role: 'head_publicity', title: roleTitle('head_publicity') };
    const mute = toWallMute(
      { id: 'wmu_1', targetType: 'post', postId: 'wps_1', excerpt: '喜欢', until: null, reason: '骚扰', createdAt: AT, createdBy: officer, own: false, signedAuthorRole: null },
      'president',
    );
    expect(mute).toEqual({ id: 'wmu_1', targetType: 'post', excerpt: '喜欢', postId: 'wps_1', until: 'forever', reason: '骚扰', createdAt: AT, createdBy: person, canLift: true });
    const action = toWallAction({ id: 'wac_2', action: 'hide_post', actor: officer, targetType: 'post', targetId: 'wps_1', postId: 'wps_1', excerpt: '喜欢', reason: '不合适', createdAt: AT });
    expect(action).toEqual({ id: 'wac_2', action: 'hide_post', actor: person, targetType: 'post', targetId: 'wps_1', postId: 'wps_1', excerpt: '喜欢', reason: '不合适', createdAt: AT });
    expect(toWallAction({ id: 'wac_1', action: 'auto_hide', actor: null, targetType: 'post', targetId: 'wps_1', postId: 'wps_1', excerpt: '喜欢', reason: null, createdAt: AT }).actor).toBeNull();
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
