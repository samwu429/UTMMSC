import type { ApiError, WallUploadResponse } from '@utmmsc/shared';
import { API_BASE_URL } from '../../shared/api/config';
import { ApiClientError } from '../../shared/api/errors';
import { useSessionStore } from '../../shared/session/store';

export interface WallUploadOptions {
  signal?: AbortSignal;
  /** 0 to 1 as the bytes go out. */
  /** 字节发出时的进度，0 到 1。 */
  onProgress?: (fraction: number) => void;
}

function abortError(): DOMException {
  return new DOMException('Upload aborted', 'AbortError');
}

/** Reads the error envelope the same way the fetch client does. */
/** 与 fetch 客户端相同的方式解析错误结构。 */
function toApiError(xhr: XMLHttpRequest): ApiClientError {
  let code = 'http_error';
  let message = `请求失败（${xhr.status}）`;
  if ((xhr.getResponseHeader('content-type') ?? '').includes('application/json')) {
    try {
      const data = JSON.parse(xhr.responseText) as Partial<ApiError>;
      code = data.error?.code ?? code;
      message = data.error?.message ?? message;
    } catch {
      // Keep the generic message when the body is not valid JSON.
      // 响应体不是有效 JSON 时保留通用提示。
    }
  }
  return new ApiClientError(xhr.status, code, message);
}

/**
 * Uploads one JPEG (a photo or its preview, both re-encoded on this device so no camera metadata is left) to
 * POST /wall/media with XMLHttpRequest, because fetch cannot report upload progress. The body is the raw JPEG
 * under content-type image/jpeg, the only type the route takes. Resolves with the stored key and size, which go
 * into CreateWallPostBody.media (key, or previewKey for a preview). The key carries no member id; the server records
 * the upload, and its cleanup deletes it after 24 hours when no post uses it. Network failures reject with a
 * TypeError, so errorMessage() shows the offline text; an abort rejects with an AbortError DOMException. Refusals
 * come as ApiClientError: 415 wall_upload_type, 413 wall_upload_too_large, 400 wall_media_invalid, 403 wall_muted,
 * 429 when uploading too fast.
 * 用 XMLHttpRequest 把一张 JPEG（照片或其预览图，都已在本设备重新编码，因此不带任何相机元数据）上传到 POST /wall/media，
 * 因为 fetch 无法报告上传进度。请求体是原始 JPEG，content-type 为 image/jpeg，这是该接口唯一接受的类型。返回保存后的 key 和尺寸，
 * 放进 CreateWallPostBody.media（key，预览图放在 previewKey）。key 不含成员 id；服务器会记录这次上传，24 小时后没有帖子使用时由清理任务删除。
 * 网络失败以 TypeError 拒绝，errorMessage() 会显示离线提示；中止时以 AbortError 的 DOMException 拒绝。被拒绝时为 ApiClientError：
 * 415 wall_upload_type、413 wall_upload_too_large、400 wall_media_invalid、403 wall_muted，上传过快时为 429。
 */
export function uploadWallMedia(file: Blob, options: WallUploadOptions = {}): Promise<WallUploadResponse> {
  const { signal, onProgress } = options;
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError());
      return;
    }
    const xhr = new XMLHttpRequest();
    const onAbort = () => xhr.abort();
    const cleanup = () => signal?.removeEventListener('abort', onAbort);

    xhr.open('POST', `${API_BASE_URL}/wall/media`);
    const token = useSessionStore.getState().token;
    if (token) xhr.setRequestHeader('authorization', `Bearer ${token}`);
    xhr.setRequestHeader('content-type', 'image/jpeg');

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) onProgress?.(Math.min(1, event.loaded / event.total));
    };
    xhr.onload = () => {
      cleanup();
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const stored = JSON.parse(xhr.responseText) as WallUploadResponse;
          onProgress?.(1);
          resolve(stored);
        } catch {
          reject(new ApiClientError(xhr.status, 'http_error', `请求失败（${xhr.status}）`));
        }
        return;
      }
      if (xhr.status === 401) useSessionStore.getState().clear();
      reject(toApiError(xhr));
    };
    xhr.onerror = () => {
      cleanup();
      reject(new TypeError('Network request failed'));
    };
    xhr.onabort = () => {
      cleanup();
      reject(abortError());
    };
    signal?.addEventListener('abort', onAbort);
    xhr.send(file);
  });
}
