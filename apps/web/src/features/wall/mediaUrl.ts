import { wallMediaName, type WallMedia } from '@utmmsc/shared';
import { API_BASE_URL } from '../../shared/api/config';

/**
 * The address of a wall image (a photo or its preview). The token is the viewer's wall media token from the latest
 * wall response (WallViewer.mediaToken, or WallQueueResponse.mediaToken in admin); the API serves the image only
 * while the viewer may see its post.
 * 表白墙图片（照片或其预览图）的地址。令牌是查看者最近一次表白墙响应中的表白墙媒体令牌（WallViewer.mediaToken，管理端为
 * WallQueueResponse.mediaToken）；只有查看者能看到所属帖子时，接口才会返回这张图片。
 */
export function wallMediaUrl(key: string, token: string): string {
  return `${API_BASE_URL}/wall/media/${encodeURIComponent(wallMediaName(key))}?t=${encodeURIComponent(token)}`;
}

/**
 * The token a wall image loads with: its own (the viewer's post that is not on the wall carries one per image), else
 * the viewer's wall media token, which opens published posts only. Null while neither is known.
 * 表白墙图片加载时使用的令牌：图片自己的（查看者自己尚未上墙的帖子上，每张图片各带一个），否则为查看者的表白墙媒体令牌，它只能打开
 * 已发布帖子的图片。两者都没有时为 null。
 */
export function wallImageToken(item: Pick<WallMedia, 'token'>, mediaToken: string | null): string | null {
  return item.token ?? mediaToken;
}

/**
 * The address of a post's photo or its preview (`preview`), with the token wallImageToken picks; null without one.
 * 帖子照片或其预览图（`preview`）的地址，使用 wallImageToken 选出的令牌；没有令牌时为 null。
 */
export function wallImageUrl(item: Pick<WallMedia, 'key' | 'previewKey' | 'token'>, mediaToken: string | null, preview = false): string | null {
  const token = wallImageToken(item, mediaToken);
  return token ? wallMediaUrl(preview ? item.previewKey : item.key, token) : null;
}
