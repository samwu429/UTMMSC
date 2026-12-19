import type { WallPost } from '@utmmsc/shared';
import { signPayload, verifyPayload } from '../crypto/hmac';
import { chatMediaTokenExpiry } from '../profile/media-token';

/**
 * The tokens image tags carry to GET /wall/media/:name?t=. There are three kinds, so that no token ever proves who
 * wrote a post that is not on the wall:
 * - member (WallViewer.mediaToken): opens the images of published posts only, the same for every author;
 * - moderator (WallViewer.mediaToken for a holder of wall.moderate, and WallQueueResponse.mediaToken): opens the images
 *   of every post that is not deleted, while the member still holds wall.moderate;
 * - own (WallMedia.token): opens one image and its preview, issued only to the author of a post that is not published.
 *   It names the image, not the member, so a copied link says nothing about who holds it.
 * Each expires at the second UTC midnight after it is issued, as chat media tokens do, so every token of one UTC day is
 * the same string and image URLs stay cacheable all day.
 * 图片标签访问 GET /wall/media/:name?t= 时携带的令牌。共有三种，因此任何令牌都无法证明不在墙上的帖子是谁写的：
 * - 成员令牌（WallViewer.mediaToken）：只能打开已发布帖子的图片，对所有作者都一样；
 * - 管理员令牌（持有 wall.moderate 的人的 WallViewer.mediaToken，以及 WallQueueResponse.mediaToken）：在成员仍持有 wall.moderate
 *   期间，可以打开所有未删除帖子的图片；
 * - 本人令牌（WallMedia.token）：只能打开一张图片及其预览图，只签发给尚未发布的帖子的作者。它写明的是图片而不是成员，因此复制出去的链接
 *   不会透露持有者是谁。
 * 与聊天媒体令牌一样，它们都在签发后的第二个 UTC 零点过期，因此同一个 UTC 日内签发的令牌字符串完全相同，图片网址整天都能被缓存。
 */
type WallMediaClaims =
  | { kind: 'wall-media'; member: string; exp: number }
  | { kind: 'wall-media-mod'; member: string; exp: number }
  | { kind: 'wall-media-own'; key: string; exp: number };

/** What a valid token opens. */
/** 有效令牌可以打开的内容。 */
export type WallMediaAccess = { kind: 'member'; memberId: string } | { kind: 'moderator'; memberId: string } | { kind: 'own'; key: string };

export function wallMediaTokenExpiry(now: number): number {
  return chatMediaTokenExpiry(now);
}

/** The viewer's token: the moderator kind for a holder of wall.moderate, the member kind for everyone else. */
/** 查看者的令牌：持有 wall.moderate 的人得到管理员令牌，其他人得到成员令牌。 */
export async function issueWallMediaToken(secret: string, memberId: string, moderator: boolean, now: number = Date.now()): Promise<string> {
  const exp = wallMediaTokenExpiry(now);
  const claims: WallMediaClaims = moderator ? { kind: 'wall-media-mod', member: memberId, exp } : { kind: 'wall-media', member: memberId, exp };
  return signPayload(secret, claims);
}

/** The token for one image (by its full-size key) of the author's own post that is not published. */
/** 作者自己尚未发布的帖子中某一张图片（按原图 key）的令牌。 */
export async function issueOwnWallMediaToken(secret: string, key: string, now: number = Date.now()): Promise<string> {
  return signPayload(secret, { kind: 'wall-media-own', key, exp: wallMediaTokenExpiry(now) } satisfies WallMediaClaims);
}

/** What a wall media token opens, or null when it is forged, expired or of another kind. */
/** 表白墙媒体令牌可以打开的内容；令牌被伪造、已过期或类型不符时为 null。 */
export async function readWallMediaToken(secret: string, token: string, now: number = Date.now()): Promise<WallMediaAccess | null> {
  const claims = await verifyPayload<WallMediaClaims>(secret, token);
  if (!claims || typeof claims.exp !== 'number' || claims.exp <= now) return null;
  switch (claims.kind) {
    case 'wall-media':
    case 'wall-media-mod':
      if (typeof claims.member !== 'string' || claims.member === '') return null;
      return { kind: claims.kind === 'wall-media' ? 'member' : 'moderator', memberId: claims.member };
    case 'wall-media-own':
      if (typeof claims.key !== 'string' || claims.key === '') return null;
      return { kind: 'own', key: claims.key };
    default:
      return null;
  }
}

/**
 * Adds WallMedia.token to the images of the viewer's own posts that are not published (status other than 'published'),
 * so the author still sees them while the viewer's mediaToken opens published posts only. Other posts are returned
 * unchanged.
 * 为查看者自己尚未发布（status 不是 'published'）的帖子的图片加上 WallMedia.token，使作者在查看者 mediaToken 只能打开已发布帖子的
 * 情况下仍能看到这些图片。其他帖子原样返回。
 */
export async function withOwnWallMediaTokens<T extends WallPost>(posts: readonly T[], secret: string, now: number = Date.now()): Promise<T[]> {
  return Promise.all(
    posts.map(async (post) => {
      if (!post.isMine || post.status === undefined || post.status === 'published' || post.media.length === 0) return post;
      const media = await Promise.all(post.media.map(async (item) => ({ ...item, token: await issueOwnWallMediaToken(secret, item.key, now) })));
      return { ...post, media };
    }),
  );
}
