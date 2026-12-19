import { describe, expect, it } from 'vitest';
import { WALL_IMAGE_LONG_EDGE, WALL_IMAGE_MAX_BYTES, WALL_IMAGE_PREVIEW_EDGE } from '@utmmsc/shared';
import {
  WALL_PHOTO_QUALITIES,
  WallPhotoError,
  asJpeg,
  encodeWithinLimit,
  wallPhotoAttempts,
  wallPhotoProblemText,
  wallPreviewSize,
  type WallEncodeAttempt,
} from './wallPhotoPrep';

const zh = (text: string) => text;
const en = (_zh: string, text: string) => text;

/** A JPEG blob of `bytes` bytes. */
/** 大小为 `bytes` 字节的 JPEG blob。 */
function jpeg(bytes: number, type = 'image/jpeg'): Blob {
  return new Blob([new Uint8Array(bytes)], { type });
}

describe('wall photo sizes', () => {
  it('draws a large photo at the long edge, keeping its shape', () => {
    const [first] = wallPhotoAttempts({ width: 4032, height: 3024 });
    expect(first).toEqual({ size: { width: WALL_IMAGE_LONG_EDGE, height: 1536 }, quality: 0.85 });
    expect(wallPhotoAttempts({ width: 3000, height: 4000 })[0]?.size).toEqual({ width: 1536, height: WALL_IMAGE_LONG_EDGE });
  });

  it('never scales a small photo up, but still draws it again', () => {
    const attempts = wallPhotoAttempts({ width: 800, height: 600 });
    expect(attempts[0]).toEqual({ size: { width: 800, height: 600 }, quality: 0.85 });
    expect(attempts.every((attempt) => attempt.size.width <= 800)).toBe(true);
  });

  it('lowers the quality to 0.6 first, then shrinks the edges at 0.6', () => {
    const attempts = wallPhotoAttempts({ width: 4032, height: 3024 });
    expect(attempts.slice(0, 3).map((attempt) => attempt.quality)).toEqual([0.85, 0.75, 0.6]);
    expect(attempts.slice(0, 3).every((attempt) => attempt.size.width === WALL_IMAGE_LONG_EDGE)).toBe(true);
    const smaller = attempts.slice(3);
    expect(smaller.length).toBeGreaterThan(0);
    expect(smaller.every((attempt) => attempt.quality === 0.6)).toBe(true);
    for (let index = 1; index < smaller.length; index += 1) {
      expect(smaller[index]!.size.width).toBeLessThan(smaller[index - 1]!.size.width);
    }
    expect(smaller[0]!.size.width).toBeLessThan(WALL_IMAGE_LONG_EDGE);
    expect(WALL_PHOTO_QUALITIES[WALL_PHOTO_QUALITIES.length - 1]).toBe(0.6);
  });

  it('never shrinks below the preview edge', () => {
    for (const source of [
      { width: 4032, height: 3024 },
      { width: 1000, height: 1000 },
      { width: 900, height: 300 },
    ]) {
      for (const attempt of wallPhotoAttempts(source).slice(WALL_PHOTO_QUALITIES.length)) {
        expect(Math.max(attempt.size.width, attempt.size.height)).toBeGreaterThanOrEqual(WALL_IMAGE_PREVIEW_EDGE);
      }
    }
    expect(wallPhotoAttempts({ width: 600, height: 400 })).toHaveLength(WALL_PHOTO_QUALITIES.length);
  });

  it('sizes the preview at the preview edge without scaling up', () => {
    expect(wallPreviewSize({ width: 4032, height: 3024 })).toEqual({ width: WALL_IMAGE_PREVIEW_EDGE, height: 540 });
    expect(wallPreviewSize({ width: 500, height: 300 })).toEqual({ width: 500, height: 300 });
  });
});

describe('wall photo encoding within the limit', () => {
  const attempts: WallEncodeAttempt[] = wallPhotoAttempts({ width: 4032, height: 3024 });

  it('keeps the first JPEG under the limit', async () => {
    const tried: number[] = [];
    const result = await encodeWithinLimit(attempts, async (attempt) => {
      tried.push(attempt.quality);
      return jpeg(1000);
    });
    expect(result).toMatchObject({ ok: true, attempt: attempts[0] });
    expect(tried).toEqual([0.85]);
  });

  it('falls back to lower qualities, then smaller edges, until one fits', async () => {
    const seen: WallEncodeAttempt[] = [];
    const result = await encodeWithinLimit(attempts, async (attempt) => {
      seen.push(attempt);
      // Only the first smaller edge fits.
      // 只有第一次缩小边长后才放得下。
      return jpeg(attempt === attempts[3] ? WALL_IMAGE_MAX_BYTES : WALL_IMAGE_MAX_BYTES + 1);
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.attempt).toBe(attempts[3]);
      expect(result.blob.size).toBe(WALL_IMAGE_MAX_BYTES);
    }
    expect(seen.map((attempt) => attempt.quality)).toEqual([0.85, 0.75, 0.6, 0.6]);
  });

  it('skips a try the canvas failed and goes on', async () => {
    let calls = 0;
    const result = await encodeWithinLimit(attempts, async () => {
      calls += 1;
      return calls === 1 ? null : jpeg(10);
    });
    expect(result).toMatchObject({ ok: true, attempt: attempts[1] });
  });

  it('fails with size when every JPEG is too large, canvas when none came out', async () => {
    expect(await encodeWithinLimit(attempts, async () => jpeg(11), 10)).toEqual({ ok: false, problem: 'size' });
    expect(await encodeWithinLimit(attempts, async () => null)).toEqual({ ok: false, problem: 'canvas' });
  });

  it('treats a non-JPEG or empty output as a failed canvas', async () => {
    expect(asJpeg(jpeg(10, 'image/png'))).toBeNull();
    expect(asJpeg(jpeg(0))).toBeNull();
    expect(asJpeg(null)).toBeNull();
    expect(asJpeg(jpeg(5))?.size).toBe(5);
    expect(await encodeWithinLimit(attempts, async () => jpeg(10, 'image/png'))).toEqual({ ok: false, problem: 'canvas' });
  });
});

describe('wall photo problems', () => {
  it('says the photo cannot be read, or is too large', () => {
    expect(wallPhotoProblemText(new WallPhotoError('decode'), zh)).toBe('这张图片无法读取');
    expect(wallPhotoProblemText(new Error('anything'), en)).toBe("Couldn't read this photo");
    expect(wallPhotoProblemText(new WallPhotoError('size'), zh)).toBe('这张图片太大了，请换一张');
  });
});
