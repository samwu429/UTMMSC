import { useId, useRef, useState } from 'react';
import { useTr } from '../../../shared/i18n/locale';
import { WxSpinner } from '../../../shared/ui/WxSpinner';
import { WALL_PHOTO_RULES } from '../copy';
import type { WallDraftMedia } from '../model';

type Translate = (zh: string, en: string) => string;

export interface WallPhotoTilesProps {
  media: readonly WallDraftMedia[];
  /** The category's cap (WALL_CATEGORY_SPECS[c].maxImages). */
  /** 分类的上限（WALL_CATEGORY_SPECS[c].maxImages）。 */
  max: number;
  online: boolean;
  canRetry(id: string): boolean;
  /** The files picked, in order; the page keeps as many as there is room for. */
  /** 按顺序选中的文件；页面按剩余空位保留。 */
  onPick(files: File[]): void;
  onRemove(id: string): void;
  onRetry(id: string): void;
}

function tileLabel(item: WallDraftMedia, index: number, count: number, online: boolean, retryable: boolean, tr: Translate): string {
  const base = tr(`图片 ${index + 1}，共 ${count} 张`, `Photo ${index + 1} of ${count}`);
  switch (item.status) {
    case 'preparing':
      return tr(`${base}，正在处理`, `${base}, preparing`);
    case 'uploading':
      return online ? tr(`${base}，已上传 ${Math.round(item.progress * 100)}%`, `${base}, ${Math.round(item.progress * 100)}% uploaded`) : tr(`${base}，等待网络`, `${base}, waiting for network`);
    case 'failed':
      return retryable ? tr(`${base}，上传失败，轻触重试`, `${base}, upload failed. Tap to retry`) : tr(`${base}，${item.failure ?? '无法使用'}`, `${base}, ${item.failure ?? "can't be used"}`);
    case 'done':
      return base;
  }
}

/**
 * The tile's thumbnail. A file the browser cannot draw (the same one prepare then refuses) shows the plain tile, not
 * the browser's broken-image mark in its corner.
 * 图块的缩略图。浏览器画不出来的文件（随后处理时也会被拒绝）只显示素色图块，而不是角落里浏览器的破图标记。
 */
function TileImage({ src }: { src: string }) {
  const [broken, setBroken] = useState<string | null>(null);
  if (broken === src) return null;
  return <img src={src} alt="" draggable={false} decoding="async" onError={() => setBroken(src)} className="h-full w-full select-none object-cover" />;
}

/** A white ring that fills clockwise with the upload. */
/** 随上传进度顺时针填满的白色圆环。 */
function ProgressRing({ progress }: { progress: number }) {
  const radius = 11;
  const circumference = 2 * Math.PI * radius;
  const shown = Math.max(0.04, Math.min(1, progress));
  return (
    <svg viewBox="0 0 28 28" className="h-7 w-7 -rotate-90 drop-shadow" aria-hidden>
      <circle cx="14" cy="14" r={radius} fill="none" stroke="#fff" strokeOpacity="0.35" strokeWidth="3" />
      <circle
        cx="14"
        cy="14"
        r={radius}
        fill="none"
        stroke="#fff"
        strokeWidth="3"
        strokeLinecap="round"
        strokeDasharray={circumference}
        strokeDashoffset={circumference * (1 - shown)}
        className="transition-[stroke-dashoffset] duration-200 motion-reduce:transition-none"
      />
    </svg>
  );
}

/**
 * The composer's photos: a thumbnail per photo as soon as it is picked, the upload ring over it, a red mark when it
 * failed (a tap tries again where the queue can; a photo that cannot be read can only be removed), an × to remove
 * it, a + tile while there is room, the n/max count and the photo rules (copy.ts) beside the picker. The picker takes
 * any image; each one is drawn again before it goes (wallPhotoPrep).
 * 发帖页的图片：选中后立即显示缩略图，上面叠加上传进度环，失败时显示红色标记（队列可以重试时轻触即重试；无法读取的图片只能移除），
 * × 用来移除，还有空位时显示「+」图块，旁边是「n/上限」和图片规则（copy.ts）。选择器接受任何图片；每张图片在上传前都会重新绘制
 * （wallPhotoPrep）。
 */
export function WallPhotoTiles({ media, max, online, canRetry, onPick, onRemove, onRetry }: WallPhotoTilesProps) {
  const tr = useTr();
  const inputRef = useRef<HTMLInputElement>(null);
  const rulesId = useId();
  const count = media.length;
  const failures = [...new Set(media.filter((item) => item.status === 'failed' && item.failure).map((item) => item.failure as string))];
  return (
    <section aria-label={tr('图片', 'Photos')}>
      <ul className="grid grid-cols-4 gap-2">
        {media.map((item, index) => {
          const retryable = item.status === 'failed' && canRetry(item.id);
          return (
            <li key={item.id} className="relative aspect-square overflow-hidden rounded-lg bg-stone-200">
              <button
                type="button"
                onClick={() => {
                  if (retryable) onRetry(item.id);
                }}
                aria-label={tileLabel(item, index, count, online, retryable, tr)}
                aria-disabled={!retryable}
                className="absolute inset-0 block"
              >
                {item.localUrl ? <TileImage src={item.localUrl} /> : null}
                {item.status === 'preparing' ? (
                  <span className="absolute inset-0 flex items-center justify-center bg-black/20">
                    <WxSpinner size={20} label="" />
                  </span>
                ) : null}
                {item.status === 'uploading' ? (
                  <span className="absolute inset-0 flex items-center justify-center bg-black/30">
                    <ProgressRing progress={item.progress} />
                  </span>
                ) : null}
                {item.status === 'failed' ? (
                  <span className="absolute inset-0 flex items-center justify-center bg-black/45">
                    <span aria-hidden className="flex h-7 w-7 items-center justify-center rounded-full bg-wx-red text-[17px] font-bold leading-none text-white shadow">
                      !
                    </span>
                  </span>
                ) : null}
              </button>
              <button
                type="button"
                onClick={() => onRemove(item.id)}
                aria-label={tr(`移除图片 ${index + 1}`, `Remove photo ${index + 1}`)}
                className="absolute right-0 top-0 flex h-9 w-9 items-start justify-end p-1"
              >
                <span aria-hidden className="flex h-6 w-6 items-center justify-center rounded-full bg-black/55 text-white">
                  <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
                    <path d="M6 6l12 12M18 6 6 18" />
                  </svg>
                </span>
              </button>
            </li>
          );
        })}
        {count < max ? (
          <li className="aspect-square">
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              aria-describedby={rulesId}
              className="flex h-full w-full flex-col items-center justify-center gap-0.5 rounded-lg border border-dashed border-stone-300 bg-white/60 text-stone-500 active:bg-white"
            >
              <svg viewBox="0 0 24 24" className="h-7 w-7" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" aria-hidden>
                <path d="M12 5v14M5 12h14" />
              </svg>
              <span className="text-[12px] leading-4">{tr('添加图片', 'Add photo')}</span>
            </button>
          </li>
        ) : null}
      </ul>
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        multiple
        tabIndex={-1}
        aria-hidden
        className="sr-only"
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          event.target.value = '';
          if (files.length > 0) onPick(files);
        }}
      />
      {failures.length > 0 ? (
        <p role="alert" className="mt-2 px-1 text-[13px] leading-5 text-wx-red">
          {failures.join(tr('；', '; '))}
        </p>
      ) : null}
      <p className="mt-2 flex items-start justify-between gap-3 px-1 text-[12px] leading-[18px] text-stone-500">
        <span id={rulesId}>{tr(WALL_PHOTO_RULES.zh, WALL_PHOTO_RULES.en)}</span>
        <span className="shrink-0 tabular-nums" aria-label={tr(`已选 ${count} 张，最多 ${max} 张`, `${count} of ${max} photos`)}>
          {count}/{max}
        </span>
      </p>
    </section>
  );
}
