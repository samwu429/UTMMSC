import { describe, expect, it } from 'vitest';
import type { WallMedia, WallPost } from '@utmmsc/shared';
import { signPayload } from '../crypto/hmac';
import { issueOwnWallMediaToken, issueWallMediaToken, readWallMediaToken, wallMediaTokenExpiry, withOwnWallMediaTokens } from './media-token';

const SECRET = 'test-secret';
const at = (iso: string) => Date.parse(iso);
const KEY = `wall/${'a'.repeat(32)}.jpg`;
const PREVIEW = `wall/${'b'.repeat(32)}.jpg`;

/** The middle segment of a signed token, decoded: what anyone holding a copied link can read. */
/** 解码后的签名令牌主体部分：拿到复制出去的链接的任何人都能读到的内容。 */
function readable(token: string): string {
  const [body] = token.split('.');
  return atob((body ?? '').replace(/-/g, '+').replace(/_/g, '/'));
}

describe('wall media token', () => {
  it('expires at the second UTC midnight, so one UTC day gives one token per member and kind', async () => {
    expect(wallMediaTokenExpiry(at('2026-10-24T00:00:00.000Z'))).toBe(at('2026-10-26T00:00:00.000Z'));
    expect(wallMediaTokenExpiry(at('2026-10-24T23:59:59.999Z'))).toBe(at('2026-10-26T00:00:00.000Z'));
    const morning = await issueWallMediaToken(SECRET, 'mem_a', false, at('2026-10-24T00:00:01.000Z'));
    expect(await issueWallMediaToken(SECRET, 'mem_a', false, at('2026-10-24T23:59:59.000Z'))).toBe(morning);
    expect(await issueWallMediaToken(SECRET, 'mem_b', false, at('2026-10-24T12:00:00.000Z'))).not.toBe(morning);
    expect(await issueWallMediaToken(SECRET, 'mem_a', true, at('2026-10-24T12:00:00.000Z'))).not.toBe(morning);
    expect(await issueWallMediaToken(SECRET, 'mem_a', false, at('2026-10-25T00:00:00.000Z'))).not.toBe(morning);
    const own = await issueOwnWallMediaToken(SECRET, KEY, at('2026-10-24T00:00:01.000Z'));
    expect(await issueOwnWallMediaToken(SECRET, KEY, at('2026-10-24T23:59:59.000Z'))).toBe(own);
    expect(await issueOwnWallMediaToken(SECRET, PREVIEW, at('2026-10-24T12:00:00.000Z'))).not.toBe(own);
  });

  it('reads back the member kind, the moderator kind and the own kind until each expires', async () => {
    const issued = at('2026-10-24T12:00:00.000Z');
    const end = at('2026-10-26T00:00:00.000Z');
    const member = await issueWallMediaToken(SECRET, 'mem_a', false, issued);
    const moderator = await issueWallMediaToken(SECRET, 'mem_a', true, issued);
    const own = await issueOwnWallMediaToken(SECRET, KEY, issued);
    expect(await readWallMediaToken(SECRET, member, issued)).toEqual({ kind: 'member', memberId: 'mem_a' });
    expect(await readWallMediaToken(SECRET, moderator, issued)).toEqual({ kind: 'moderator', memberId: 'mem_a' });
    expect(await readWallMediaToken(SECRET, own, issued)).toEqual({ kind: 'own', key: KEY });
    for (const token of [member, moderator, own]) {
      expect(await readWallMediaToken(SECRET, token, end - 1)).not.toBeNull();
      expect(await readWallMediaToken(SECRET, token, end)).toBeNull();
    }
  });

  it('puts the image key in an own token and never a member id', async () => {
    const own = await issueOwnWallMediaToken(SECRET, KEY, at('2026-10-24T12:00:00.000Z'));
    expect(readable(own)).toContain(KEY);
    expect(readable(own)).not.toContain('mem_');
  });

  it('refuses another secret, a tampered token, another kind of token, missing claims and garbage', async () => {
    const now = at('2026-10-24T12:00:00.000Z');
    const exp = at('2026-10-26T00:00:00.000Z');
    const token = await issueWallMediaToken(SECRET, 'mem_a', false, now);
    expect(await readWallMediaToken('other-secret', token, now)).toBeNull();
    expect(await readWallMediaToken(SECRET, `${token}x`, now)).toBeNull();
    expect(await readWallMediaToken(SECRET, '', now)).toBeNull();
    expect(await readWallMediaToken(SECRET, 'garbage', now)).toBeNull();
    const forged = async (claims: Record<string, unknown>) => readWallMediaToken(SECRET, await signPayload(SECRET, claims), now);
    expect(await forged({ kind: 'chat-media', member: 'mem_a', exp })).toBeNull();
    expect(await forged({ kind: 'wall-media', exp })).toBeNull();
    expect(await forged({ kind: 'wall-media', member: '', exp })).toBeNull();
    expect(await forged({ kind: 'wall-media', member: 'mem_a' })).toBeNull();
    expect(await forged({ kind: 'wall-media-mod', member: 42, exp })).toBeNull();
    expect(await forged({ kind: 'wall-media-own', exp })).toBeNull();
    expect(await forged({ kind: 'wall-media-own', key: '', exp })).toBeNull();
    expect(await forged({ kind: 'wall-media-own', key: KEY, exp: String(exp) })).toBeNull();
  });
});

describe('withOwnWallMediaTokens', () => {
  const NOW = at('2026-10-24T12:00:00.000Z');
  const media: WallMedia[] = [{ key: KEY, previewKey: PREVIEW, width: 800, height: 600 }];
  const post = (fields: Partial<WallPost>): WallPost => ({ id: 'wps_1', media, isMine: true, status: 'pending', ...fields }) as WallPost;

  it('adds a token for each image of the viewer\'s own posts that are not published', async () => {
    const [pending, hidden, rejected] = await withOwnWallMediaTokens([post({}), post({ status: 'hidden' }), post({ status: 'rejected' })], SECRET, NOW);
    const expected = await issueOwnWallMediaToken(SECRET, KEY, NOW);
    for (const each of [pending, hidden, rejected]) expect(each?.media).toEqual([{ ...media[0], token: expected }]);
  });

  it('leaves published posts, other members\' posts and posts without images unchanged', async () => {
    const posts = [post({ status: 'published' }), post({ isMine: false, status: 'pending' }), post({ isMine: false, status: undefined }), post({ media: [] })];
    const out = await withOwnWallMediaTokens(posts, SECRET, NOW);
    out.forEach((each, index) => expect(each).toBe(posts[index]));
    expect(media[0]).not.toHaveProperty('token');
  });
});
