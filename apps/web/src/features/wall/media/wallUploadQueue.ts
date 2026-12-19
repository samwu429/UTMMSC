import type { WallMedia, WallUploadResponse } from '@utmmsc/shared';
import type { WallDraftMedia } from '../model';
import type { WallPreparedPhoto } from './wallPhotoPrep';

/**
 * The photo uploads of the 表白墙 composer, on the pattern of 好友动态's composeQueue: each picked photo shows at once
 * as a tile, is prepared one at a time (wallPhotoPrep: the full JPEG and its preview), then both go to
 * POST /wall/media, three photos at a time, with a progress figure per tile. A failed upload is tried twice more with
 * backoff; while the device is offline nothing starts, uploads in flight go back to the queue without spending a
 * try, and everything resumes on online. Once both are stored the tile holds the WallMedia that 发布 sends.
 * The tiles live in the draft (WallDraft.media) through a sink, so the composer can close and open again while
 * uploads go on; a tile that leaves the draft (removed, the draft cleared or published, a sign-out) stops its upload.
 * Everything that touches the browser comes in through WallUploadEnv, so the queue is tested in Node.
 * 表白墙发帖页的照片上传，沿用好友动态 composeQueue 的做法：每张选中的照片立即显示为一个图块，依次处理（wallPhotoPrep：完整的 JPEG
 * 和预览图），然后两者都上传到 POST /wall/media，同时最多三张照片，每个图块都有进度。上传失败会退避后再试两次；设备离线期间不开始新的
 * 上传，正在进行的上传退回队列且不计入重试次数，联网后全部继续。两者都保存后，图块持有「发布」要发送的 WallMedia。
 * 图块经由 sink 保存在草稿中（WallDraft.media），因此上传期间发帖页可以关闭再打开；离开草稿的图块（被移除、草稿被清除或发出、退出登录）
 * 会停止上传。所有涉及浏览器的部分都经由 WallUploadEnv 传入，因此可以在 Node 中测试。
 */

/** Photos uploading at once. */
/** 同时上传的照片数。 */
export const WALL_UPLOAD_CONCURRENCY = 3;
/** Tries after the first failure of a photo. */
/** 照片第一次失败后的重试次数。 */
export const WALL_UPLOAD_RETRIES = 2;
/** Wait before each retry. */
/** 每次重试之前的等待时间。 */
export const WALL_RETRY_DELAYS_MS: readonly number[] = [1500, 4000];
/**
 * How long a stored upload is trusted for a post. The server deletes uploads no post uses after 24 hours, and a draft
 * stays in memory for as long as the app does, so an upload stored longer ago than this is sent again (renewExpired)
 * before 发布.
 * 已保存的上传可用于发帖的时长。服务器会在 24 小时后删除没有被任何帖子使用的上传，而草稿只要应用还在就一直保存在内存中，因此保存时间超过
 * 这个时长的上传会在「发布」之前重新上传（renewExpired）。
 */
export const WALL_UPLOAD_REUSE_MS = 20 * 60 * 60 * 1000;
/** Progress changes smaller than this are not written to the draft. */
/** 小于这个幅度的进度变化不写入草稿。 */
const PROGRESS_STEP = 0.01;

/**
 * Uploads one JPEG, reporting progress from 0 to 1. Rejects with a TypeError on a network failure, an error carrying
 * the HTTP status otherwise (ApiClientError), and an AbortError when the signal fires.
 * 上传一张 JPEG，并报告 0 到 1 的进度。网络失败时以 TypeError 拒绝，其他失败时以带 HTTP 状态码的错误（ApiClientError）拒绝，
 * signal 触发时以 AbortError 拒绝。
 */
export type WallUploadTransport = (file: Blob, options: { signal: AbortSignal; onProgress: (fraction: number) => void }) => Promise<WallUploadResponse>;

/** Where the tiles live: the draft in the wall store, or a fake in tests. */
/** 图块所在的地方：表白墙 store 中的草稿，测试时为替身。 */
export interface WallUploadSink {
  /** Adds a tile; a sink without a draft ignores it, which has() then shows. */
  /** 加入一个图块；没有草稿的 sink 会忽略它，has() 随后能看出来。 */
  add(tile: WallDraftMedia): void;
  update(id: string, patch: Partial<Omit<WallDraftMedia, 'id'>>): void;
  /** Takes the tile out and lets go of its thumbnail URL. */
  /** 移除图块并释放其缩略图地址。 */
  remove(id: string): void;
  has(id: string): boolean;
}

export interface WallUploadEnv {
  upload: WallUploadTransport;
  /** Rejects when the photo cannot be used (WallPhotoError); the tile then fails without a retry. */
  /** 照片无法使用时拒绝（WallPhotoError）；图块随即失败，且不能重试。 */
  prepare(file: Blob): Promise<WallPreparedPhoto>;
  createObjectURL(blob: Blob): string;
  revokeObjectURL(url: string): void;
  isOnline(): boolean;
  /** Calls back on every online or offline event. Returns the unsubscribe function. */
  /** 每次 online 或 offline 事件时回调。返回取消订阅的函数。 */
  watchOnline(listener: (online: boolean) => void): () => void;
  /** Runs `task` after `ms`. Returns the function that cancels it. */
  /** 在 `ms` 之后运行 `task`。返回取消它的函数。 */
  schedule(task: () => void, ms: number): () => void;
  /** The localized line a failed tile carries, for a preparing or an upload failure. */
  /** 失败图块附带的已翻译文字，用于处理失败或上传失败。 */
  failureText(error: unknown): string;
  newId(): string;
  /** The current time in ms, for the age of stored uploads. */
  /** 当前时间（毫秒），用于计算已保存上传的存放时长。 */
  now(): number;
}

export interface WallUploadQueue {
  /** Adds a tile per file after the current ones and starts preparing them. Returns the new tile ids. */
  /** 为每个文件在现有图块之后加入一个图块，并开始处理。返回新图块的 id。 */
  add(files: readonly Blob[]): string[];
  /** Drops a tile: its upload is aborted and it leaves the draft. */
  /** 移除一个图块：中止其上传，并把它移出草稿。 */
  remove(id: string): void;
  /** Tapping a failed tile: tries its upload again; a photo that could not be prepared cannot be. */
  /** 轻触失败的图块：重新上传；无法处理的照片不能重试。 */
  retry(id: string): void;
  canRetry(id: string): boolean;
  /** Sends again every stored upload the server may have cleaned up by now. True when any was. */
  /** 重新上传服务器现在可能已经清理掉的已保存上传。有任何一个时为 true。 */
  renewExpired(): boolean;
  /** Stops and forgets the tiles that are no longer in the draft. */
  /** 停止并忘记已不在草稿中的图块。 */
  sync(): void;
}

/** The error a removed tile's upload gets; the same shape fetch and XHR use. */
/** 被移除图块的上传收到的错误；与 fetch 和 XHR 使用的形式相同。 */
export function wallUploadAbortError(): Error {
  if (typeof DOMException === 'function') return new DOMException('Upload aborted', 'AbortError');
  const error = new Error('Upload aborted');
  error.name = 'AbortError';
  return error;
}

export function isWallAbortError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { name?: unknown }).name === 'AbortError';
}

/**
 * Network failures, timeouts, rate limits and server errors are tried again; refusals such as a bad type are not, and
 * neither is the daily upload cap (429 wall_upload_limit), which a retry minutes later would only hit again.
 * 网络失败、超时、频率限制和服务器错误会重试；类型不对之类的拒绝不会，每日上传上限（429 wall_upload_limit）也不会，因为几分钟后
 * 重试只会再次碰到它。
 */
export function isRetryableWallUpload(error: unknown): boolean {
  if (error instanceof TypeError) return true;
  if (typeof error !== 'object' || error === null) return false;
  const { status, code } = error as { status?: unknown; code?: unknown };
  if (typeof status !== 'number' || code === 'wall_upload_limit') return false;
  return status === 0 || status === 408 || status === 429 || status >= 500;
}

type Phase = 'preparing' | 'queued' | 'uploading' | 'done' | 'failed';

interface Part {
  blob: Blob;
  stored: WallUploadResponse | null;
  /** Bytes sent in the current attempt. */
  /** 本次尝试已发送的字节数。 */
  loaded: number;
  /** env.now() when the server stored it; null while it is not stored. */
  /** 服务器保存它时的 env.now()；尚未保存时为 null。 */
  storedAt: number | null;
}

interface Entry {
  id: string;
  /** The picked file, until it is prepared. */
  /** 选中的文件，处理完成之前保留。 */
  file: Blob | null;
  /** The thumbnail URL the tile shows now. */
  /** 图块当前显示的缩略图地址。 */
  localUrl: string;
  phase: Phase;
  full: Part | null;
  preview: Part | null;
  /** Failed attempts of the current run. */
  /** 本轮已失败的尝试次数。 */
  failures: number;
  /** False once the photo could not be prepared. */
  /** 照片无法处理后为 false。 */
  retryable: boolean;
  controller: AbortController | null;
  /** Cancels the pending retry; set while the entry waits out its backoff. */
  /** 取消待执行的重试；项目在退避等待期间设置。 */
  cancelRetry: (() => void) | null;
  /** The progress last written to the draft. */
  /** 最近一次写入草稿的进度。 */
  shown: number;
}

function progressOf(entry: Entry): number {
  if (entry.phase === 'done') return 1;
  const parts = [entry.full, entry.preview].filter((part): part is Part => part !== null);
  const total = parts.reduce((sum, part) => sum + part.blob.size, 0);
  if (!(total > 0)) return 0;
  const sent = parts.reduce((sum, part) => sum + (part.stored ? part.blob.size : Math.min(part.loaded, part.blob.size)), 0);
  return Math.min(1, Math.max(0, sent / total));
}

/** The WallMedia of a tile once both JPEGs are stored: keys from the server, size of the full photo. */
/** 两张 JPEG 都保存后图块的 WallMedia：key 来自服务器，尺寸为完整照片的尺寸。 */
function mediaOf(entry: Entry): WallMedia | null {
  const full = entry.full?.stored;
  const preview = entry.preview?.stored;
  if (!full || !preview) return null;
  return { key: full.key, previewKey: preview.key, width: full.width, height: full.height };
}

/** The draft's view of a phase: waiting in the queue shows as uploading. */
/** 阶段在草稿中的样子：在队列中等待显示为上传中。 */
function statusOf(phase: Phase): WallDraftMedia['status'] {
  return phase === 'queued' ? 'uploading' : phase;
}

export function createWallUploadQueue(env: WallUploadEnv, sink: WallUploadSink): WallUploadQueue {
  let entries: Entry[] = [];
  const prepQueue: Entry[] = [];
  let preparing = false;
  let stopWatching: (() => void) | null = null;

  const alive = (entry: Entry) => entries.includes(entry) && sink.has(entry.id);

  /** Writes the entry's state to its tile. */
  /** 把项目的状态写入它的图块。 */
  function show(entry: Entry, extra: Partial<Omit<WallDraftMedia, 'id'>> = {}) {
    if (!sink.has(entry.id)) return;
    entry.shown = progressOf(entry);
    sink.update(entry.id, { status: statusOf(entry.phase), progress: entry.shown, media: entry.phase === 'done' ? mediaOf(entry) : null, ...extra });
  }

  function stopEntry(entry: Entry) {
    entry.controller?.abort();
    entry.controller = null;
    entry.cancelRetry?.();
    entry.cancelRetry = null;
  }

  function forget(entry: Entry) {
    stopEntry(entry);
    entries = entries.filter((other) => other !== entry);
    if (entries.length === 0) {
      stopWatching?.();
      stopWatching = null;
    }
  }

  function watch() {
    if (stopWatching) return;
    stopWatching = env.watchOnline((online) => {
      if (!online) {
        // An XHR on a dropped network can hang for minutes, so uploads in flight go back to the queue at once.
        // 网络断开时 XHR 可能挂起好几分钟，因此正在进行的上传立即退回队列。
        for (const entry of entries) {
          if (entry.phase !== 'uploading') continue;
          entry.controller?.abort();
          entry.controller = null;
          entry.phase = 'queued';
          show(entry);
        }
      }
      pump();
    });
  }

  function pump() {
    if (!env.isOnline()) return;
    for (const entry of [...entries]) {
      // Counted afresh each time: starting one writes to the draft, whose listeners may pump again meanwhile.
      // 每次都重新计数：开始一个上传会写入草稿，草稿的监听者可能在此期间再次调用 pump。
      if (entries.filter((other) => other.phase === 'uploading').length >= WALL_UPLOAD_CONCURRENCY) break;
      if (entry.phase !== 'queued' || entry.cancelRetry || !entries.includes(entry)) continue;
      void run(entry);
    }
  }

  async function run(entry: Entry) {
    const controller = new AbortController();
    entry.controller = controller;
    entry.phase = 'uploading';
    show(entry);
    const current = () => alive(entry) && entry.controller === controller;
    try {
      for (const part of [entry.full, entry.preview]) {
        if (!part || part.stored) continue;
        part.loaded = 0;
        const stored = await env.upload(part.blob, {
          signal: controller.signal,
          onProgress: (fraction) => {
            if (!current()) return;
            part.loaded = Math.max(0, Math.min(1, fraction)) * part.blob.size;
            if (Math.abs(progressOf(entry) - entry.shown) < PROGRESS_STEP) return;
            show(entry);
          },
        });
        if (!current()) return;
        part.stored = stored;
        part.storedAt = env.now();
        part.loaded = part.blob.size;
        show(entry);
      }
      entry.controller = null;
      entry.phase = 'done';
      entry.failures = 0;
      show(entry, { failure: null });
    } catch (error) {
      if (!current()) {
        if (!alive(entry) && entries.includes(entry)) forget(entry);
        return;
      }
      entry.controller = null;
      if (isWallAbortError(error)) return;
      if (!env.isOnline()) {
        // Offline: wait for online without spending a try.
        // 离线：等待联网，不计入重试次数。
        entry.phase = 'queued';
        show(entry);
      } else if (isRetryableWallUpload(error) && entry.failures < WALL_UPLOAD_RETRIES) {
        const delay = WALL_RETRY_DELAYS_MS[entry.failures] ?? WALL_RETRY_DELAYS_MS[WALL_RETRY_DELAYS_MS.length - 1] ?? 0;
        entry.failures += 1;
        entry.phase = 'queued';
        entry.cancelRetry = env.schedule(() => {
          entry.cancelRetry = null;
          pump();
        }, delay);
        show(entry);
      } else {
        entry.phase = 'failed';
        show(entry, { failure: env.failureText(error) });
      }
    } finally {
      pump();
    }
  }

  function applyPrepared(entry: Entry, prepared: WallPreparedPhoto) {
    entry.file = null;
    entry.full = { blob: prepared.full, stored: null, loaded: 0, storedAt: null };
    entry.preview = { blob: prepared.preview, stored: null, loaded: 0, storedAt: null };
    entry.phase = 'queued';
    // The thumbnail becomes the prepared preview: small, upright and the very image that goes up. The picked
    // file's URL served only while preparing.
    // 缩略图换成处理好的预览图：体积小、方向正确，而且正是要上传的那张图。选中文件的地址只在处理期间使用。
    const picked = entry.localUrl;
    entry.localUrl = env.createObjectURL(prepared.preview);
    show(entry, { localUrl: entry.localUrl });
    env.revokeObjectURL(picked);
  }

  async function runPrep() {
    if (preparing) return;
    const entry = prepQueue.shift();
    if (!entry) return;
    if (!alive(entry) || !entry.file) {
      void runPrep();
      return;
    }
    preparing = true;
    try {
      const prepared = await env.prepare(entry.file);
      if (!alive(entry)) {
        if (entries.includes(entry)) forget(entry);
        return;
      }
      applyPrepared(entry, prepared);
      pump();
    } catch (error) {
      if (!alive(entry)) {
        if (entries.includes(entry)) forget(entry);
        return;
      }
      entry.file = null;
      entry.phase = 'failed';
      entry.retryable = false;
      show(entry, { failure: env.failureText(error) });
    } finally {
      preparing = false;
      void runPrep();
    }
  }

  function requeue(entry: Entry): boolean {
    if (!entry.retryable) return false;
    if (entry.phase === 'queued' && entry.cancelRetry) {
      // 重试 should not sit out the rest of a backoff.
      // 「重试」不必等完剩下的退避时间。
      entry.cancelRetry();
      entry.cancelRetry = null;
      return true;
    }
    if (entry.phase !== 'failed') return false;
    entry.phase = 'queued';
    entry.failures = 0;
    show(entry, { failure: null });
    return true;
  }

  return {
    add(files) {
      const ids: string[] = [];
      for (const file of files) {
        const id = env.newId();
        const localUrl = env.createObjectURL(file);
        sink.add({ id, localUrl, status: 'preparing', progress: 0, media: null, failure: null });
        if (!sink.has(id)) {
          // No draft to hold it.
          // 没有草稿可以容纳它。
          env.revokeObjectURL(localUrl);
          continue;
        }
        const entry: Entry = { id, file, localUrl, phase: 'preparing', full: null, preview: null, failures: 0, retryable: true, controller: null, cancelRetry: null, shown: 0 };
        entries.push(entry);
        prepQueue.push(entry);
        ids.push(id);
      }
      if (ids.length > 0) watch();
      void runPrep();
      return ids;
    },
    remove(id) {
      const entry = entries.find((other) => other.id === id);
      if (entry) forget(entry);
      if (sink.has(id)) sink.remove(id);
      pump();
    },
    retry(id) {
      const entry = entries.find((other) => other.id === id);
      if (!entry || !alive(entry) || !requeue(entry)) return;
      pump();
    },
    canRetry(id) {
      const entry = entries.find((other) => other.id === id);
      return !!entry && entry.retryable && entry.phase === 'failed';
    },
    renewExpired() {
      const now = env.now();
      let renewed = false;
      for (const entry of entries) {
        if (entry.phase !== 'done' || !alive(entry)) continue;
        let expired = false;
        for (const part of [entry.full, entry.preview]) {
          if (!part?.stored || part.storedAt === null || now - part.storedAt < WALL_UPLOAD_REUSE_MS) continue;
          part.stored = null;
          part.storedAt = null;
          part.loaded = 0;
          expired = true;
        }
        if (!expired) continue;
        entry.phase = 'queued';
        entry.failures = 0;
        show(entry);
        renewed = true;
      }
      if (renewed) pump();
      return renewed;
    },
    sync() {
      for (const entry of [...entries]) if (!sink.has(entry.id)) forget(entry);
      pump();
    },
  };
}
