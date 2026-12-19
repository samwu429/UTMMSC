import { describe, expect, it } from 'vitest';
import type { WallMedia } from '@utmmsc/shared';
import { wallImageToken, wallImageUrl } from './mediaUrl';

const PHOTO: WallMedia = { key: `wall/${'a'.repeat(32)}.jpg`, previewKey: `wall/${'b'.repeat(32)}.jpg`, width: 800, height: 600 };

/**
 * A photo of the viewer's post that is not on the wall loads with its own token; every other photo with the viewer's
 * wall media token, which opens published posts only.
 * 查看者自己尚未上墙的帖子上的照片使用它自己的令牌；其他照片使用查看者的表白墙媒体令牌，它只能打开已发布帖子的图片。
 */
describe('wall image addresses', () => {
  it('use the image’s own token when it has one', () => {
    expect(wallImageToken({ token: 'own' }, 'viewer')).toBe('own');
    expect(wallImageUrl({ ...PHOTO, token: 'own' }, 'viewer')).toMatch(/\?t=own$/);
    expect(wallImageUrl({ ...PHOTO, token: 'own' }, null, true)).toContain(`${'b'.repeat(32)}.jpg?t=own`);
  });

  it('use the viewer’s token otherwise, and none without either', () => {
    expect(wallImageUrl(PHOTO, 'viewer')).toContain(`${'a'.repeat(32)}.jpg?t=viewer`);
    expect(wallImageUrl(PHOTO, null)).toBeNull();
  });
});
