import { base64UrlToBytes, bytesToBase64Url, bytesToUtf8, utf8ToBytes } from '../crypto/encoding';
import { decodeMomentCursor, encodeMomentCursor, type MomentCursor } from '../moments/cursor';

/**
 * Cursors of the wall's lists. Keyset lists (最新, 搜索, 我的帖子, 消息, the moderation queue and the action log) walk
 * (time, id) and reuse the moments cursor (the queue's reports tab adds whether the item is urgent); 热门 is ordered by
 * a score that changes as people like and comment, so it pages by offset and stops after WALL_HOT_PAGES pages. No
 * kind carries anything about a member.
 * 表白墙各列表的游标。键集列表（最新、搜索、我的帖子、消息、管理队列和操作记录）按 (时间, id) 遍历，沿用好友动态的游标
 * （管理队列的「投诉」标签另外记录内容是否紧急）；「热门」按随心动和评论变化的分数排序，因此按偏移量分页，并在 WALL_HOT_PAGES 页之后停止。
 * 所有游标都不包含任何成员信息。
 */
export type WallCursor = MomentCursor;

export const encodeWallCursor = encodeMomentCursor;
export const decodeWallCursor = decodeMomentCursor;

/**
 * A position in the reports tab of the moderation queue, which lists items with an urgent open report first and then
 * the rest, each part by its latest report: the urgency of the last item shown as well as its (time, id).
 * 管理队列「投诉」标签中的位置。该标签先列出有紧急未处理投诉的内容，再列出其余内容，每部分按最新投诉排序：因此游标除了上一项的
 * (时间, id) 之外，还记录它是否紧急。
 */
export interface WallReportsCursor extends WallCursor {
  urgent: boolean;
}

const REPORTS_TAG = 'reports';
const REPORTS_ENCODED = /^[A-Za-z0-9_-]{1,700}$/;

/** The (time, id) part is a whole wall cursor inside, so it is checked exactly as every other one. */
/** 其中的 (时间, id) 部分是一个完整的表白墙游标，因此与其他游标的检查方式完全相同。 */
export function encodeWallReportsCursor(cursor: WallReportsCursor): string {
  return bytesToBase64Url(utf8ToBytes(JSON.stringify([REPORTS_TAG, cursor.urgent ? 1 : 0, encodeWallCursor({ at: cursor.at, id: cursor.id })])));
}

/** The position a reports-tab cursor names, or null for a missing, malformed or tampered one. */
/** 「投诉」标签游标指向的位置；缺失、格式错误或被篡改时为 null。 */
export function decodeWallReportsCursor(raw: string | null | undefined): WallReportsCursor | null {
  if (typeof raw !== 'string' || !REPORTS_ENCODED.test(raw)) return null;
  const bytes = base64UrlToBytes(raw);
  if (!bytes) return null;
  let value: unknown;
  try {
    value = JSON.parse(bytesToUtf8(bytes));
  } catch {
    return null;
  }
  if (!Array.isArray(value) || value.length !== 3 || value[0] !== REPORTS_TAG || (value[1] !== 0 && value[1] !== 1)) return null;
  const inner = typeof value[2] === 'string' ? decodeWallCursor(value[2]) : null;
  return inner ? { at: inner.at, id: inner.id, urgent: value[1] === 1 } : null;
}

/** Pages of 热门 are numbered from 0; the cursor names the next page. */
/** 「热门」的页码从 0 开始；游标指向下一页。 */
const HOT_TAG = 'hot';
const ENCODED = /^[A-Za-z0-9_-]{1,64}$/;
/** Far more pages than WALL_HOT_PAGES, so a tampered number is refused rather than read as a huge offset. */
/** 远多于 WALL_HOT_PAGES 的页数，篡改的数字因此被拒绝，而不是被当成巨大的偏移量。 */
const HOT_PAGE_MAX = 1000;

export function encodeWallHotCursor(page: number): string {
  return bytesToBase64Url(utf8ToBytes(JSON.stringify([HOT_TAG, page])));
}

/** The page a 热门 cursor names, or null for a missing, malformed or tampered one. */
/** 「热门」游标指向的页码；缺失、格式错误或被篡改时为 null。 */
export function decodeWallHotCursor(raw: string | null | undefined): number | null {
  if (typeof raw !== 'string' || !ENCODED.test(raw)) return null;
  const bytes = base64UrlToBytes(raw);
  if (!bytes) return null;
  let value: unknown;
  try {
    value = JSON.parse(bytesToUtf8(bytes));
  } catch {
    return null;
  }
  if (!Array.isArray(value) || value.length !== 2 || value[0] !== HOT_TAG) return null;
  const page = value[1];
  if (typeof page !== 'number' || !Number.isInteger(page) || page < 1 || page > HOT_PAGE_MAX) return null;
  return page;
}
