import { ApiClientError, errorMessage } from '../../shared/api/errors';
import { wallEnglishFor } from '../../shared/api/errors/wall';
import { useLocaleStore } from '../../shared/i18n/locale';

const HAN = /[\u3400-\u9fff]/;

/**
 * errorMessage() for wall calls: the server's text in the viewer's language. When the English map has no entry for
 * a reworded wall message, the English of its code is used, so an English reader never gets Chinese for a wall
 * refusal.
 * 用于表白墙接口的 errorMessage()：以查看者的语言显示服务器的文字。如果改过措辞的表白墙提示在英文对照中找不到，就使用其错误代码的英文，
 * 英文用户因此不会看到表白墙拒绝提示的中文。
 */
export function wallErrorMessage(error: unknown): string {
  const message = errorMessage(error);
  if (!(error instanceof ApiClientError) || useLocaleStore.getState().locale !== 'en' || !HAN.test(message)) return message;
  return wallEnglishFor(error.code) ?? message;
}

/** The refusal is the server's final word about this request, so retrying it cannot help. */
/** 这是服务器对该请求的最终拒绝，重试也无济于事。 */
export function isFinalWallError(error: unknown): boolean {
  return error instanceof ApiClientError && error.status >= 400 && error.status < 500 && error.status !== 408 && error.status !== 429;
}

export function isApiError(error: unknown, code: string): boolean {
  return error instanceof ApiClientError && error.code === code;
}
