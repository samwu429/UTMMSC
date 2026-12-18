import {
  WALL_AUTO_HIDE_REPORTS,
  WALL_DAILY_POSTS,
  type WallHoldReason,
  type WallPostStatus,
  type WallReviewMode,
} from '@utmmsc/shared';

/**
 * Where a new confession goes: held for a moderator when it has contact details (contact wins over review), held
 * while 发布前审核 is on, else straight onto the wall.
 * 新表白的去向：含有联系方式时等待管理员审核（contact 优先于 review）；开启「发布前审核」时也等待审核；否则直接上墙。
 */
export function wallPostPlacement(input: { hasContact: boolean; reviewMode: WallReviewMode }): { status: WallPostStatus; holdReason: WallHoldReason | null } {
  if (input.hasContact) return { status: 'pending', holdReason: 'contact' };
  if (input.reviewMode === 'all') return { status: 'pending', holdReason: 'review' };
  return { status: 'published', holdReason: null };
}

/**
 * Whether this many open reports, each from a different member, hide an item until a moderator looks at it. The D1
 * batch applies the same threshold inside its guarded statements, so the hide fires once.
 * 这么多来自不同成员的未处理投诉是否会让内容隐藏，直到管理员处理。D1 批次在带条件的语句中使用同一阈值，因此只会隐藏一次。
 */
export function shouldAutoHide(openReports: number): boolean {
  return openReports >= WALL_AUTO_HIDE_REPORTS;
}

/** Posts still allowed in the rolling 24 hours, given how many the member wrote (deleted ones count). */
/** 根据成员在 24 小时内已写的帖子数（包括已删除的），还能发布的帖子数。 */
export function wallPostsLeft(writtenLastDay: number): number {
  return Math.max(0, WALL_DAILY_POSTS - writtenLastDay);
}

/** One mute row on the member, as the viewer state reads it. until null lasts until lifted. */
/** 成员身上的一条禁言记录，供查看者状态读取。until 为 null 表示直到解除。 */
export interface WallMuteRow {
  until: string | null;
  reason: string;
  createdAt: string;
}

/**
 * The member's effective mute at `now`: of the rows not lifted and not yet over, the one that ends last (a mute until
 * lifted beats any date), newest first on a tie. Null when the member is free.
 * 成员在 `now` 时实际生效的禁言：在未解除且尚未结束的记录中，取结束得最晚的那一条（直到解除的禁言比任何日期都晚），
 * 相同时取最新的。成员未被禁言时为 null。
 */
export function effectiveWallMute(rows: readonly WallMuteRow[], now: string): { until: string | 'forever'; reason: string } | null {
  let best: WallMuteRow | null = null;
  for (const row of rows) {
    if (row.until !== null && row.until <= now) continue;
    if (!best) {
      best = row;
      continue;
    }
    const later = best.until === null ? false : row.until === null || row.until > best.until;
    const tie = best.until === row.until && row.createdAt > best.createdAt;
    if (later || tie) best = row;
  }
  return best ? { until: best.until ?? 'forever', reason: best.reason } : null;
}
