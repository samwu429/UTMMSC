import { tr } from '../../../shared/i18n/locale';
import { wallErrorMessage } from '../errors';
import { useWallStore } from '../state/wallStore';
import { WallPhotoError, prepareWallPhoto, wallPhotoProblemText } from './wallPhotoPrep';
import { createWallUploadQueue, isWallAbortError, type WallUploadEnv, type WallUploadQueue, type WallUploadSink } from './wallUploadQueue';

/**
 * The one upload queue of the composer, made on first use and kept for the life of the page, so photos go on
 * uploading after the composer closes (the draft keeps them). Its tiles are the draft's media in the wall store; every
 * change of the draft lets the queue drop the tiles that left it.
 * 发帖页唯一的上传队列，第一次使用时创建，在页面存在期间一直保留，因此发帖页关闭后照片仍会继续上传（草稿保留着它们）。它的图块就是
 * 表白墙 store 中草稿的照片；草稿每次改变时，队列都会丢弃已离开草稿的图块。
 */

let seq = 0;

const storeSink: WallUploadSink = {
  add: (tile) => useWallStore.getState().addDraftMedia(tile),
  update: (id, patch) => useWallStore.getState().updateDraftMedia(id, patch),
  remove: (id) => useWallStore.getState().removeDraftMedia(id),
  has: (id) => useWallStore.getState().draft?.media.some((item) => item.id === id) ?? false,
};

const browserEnv: WallUploadEnv = {
  upload: (file, options) => useWallStore.getState().uploadImage(file, options),
  prepare: prepareWallPhoto,
  createObjectURL: (blob) => URL.createObjectURL(blob),
  revokeObjectURL: (url) => URL.revokeObjectURL(url),
  isOnline: () => typeof navigator === 'undefined' || navigator.onLine !== false,
  watchOnline(listener) {
    const onOnline = () => listener(true);
    const onOffline = () => listener(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  },
  schedule(task, ms) {
    const timer = setTimeout(task, ms);
    return () => clearTimeout(timer);
  },
  failureText: (error) => {
    if (error instanceof WallPhotoError) return wallPhotoProblemText(error, tr);
    if (isWallAbortError(error)) return tr('上传已取消', 'Upload cancelled');
    return wallErrorMessage(error);
  },
  newId: () => {
    seq += 1;
    return `wall-photo-${Date.now().toString(36)}-${seq}`;
  },
  now: () => Date.now(),
};

let queue: WallUploadQueue | null = null;

export function wallUploads(): WallUploadQueue {
  if (queue) return queue;
  const made = createWallUploadQueue(browserEnv, storeSink);
  useWallStore.subscribe((state, prev) => {
    if (state.draft !== prev.draft) made.sync();
  });
  queue = made;
  return made;
}
