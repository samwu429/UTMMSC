import {
  isUrgentWallReport,
  WALL_AUTO_HIDE_REPORTS,
  WALL_CATEGORY_LABELS,
  WALL_CATEGORY_SPECS,
  WALL_DAILY_POSTS,
  WALL_REPORTER_MIN_DAYS,
  WALL_URGENT_HIDES_PER_DAY,
  wallExpiresAt,
  wallFieldsFor,
  wallIdentityAllowed,
  wallPostHolds,
  wallResolvedLabel,
  type WallActionKind,
  type WallCategory,
  type WallDetails,
  type WallHoldReason,
  type WallKind,
  type WallReportReason,
} from '@utmmsc/shared';
import { WallInputError } from './input';

const DAY_MS = 86_400_000;

/**
 * The moderator actions that clear an item of reports: once a person restored a post or a comment or dismissed the
 * reports on either, reports that are not urgent never hide it again. Approving a pending post is not one of them: it
 * happens before any member has seen the post, so it says nothing about reports filed later, and every 租房 post (always
 * reviewed) can still be taken down by enough 诈骗 reports. Not to be confused with WALL_CLEARING_ACTION_KINDS, the
 * actions a moderator the author outranks may still take, which include approve_post.
 * 让内容被视为「投诉已处理过」的管理操作：一旦有人恢复了帖子或评论，或驳回了其中任一的投诉，非紧急投诉就再也不会隐藏它。通过待审核帖子不在其中：
 * 它发生在任何成员看到帖子之前，与之后的投诉无关，因此每条租房帖（总是先审核）仍然可以被足够多的「诈骗」投诉撤下。
 * 不要与 WALL_CLEARING_ACTION_KINDS 混淆：那是职位不高于作者的管理员仍然可以执行的操作，其中包括 approve_post。
 */
export const WALL_REPORT_CLEARING_ACTIONS: readonly WallActionKind[] = ['restore_post', 'restore_comment', 'dismiss_reports'];

/** The latest join time a reporter may have at `now` to count toward an automatic hide: WALL_REPORTER_MIN_DAYS before. */
/** 在 `now` 时投诉人计入自动隐藏所需的最晚加入时间：WALL_REPORTER_MIN_DAYS 天之前。 */
export function wallReporterJoinedBy(now: Date): string {
  return new Date(now.getTime() - WALL_REPORTER_MIN_DAYS * DAY_MS).toISOString();
}

/** Whether a member who joined at `joinedAt` counts toward automatic hides at `now`; a date that cannot be read does not. */
/** 在 `joinedAt` 加入的成员在 `now` 时是否计入自动隐藏；无法读取的日期不计入。 */
export function wallReporterEligible(joinedAt: string, now: Date): boolean {
  const joined = Date.parse(joinedAt);
  return !Number.isNaN(joined) && joined <= now.getTime() - WALL_REPORTER_MIN_DAYS * DAY_MS;
}

/**
 * What decides whether the report just filed hides its item, all read at the moment it is filed.
 * 决定刚提交的投诉是否隐藏其内容的信息，全部在提交时读取。
 */
export interface WallAutoHideFacts {
  reason: WallReportReason;
  /** The reporter joined at least WALL_REPORTER_MIN_DAYS ago (wallReporterEligible). */
  /** 投诉人加入已满 WALL_REPORTER_MIN_DAYS 天（wallReporterEligible）。 */
  reporterEligible: boolean;
  /** This reporter's reports that hid their item on their own (triggered_hide) in the last 24 hours. */
  /** 这位投诉人在过去 24 小时内单独隐藏了内容的投诉数（triggered_hide）。 */
  urgentHidesLastDay: number;
  /** An earlier report by this reporter on the same item was dismissed. */
  /** 这位投诉人此前对同一内容的投诉被驳回过。 */
  dismissedBefore: boolean;
  /** Distinct eligible members with an open report on the item, this report included. */
  /** 对该内容有未处理投诉、且计入自动隐藏的不同成员数，包括这一条投诉。 */
  eligibleOpenReports: number;
  /** A moderator took one of WALL_REPORT_CLEARING_ACTIONS on the item before. */
  /** 管理员此前对该内容执行过 WALL_REPORT_CLEARING_ACTIONS 中的某个操作。 */
  cleared: boolean;
}

/**
 * Whether the report just filed hides its item until a moderator looks at it, and why. Only reporters who joined at
 * least WALL_REPORTER_MIN_DAYS ago count, so fresh accounts cannot take anything down. urgent: an urgent reason
 * (isUrgentWallReport) hides on this one report, unless this reporter's reports already hid WALL_URGENT_HIDES_PER_DAY
 * items on their own in the last 24 hours, or an earlier report of theirs on the same item was dismissed. reports:
 * WALL_AUTO_HIDE_REPORTS distinct eligible members have open reports on it, and no moderator cleared it before
 * (WALL_REPORT_CLEARING_ACTIONS). Null: it stays up. The D1 batch applies the same rule in its guarded statements, so
 * the hide fires once; the SQL tests check it against this function.
 * 刚提交的投诉是否让内容隐藏（直到管理员处理），以及原因。只有加入满 WALL_REPORTER_MIN_DAYS 天的投诉人才计入，因此新账号无法撤下任何内容。
 * urgent：紧急原因（isUrgentWallReport）凭这一条投诉就隐藏，除非这位投诉人的投诉在过去 24 小时内已经单独隐藏了
 * WALL_URGENT_HIDES_PER_DAY 条内容，或其此前对同一内容的投诉被驳回过。reports：WALL_AUTO_HIDE_REPORTS 位不同的、计入的成员对它有未处理投诉，
 * 且管理员此前没有处理过它（WALL_REPORT_CLEARING_ACTIONS）。null：保持显示。D1 批次在带条件的语句中执行同一规则，因此只会隐藏一次；
 * SQL 测试会与本函数逐一核对。
 */
export function shouldAutoHide(facts: WallAutoHideFacts): 'urgent' | 'reports' | null {
  if (facts.reporterEligible && isUrgentWallReport(facts.reason) && facts.urgentHidesLastDay < WALL_URGENT_HIDES_PER_DAY && !facts.dismissedBefore) {
    return 'urgent';
  }
  if (facts.eligibleOpenReports >= WALL_AUTO_HIDE_REPORTS && !facts.cleared) return 'reports';
  return null;
}

/** A post as a move reads it. */
/** 移动分类时读取的帖子。 */
export interface WallMoveSource {
  anonymous: boolean;
  mediaCount: number;
  details: WallDetails;
  /** Null while it has never been on the wall (pending, or rejected). */
  /** 从未上墙（待审核或未通过）时为 null。 */
  feedAt: string | null;
  expiresAt: string | null;
}

/** What a move writes besides the category and kind. */
/** 移动分类时除分类和小类之外写入的内容。 */
export interface WallMovePlan {
  /** The stored details, keeping only the fields the new category and kind take. */
  /** 保存的结构化字段，只保留新分类和小类接受的字段。 */
  details: WallDetails;
  expiresAt: string | null;
  /** The new kind has no resolved wording, so a resolved mark goes. */
  /** 新小类没有「已解决」的说法，因此去掉已解决标记。 */
  clearResolved: boolean;
}

/**
 * A moderator moves a post to another category and kind. Refused (WallInputError) when an anonymous post would land
 * in a signed_only category (wall_move_identity), or it has more images than the new category takes
 * (wall_move_media). The title, the 致 line and the stored colour stay as they are; the details keep only the fields
 * the new category and kind take, with no required check, since the poster never filled in the new form. A post that
 * has been on the wall gets the new category's expiry from its feed time; one that never was keeps its own (approving
 * it sets one). The resolved mark goes when the new kind has no resolved wording.
 * 管理员把帖子移到另一个分类和小类。以下情况拒绝（WallInputError）：匿名帖会被移到只能实名的分类（wall_move_identity），或图片数超过
 * 新分类的上限（wall_move_media）。标题、「致」一行和保存的颜色保持不变；结构化字段只保留新分类和小类接受的字段，不检查必填项，
 * 因为发帖人从未填写过新的表单。上过墙的帖子按其排序时间重新计算新分类的过期时间；从未上墙的保持原样（通过审核时会设定）。
 * 新小类没有「已解决」说法时去掉已解决标记。
 */
export function planWallMove(post: WallMoveSource, to: { category: WallCategory; kind: WallKind }): WallMovePlan {
  const spec = WALL_CATEGORY_SPECS[to.category];
  const chip = WALL_CATEGORY_LABELS[to.category].chip.zh;
  if (!wallIdentityAllowed(to.category, post.anonymous)) throw new WallInputError('wall_move_identity', `${chip}帖需要实名，匿名帖不能移过去`);
  if (post.mediaCount > spec.maxImages) {
    throw new WallInputError('wall_move_media', spec.maxImages === 0 ? `${chip}帖不能带图片，这条帖子不能移过去` : `${chip}帖最多 ${spec.maxImages} 张图片，这条帖子不能移过去`);
  }
  const details: Record<string, unknown> = {};
  for (const { field } of wallFieldsFor(to.category, to.kind)) {
    const value = post.details[field];
    if (value !== undefined && value !== null) details[field] = value;
  }
  return {
    details: details as WallDetails,
    expiresAt: post.feedAt === null ? post.expiresAt : wallExpiresAt(to.category, details as WallDetails, new Date(post.feedAt)),
    clearResolved: wallResolvedLabel(to.category, to.kind) === null,
  };
}

/** What recounting the holds of a pending post that moves needs. */
/** 重新计算被移动的待审核帖子的审核原因所需的信息。 */
export interface WallMoveHoldFacts {
  from: { category: WallCategory; kind: WallKind };
  to: { category: WallCategory; kind: WallKind };
  anonymous: boolean;
  /** wallPostText of the post as the move leaves it: its title, body and 致 line with the details the new kind keeps. */
  /** 移动之后帖子的 wallPostText：标题、正文和「致」一行，加上新小类保留的结构化字段。 */
  text: string;
  imageCount: number;
  /** The holds the post has before the move. */
  /** 移动之前帖子的审核原因。 */
  holds: readonly WallHoldReason[];
  /**
   * The author's facts as at the post's creation, read for a signed post only: an anonymous post's holds never depend
   * on who wrote it (its images are always reviewed, and it can never land in 活动, where officers skip review).
   * 发帖时作者的情况，只对实名帖读取：匿名帖的审核原因从不取决于作者是谁（其图片一律先审核，也不可能被移到干部免审核的「活动」）。
   */
  author: { imagesReviewed: boolean; canModerate: boolean } | null;
}

/**
 * The holds of a pending post after a move, by wallPostHolds for the new category and kind, as if it had been posted
 * there: contact against the new category's signedContacts, image against its imagesReviewed, category against its
 * reviewed kinds. 'review' stays exactly when the post had it (发布前审核 was on when it was posted). Where the post's
 * own holds already show an author fact (an image hold the old category did not force says the author's images were
 * reviewed; a category hold where officers skip review says the author was no officer), that beats the facts read
 * now. Can be empty: the post still waits for an approval, with no reason left to show.
 * 移动之后待审核帖子的审核原因：按新分类和小类调用 wallPostHolds，就像帖子原本就发在那里——联系方式按新分类的 signedContacts，
 * 图片按其 imagesReviewed，分类按其需审核的小类判断。'review' 当且仅当帖子原来就有时保留（发帖时发布前审核是开着的）。帖子原有的审核原因
 * 已经说明了作者的某项情况时（旧分类不强制的图片审核说明作者的图片需要审核；干部免审核的分类中的分类审核说明作者不是干部），以它为准，
 * 而不是现在读取的信息。结果可以为空：帖子仍然等待通过，只是没有剩下可以显示的原因。
 */
export function wallMovedHolds(facts: WallMoveHoldFacts): WallHoldReason[] {
  const fromSpec = WALL_CATEGORY_SPECS[facts.from.category];
  let imagesReviewed = facts.author?.imagesReviewed ?? true;
  if (!facts.anonymous && facts.imageCount > 0 && !fromSpec.imagesReviewed) imagesReviewed = facts.holds.includes('image');
  let canModerate = facts.author?.canModerate ?? false;
  const fromReviewed = fromSpec.reviewedKinds === 'all' || fromSpec.reviewedKinds.includes(facts.from.kind);
  if (fromReviewed && fromSpec.moderatorsSkipReview) canModerate = !facts.holds.includes('category');
  return wallPostHolds({
    category: facts.to.category,
    kind: facts.to.kind,
    anonymous: facts.anonymous,
    text: facts.text,
    imageCount: facts.imageCount,
    imagesReviewed,
    reviewMode: facts.holds.includes('review') ? 'all' : 'off',
    canModerate,
  });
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
