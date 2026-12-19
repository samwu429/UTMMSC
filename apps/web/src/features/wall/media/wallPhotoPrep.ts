import { WALL_IMAGE_LONG_EDGE, WALL_IMAGE_MAX_BYTES, WALL_IMAGE_PREVIEW_EDGE } from '@utmmsc/shared';
import { decodeImage, documentCanvas, drawScaled, encodeCanvas, releaseCanvas, type DrawingCanvas } from '../../../shared/media/canvas';
import { fullRect, isUsableSize, scaleToLongEdge, type Size, type VariantSpec } from '../../../shared/media/sizing';
import { renderVariants } from '../../../shared/media/variants';

/**
 * Every photo for 表白墙 is decoded and drawn again on this device before it leaves: a JPEG of at most
 * WALL_IMAGE_LONG_EDGE on the long edge at quality 0.85, plus a WALL_IMAGE_PREVIEW_EDGE preview at 0.8. A canvas
 * carries no metadata, so no GPS, camera or date survives, whatever the original held; EXIF orientation is applied
 * when decoding, so the photo still stands the right way up. A JPEG over WALL_IMAGE_MAX_BYTES is encoded again at a
 * lower quality, down to 0.6, then at smaller edges. The common case runs in the resize worker; the fallbacks run on
 * the main thread. The pure parts (the attempts and the loop over them) are tested in Node.
 * 表白墙的每张照片在离开本设备之前都会重新解码并重新绘制：长边不超过 WALL_IMAGE_LONG_EDGE、质量 0.85 的 JPEG，另加一张
 * WALL_IMAGE_PREVIEW_EDGE、质量 0.8 的预览图。画布不带任何元数据，因此无论原图里有什么，GPS、相机和拍摄时间都不会保留；解码时会应用
 * EXIF 方向，照片仍然是正的。超过 WALL_IMAGE_MAX_BYTES 的 JPEG 会以更低的质量重新编码，最低到 0.6，然后再缩小边长。常见情况在缩放
 * Worker 中完成；后备方案在主线程运行。纯函数部分（各次尝试以及按顺序尝试的循环）在 Node 中测试。
 */

export const WALL_PHOTO_QUALITY = 0.85;
export const WALL_PREVIEW_QUALITY = 0.8;
/** Qualities tried at the full size, in order; the last is the lowest a photo goes. */
/** 在完整尺寸下依次尝试的质量；最后一个是照片的最低质量。 */
export const WALL_PHOTO_QUALITIES: readonly number[] = [WALL_PHOTO_QUALITY, 0.75, 0.6];
/** Each smaller try scales both edges by this, at the lowest quality. */
/** 每次缩小尝试都把两条边按这个比例缩小，使用最低质量。 */
export const WALL_PHOTO_EDGE_STEP = 0.8;
export const WALL_PHOTO_EDGE_TRIES = 3;

/** A photo ready to upload: the full JPEG and its preview, both drawn on a canvas, so neither carries metadata. */
/** 可以上传的照片：完整的 JPEG 和它的预览图，都在画布上绘制，因此都不带元数据。 */
export interface WallPreparedPhoto {
  full: Blob;
  preview: Blob;
  width: number;
  height: number;
}

/** decode: the file is not an image this browser can read. size: even the smallest try is over the limit. */
/** decode：这个浏览器无法读取该文件。size：即使最小的尝试也超过上限。 */
export type WallPhotoProblem = 'decode' | 'size';

export class WallPhotoError extends Error {
  constructor(public readonly problem: WallPhotoProblem) {
    super(problem);
  }
}

/** What the tile and the toast say when a photo cannot be used. */
/** 照片无法使用时图块和提示中的文字。 */
export function wallPhotoProblemText(error: unknown, tr: (zh: string, en: string) => string): string {
  if (error instanceof WallPhotoError && error.problem === 'size') return tr('这张图片太大了，请换一张', 'This photo is too large. Try another.');
  return tr('这张图片无法读取', "Couldn't read this photo");
}

/** One encoding of the full photo: the size to draw and the JPEG quality. */
/** 完整照片的一次编码：绘制的尺寸和 JPEG 质量。 */
export interface WallEncodeAttempt {
  size: Size;
  quality: number;
}

/**
 * The encodings tried for a photo of `source` size, in order: the long-edge copy at each quality down to the lowest,
 * then smaller copies at the lowest quality, never below the preview's edge.
 * 尺寸为 `source` 的照片依次尝试的编码：先在长边尺寸下逐级降低质量直到最低，再以最低质量逐次缩小尺寸，但不小于预览图的边长。
 */
export function wallPhotoAttempts(source: Size): WallEncodeAttempt[] {
  const full = scaleToLongEdge(source, WALL_IMAGE_LONG_EDGE);
  const attempts: WallEncodeAttempt[] = WALL_PHOTO_QUALITIES.map((quality) => ({ size: full, quality }));
  const lowest = WALL_PHOTO_QUALITIES[WALL_PHOTO_QUALITIES.length - 1] ?? WALL_PHOTO_QUALITY;
  let size = full;
  for (let tries = 0; tries < WALL_PHOTO_EDGE_TRIES; tries += 1) {
    const next = { width: Math.max(1, Math.round(size.width * WALL_PHOTO_EDGE_STEP)), height: Math.max(1, Math.round(size.height * WALL_PHOTO_EDGE_STEP)) };
    if (Math.max(next.width, next.height) < WALL_IMAGE_PREVIEW_EDGE || (next.width === size.width && next.height === size.height)) break;
    attempts.push({ size: next, quality: lowest });
    size = next;
  }
  return attempts;
}

/** The preview's size for a photo of `source` size; never scaled up. */
/** 尺寸为 `source` 的照片的预览图尺寸；不会放大。 */
export function wallPreviewSize(source: Size): Size {
  return scaleToLongEdge(source, WALL_IMAGE_PREVIEW_EDGE);
}

/** A canvas output the server takes: a non-empty JPEG. Anything else counts as the canvas failing. */
/** 服务器接受的画布输出：非空的 JPEG。其他情况都视为画布失败。 */
export function asJpeg(blob: Blob | null | undefined): Blob | null {
  return blob && blob.size > 0 && blob.type === 'image/jpeg' ? blob : null;
}

export type WallEncodeResult = { ok: true; blob: Blob; attempt: WallEncodeAttempt } | { ok: false; problem: 'size' | 'canvas' };

/**
 * Runs the attempts in order and keeps the first JPEG within `maxBytes`. A try the canvas fails (null) is skipped,
 * since a smaller canvas may still work on a phone short of memory. Fails with size when some JPEG came out but
 * none fitted, canvas when none came out at all.
 * 按顺序进行各次尝试，保留第一个不超过 `maxBytes` 的 JPEG。画布失败的尝试（null）会跳过，因为内存紧张的手机上更小的画布可能仍然可用。
 * 有 JPEG 生成但都超过上限时以 size 失败；一个都没有生成时以 canvas 失败。
 */
export async function encodeWithinLimit(
  attempts: readonly WallEncodeAttempt[],
  encode: (attempt: WallEncodeAttempt) => Promise<Blob | null>,
  maxBytes: number = WALL_IMAGE_MAX_BYTES,
): Promise<WallEncodeResult> {
  let encoded = false;
  for (const attempt of attempts) {
    const blob = asJpeg(await encode(attempt));
    if (!blob) continue;
    encoded = true;
    if (blob.size <= maxBytes) return { ok: true, blob, attempt };
  }
  return { ok: false, problem: encoded ? 'size' : 'canvas' };
}

const FULL_VARIANT: VariantSpec = { longEdge: WALL_IMAGE_LONG_EDGE, type: 'image/jpeg', quality: WALL_PHOTO_QUALITY };
const PREVIEW_VARIANT: VariantSpec = { longEdge: WALL_IMAGE_PREVIEW_EDGE, type: 'image/jpeg', quality: WALL_PREVIEW_QUALITY };

/**
 * The main-thread fallback: decodes again and encodes the full photo through the attempts (starting at `from`), and
 * the preview when the worker gave none. Rejects with WallPhotoError.
 * 主线程后备方案：重新解码，按各次尝试（从 `from` 开始）编码完整照片；Worker 没有给出预览图时也在这里生成。失败时以 WallPhotoError 拒绝。
 */
async function prepareOnMainThread(file: Blob, from: number, kept: { full: { blob: Blob; width: number; height: number } | null; preview: Blob | null }): Promise<WallPreparedPhoto> {
  let decoded: Awaited<ReturnType<typeof decodeImage>>;
  try {
    decoded = await decodeImage(file);
  } catch {
    throw new WallPhotoError('decode');
  }
  // The canvas of the current size, shared by the tries at that size; a holder, since a callback replaces it.
  // 当前尺寸的画布，同一尺寸的各次尝试共用；用一个容器保存，因为回调会替换它。
  const held: { canvas: DrawingCanvas | null } = { canvas: null };
  try {
    if (!isUsableSize(decoded.width, decoded.height)) throw new WallPhotoError('decode');
    let full = kept.full;
    if (!full) {
      const result = await encodeWithinLimit(wallPhotoAttempts(decoded).slice(from), async (attempt) => {
        const current = held.canvas;
        if (!current || current.width !== attempt.size.width || current.height !== attempt.size.height) {
          if (current) releaseCanvas(current);
          held.canvas = drawScaled(decoded.source, fullRect(decoded), attempt.size, documentCanvas);
        }
        return held.canvas ? encodeCanvas(held.canvas, 'image/jpeg', attempt.quality) : null;
      });
      if (!result.ok) throw new WallPhotoError(result.problem === 'size' ? 'size' : 'decode');
      full = { blob: result.blob, width: result.attempt.size.width, height: result.attempt.size.height };
    }
    let preview = kept.preview;
    if (!preview) {
      const small = drawScaled(decoded.source, fullRect(decoded), wallPreviewSize(decoded), documentCanvas);
      if (small) {
        try {
          preview = asJpeg(await encodeCanvas(small, 'image/jpeg', WALL_PREVIEW_QUALITY));
        } finally {
          releaseCanvas(small);
        }
      }
    }
    if (!preview) throw new WallPhotoError('decode');
    return { full: full.blob, preview, width: full.width, height: full.height };
  } finally {
    if (held.canvas) releaseCanvas(held.canvas);
    decoded.release();
  }
}

/**
 * The full JPEG and the preview of a picked photo. Always drawn again, never the original bytes. Rejects with
 * WallPhotoError: decode when the photo cannot be read, size when it cannot be brought under the limit.
 * 选中照片的完整 JPEG 和预览图。总是重新绘制，从不使用原始字节。失败时以 WallPhotoError 拒绝：无法读取照片时为 decode，无法压到上限以内时为 size。
 */
export async function prepareWallPhoto(file: Blob): Promise<WallPreparedPhoto> {
  let outputs: ({ blob: Blob; width: number; height: number } | null)[];
  try {
    outputs = (await renderVariants(file, [FULL_VARIANT, PREVIEW_VARIANT])).outputs;
  } catch {
    // Neither the worker nor the main thread could decode it.
    // Worker 和主线程都无法解码。
    throw new WallPhotoError('decode');
  }
  const [fullOut = null, previewOut = null] = outputs;
  const fullBlob = asJpeg(fullOut?.blob);
  const preview = asJpeg(previewOut?.blob);
  const full = fullOut && fullBlob && fullBlob.size <= WALL_IMAGE_MAX_BYTES ? { blob: fullBlob, width: fullOut.width, height: fullOut.height } : null;
  if (full && preview) return { full: full.blob, preview, width: full.width, height: full.height };
  // Too large at 0.85 (start at the next quality) or a canvas that failed (start again from the top).
  // 0.85 下仍然太大（从下一档质量开始），或画布失败（从头开始）。
  return prepareOnMainThread(file, fullBlob ? 1 : 0, { full, preview });
}
