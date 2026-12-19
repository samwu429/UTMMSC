import { describe, expect, it } from 'vitest';
import type { WallUploadResponse } from '@utmmsc/shared';
import type { WallDraftMedia } from '../model';
import { WallPhotoError, type WallPreparedPhoto } from './wallPhotoPrep';
import {
  WALL_RETRY_DELAYS_MS,
  WALL_UPLOAD_CONCURRENCY,
  WALL_UPLOAD_RETRIES,
  WALL_UPLOAD_REUSE_MS,
  createWallUploadQueue,
  isRetryableWallUpload,
  isWallAbortError,
  wallUploadAbortError,
  type WallUploadEnv,
  type WallUploadSink,
} from './wallUploadQueue';

interface FakeUpload {
  blob: Blob;
  aborted: boolean;
  settled: boolean;
  progress(fraction: number): void;
  succeed(stored?: Partial<WallUploadResponse>): void;
  fail(error: unknown): void;
}

interface FakePrep {
  file: Blob;
  succeed(prepared?: Partial<WallPreparedPhoto>): void;
  fail(error: unknown): void;
}

interface FakeTimer {
  ms: number;
  task: () => void;
  cancelled: boolean;
  ran: boolean;
}

/** Lets pending promise callbacks run. */
/** 让待处理的 promise 回调执行。 */
function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** An HTTP refusal as ApiClientError carries it. */
/** ApiClientError 所带的 HTTP 拒绝。 */
function httpError(status: number): Error & { status: number } {
  return Object.assign(new Error(`http ${status}`), { status });
}

function photo(name: string, bytes = 100): Blob {
  return new Blob([new Uint8Array(bytes)], { type: name.endsWith('.png') ? 'image/png' : 'image/jpeg' });
}

/** The draft's tiles, as the wall store would keep them. */
/** 草稿中的图块，与表白墙 store 保存的方式相同。 */
function fakeSink({ draft = true }: { draft?: boolean } = {}) {
  let tiles: WallDraftMedia[] = [];
  let hasDraft = draft;
  const revokedBySink: string[] = [];
  const sink: WallUploadSink = {
    add: (tile) => {
      if (hasDraft) tiles = [...tiles, tile];
    },
    update: (id, patch) => {
      tiles = tiles.map((tile) => (tile.id === id ? { ...tile, ...patch } : tile));
    },
    remove: (id) => {
      const tile = tiles.find((other) => other.id === id);
      if (tile) revokedBySink.push(tile.localUrl);
      tiles = tiles.filter((other) => other.id !== id);
    },
    has: (id) => tiles.some((tile) => tile.id === id),
  };
  return {
    sink,
    tiles: () => tiles,
    statuses: () => tiles.map((tile) => tile.status),
    /** The draft was cleared or published: every tile goes at once. */
    /** 草稿被清除或已发出：所有图块一起离开。 */
    clear() {
      for (const tile of tiles) revokedBySink.push(tile.localUrl);
      tiles = [];
      hasDraft = false;
    },
    revokedBySink,
  };
}

function fakeEnv({ autoPrepare = true }: { autoPrepare?: boolean } = {}) {
  let online = true;
  let clock = 0;
  let urlSeq = 0;
  let keySeq = 0;
  let idSeq = 0;
  const live = new Set<string>();
  const uploads: FakeUpload[] = [];
  const preps: FakePrep[] = [];
  const timers: FakeTimer[] = [];
  const onlineListeners = new Set<(online: boolean) => void>();

  const env: WallUploadEnv = {
    upload: (blob, { signal, onProgress }) =>
      new Promise<WallUploadResponse>((resolve, reject) => {
        const upload: FakeUpload = {
          blob,
          aborted: false,
          settled: false,
          progress: (fraction) => onProgress(fraction),
          succeed: (stored) => {
            keySeq += 1;
            upload.settled = true;
            resolve({ key: `wall/${String(keySeq).padStart(32, '0')}.jpg`, width: blob.size === 10 ? 720 : 2048, height: blob.size === 10 ? 540 : 1536, ...stored });
          },
          fail: (error) => {
            upload.settled = true;
            reject(error);
          },
        };
        signal.addEventListener('abort', () => {
          upload.aborted = true;
          reject(wallUploadAbortError());
        });
        uploads.push(upload);
      }),
    prepare: (file) =>
      new Promise<WallPreparedPhoto>((resolve, reject) => {
        const prep: FakePrep = {
          file,
          succeed: (prepared) =>
            resolve({ full: new Blob([new Uint8Array(90)], { type: 'image/jpeg' }), preview: new Blob([new Uint8Array(10)], { type: 'image/jpeg' }), width: 2048, height: 1536, ...prepared }),
          fail: reject,
        };
        preps.push(prep);
        if (autoPrepare) prep.succeed();
      }),
    createObjectURL: () => {
      urlSeq += 1;
      const url = `blob:${urlSeq}`;
      live.add(url);
      return url;
    },
    revokeObjectURL: (url) => {
      live.delete(url);
    },
    isOnline: () => online,
    watchOnline: (listener) => {
      onlineListeners.add(listener);
      return () => {
        onlineListeners.delete(listener);
      };
    },
    schedule: (task, ms) => {
      const timer: FakeTimer = { ms, task, cancelled: false, ran: false };
      timers.push(timer);
      return () => {
        timer.cancelled = true;
      };
    },
    failureText: (error) => (error instanceof WallPhotoError ? 'unreadable' : isWallAbortError(error) ? 'cancelled' : `failed ${(error as { status?: number }).status ?? 'network'}`),
    newId: () => {
      idSeq += 1;
      return `p${idSeq}`;
    },
    now: () => clock,
  };

  return {
    env,
    live,
    uploads,
    preps,
    timers,
    listenerCount: () => onlineListeners.size,
    inFlight: () => uploads.filter((upload) => !upload.aborted && !upload.settled),
    advance(ms: number) {
      clock += ms;
    },
    setOnline(value: boolean) {
      online = value;
      for (const listener of [...onlineListeners]) listener(value);
    },
    runTimers() {
      for (const timer of timers) {
        if (timer.cancelled || timer.ran) continue;
        timer.ran = true;
        timer.task();
      }
    },
  };
}

function setup(options: { autoPrepare?: boolean; draft?: boolean } = {}) {
  const fake = fakeEnv(options);
  const draft = fakeSink(options);
  const queue = createWallUploadQueue(fake.env, draft.sink);
  return { fake, draft, queue };
}

/** Finishes the full photo and the preview of the upload slots given, in order. */
/** 按顺序完成给定上传位置的完整照片和预览图。 */
async function finishAll(fake: ReturnType<typeof fakeEnv>) {
  for (let round = 0; round < 20 && fake.inFlight().length > 0; round += 1) {
    for (const upload of fake.inFlight()) upload.succeed();
    await flush();
  }
}

describe('wall upload queue', () => {
  it('shows a tile at once, then prepares and uploads the full photo and its preview', async () => {
    const { fake, draft, queue } = setup({ autoPrepare: false });
    const ids = queue.add([photo('a.jpg')]);
    expect(ids).toEqual(['p1']);
    expect(draft.tiles()).toEqual([{ id: 'p1', localUrl: 'blob:1', status: 'preparing', progress: 0, media: null, failure: null }]);
    fake.preps[0]?.succeed();
    await flush();
    // The thumbnail is now the prepared preview; the picked file's URL is let go.
    // 缩略图换成处理好的预览图；选中文件的地址被释放。
    expect(draft.tiles()[0]).toMatchObject({ status: 'uploading', localUrl: 'blob:2' });
    expect(fake.live.has('blob:1')).toBe(false);
    expect(fake.uploads).toHaveLength(1);
    expect(fake.uploads[0]?.blob.size).toBe(90);
    fake.uploads[0]?.succeed({ key: `wall/${'a'.repeat(32)}.jpg`, width: 2048, height: 1536 });
    await flush();
    expect(fake.uploads[1]?.blob.size).toBe(10);
    fake.uploads[1]?.succeed({ key: `wall/${'b'.repeat(32)}.jpg`, width: 720, height: 540 });
    await flush();
    expect(draft.tiles()[0]).toEqual({
      id: 'p1',
      localUrl: 'blob:2',
      status: 'done',
      progress: 1,
      media: { key: `wall/${'a'.repeat(32)}.jpg`, previewKey: `wall/${'b'.repeat(32)}.jpg`, width: 2048, height: 1536 },
      failure: null,
    });
  });

  it('prepares one photo at a time', async () => {
    const { fake, queue } = setup({ autoPrepare: false });
    queue.add([photo('a.jpg'), photo('b.jpg'), photo('c.jpg')]);
    await flush();
    expect(fake.preps).toHaveLength(1);
    fake.preps[0]?.succeed();
    await flush();
    expect(fake.preps).toHaveLength(2);
  });

  it(`uploads at most ${WALL_UPLOAD_CONCURRENCY} photos at once`, async () => {
    const { fake, draft, queue } = setup();
    queue.add(['a', 'b', 'c', 'd', 'e'].map((name) => photo(`${name}.jpg`)));
    for (let round = 0; round < 6; round += 1) await flush();
    expect(fake.inFlight()).toHaveLength(WALL_UPLOAD_CONCURRENCY);
    // The first photo's full JPEG is stored, so its preview goes next in the same slot.
    // 第一张照片的完整 JPEG 已保存，同一位置接着上传它的预览图。
    fake.uploads[0]?.succeed();
    await flush();
    expect(fake.inFlight()).toHaveLength(WALL_UPLOAD_CONCURRENCY);
    expect(fake.inFlight().map((upload) => upload.blob.size)).toContain(10);
    await finishAll(fake);
    expect(draft.statuses()).toEqual(['done', 'done', 'done', 'done', 'done']);
    expect(new Set(draft.tiles().map((tile) => tile.media?.key)).size).toBe(5);
  });

  it('reports progress across the photo and its preview', async () => {
    const { fake, draft, queue } = setup();
    queue.add([photo('a.jpg')]);
    await flush();
    fake.uploads[0]?.progress(0.5);
    expect(draft.tiles()[0]?.progress).toBeCloseTo(0.45);
    fake.uploads[0]?.succeed();
    await flush();
    expect(draft.tiles()[0]?.progress).toBeCloseTo(0.9);
    fake.uploads[1]?.progress(0.5);
    expect(draft.tiles()[0]?.progress).toBeCloseTo(0.95);
  });

  it('tries a failed upload again with backoff, then marks it failed; 重试 starts over', async () => {
    const { fake, draft, queue } = setup();
    queue.add([photo('a.jpg')]);
    await flush();
    for (let attempt = 0; attempt < WALL_UPLOAD_RETRIES; attempt += 1) {
      fake.inFlight()[0]?.fail(httpError(503));
      await flush();
      expect(draft.tiles()[0]?.status).toBe('uploading');
      expect(fake.inFlight()).toHaveLength(0);
      expect(fake.timers[attempt]?.ms).toBe(WALL_RETRY_DELAYS_MS[attempt]);
      fake.runTimers();
      await flush();
      expect(fake.inFlight()).toHaveLength(1);
    }
    fake.inFlight()[0]?.fail(httpError(503));
    await flush();
    expect(draft.tiles()[0]).toMatchObject({ status: 'failed', failure: 'failed 503', media: null });
    expect(queue.canRetry('p1')).toBe(true);
    queue.retry('p1');
    await flush();
    expect(draft.tiles()[0]).toMatchObject({ status: 'uploading', failure: null });
    await finishAll(fake);
    expect(draft.tiles()[0]?.status).toBe('done');
  });

  it('does not try a refusal again', async () => {
    const { fake, draft, queue } = setup();
    queue.add([photo('a.jpg')]);
    await flush();
    fake.uploads[0]?.fail(httpError(400));
    await flush();
    expect(draft.tiles()[0]).toMatchObject({ status: 'failed', failure: 'failed 400' });
    expect(fake.timers).toHaveLength(0);
    expect(isRetryableWallUpload(httpError(400))).toBe(false);
    expect(isRetryableWallUpload(httpError(429))).toBe(true);
    expect(isRetryableWallUpload(new TypeError('Network request failed'))).toBe(true);
  });

  it('does not try again on the daily upload cap, which a retry minutes later would only hit again', async () => {
    const { fake, draft, queue } = setup();
    queue.add([photo('a.jpg')]);
    await flush();
    fake.uploads[0]?.fail(Object.assign(httpError(429), { code: 'wall_upload_limit' }));
    await flush();
    expect(draft.tiles()[0]).toMatchObject({ status: 'failed', failure: 'failed 429' });
    expect(fake.timers).toHaveLength(0);
    // A plain rate limit is still tried again.
    // 普通的频率限制仍会重试。
    expect(isRetryableWallUpload(Object.assign(httpError(429), { code: 'rate_limited' }))).toBe(true);
  });

  it('fails a photo that cannot be read, for good', async () => {
    const { fake, draft, queue } = setup({ autoPrepare: false });
    queue.add([photo('a.jpg'), photo('b.jpg')]);
    fake.preps[0]?.fail(new WallPhotoError('decode'));
    await flush();
    expect(draft.tiles()[0]).toMatchObject({ status: 'failed', failure: 'unreadable' });
    expect(queue.canRetry('p1')).toBe(false);
    queue.retry('p1');
    expect(draft.tiles()[0]?.status).toBe('failed');
    // The next photo is still prepared.
    // 下一张照片仍会处理。
    expect(fake.preps).toHaveLength(2);
  });

  it('waits while offline, puts uploads in flight back without spending a try, and resumes online', async () => {
    const { fake, draft, queue } = setup();
    queue.add([photo('a.jpg')]);
    await flush();
    expect(fake.inFlight()).toHaveLength(1);
    fake.setOnline(false);
    await flush();
    expect(fake.uploads[0]?.aborted).toBe(true);
    expect(draft.tiles()[0]?.status).toBe('uploading');
    expect(fake.inFlight()).toHaveLength(0);
    queue.add([photo('b.jpg')]);
    await flush();
    expect(fake.inFlight()).toHaveLength(0);
    fake.setOnline(true);
    await flush();
    expect(fake.inFlight()).toHaveLength(2);
    expect(fake.timers).toHaveLength(0);
    await finishAll(fake);
    expect(draft.statuses()).toEqual(['done', 'done']);
  });

  it('removing a tile aborts its upload and takes it out of the draft', async () => {
    const { fake, draft, queue } = setup();
    queue.add([photo('a.jpg'), photo('b.jpg')]);
    for (let round = 0; round < 3; round += 1) await flush();
    queue.remove('p1');
    expect(fake.uploads[0]?.aborted).toBe(true);
    expect(draft.tiles().map((tile) => tile.id)).toEqual(['p2']);
    expect(draft.revokedBySink).toEqual(['blob:3']);
    await finishAll(fake);
    expect(draft.statuses()).toEqual(['done']);
  });

  it('forgets every tile once the draft is cleared, stopping their uploads', async () => {
    const { fake, draft, queue } = setup();
    queue.add([photo('a.jpg'), photo('b.jpg')]);
    for (let round = 0; round < 3; round += 1) await flush();
    expect(fake.listenerCount()).toBe(1);
    draft.clear();
    queue.sync();
    expect(fake.uploads.every((upload) => upload.aborted)).toBe(true);
    expect(fake.listenerCount()).toBe(0);
    // A late answer writes nothing.
    // 迟到的回复不会写入任何内容。
    expect(draft.tiles()).toEqual([]);
  });

  it('drops a photo whose tile left the draft while it was being prepared', async () => {
    const { fake, draft, queue } = setup({ autoPrepare: false });
    queue.add([photo('a.jpg')]);
    draft.clear();
    fake.preps[0]?.succeed();
    await flush();
    expect(fake.uploads).toHaveLength(0);
    expect(fake.listenerCount()).toBe(0);
  });

  it('adds nothing without a draft and lets the thumbnail go', () => {
    const { fake, queue } = setup({ draft: false });
    expect(queue.add([photo('a.jpg')])).toEqual([]);
    expect(fake.live.size).toBe(0);
    expect(fake.preps).toHaveLength(0);
  });

  it('sends again the uploads the server may have cleaned up', async () => {
    const { fake, draft, queue } = setup();
    queue.add([photo('a.jpg')]);
    await flush();
    await finishAll(fake);
    const before = draft.tiles()[0]?.media;
    expect(queue.renewExpired()).toBe(false);
    fake.advance(WALL_UPLOAD_REUSE_MS);
    expect(queue.renewExpired()).toBe(true);
    expect(draft.tiles()[0]).toMatchObject({ status: 'uploading', media: null });
    await finishAll(fake);
    expect(draft.tiles()[0]?.status).toBe('done');
    expect(draft.tiles()[0]?.media?.key).not.toBe(before?.key);
    expect(fake.uploads).toHaveLength(4);
  });
});
