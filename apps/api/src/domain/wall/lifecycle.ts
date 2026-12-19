import {
  WALL_ACTIVE_LISTINGS,
  WALL_BUMP_DAYS,
  WALL_CATEGORY_SPECS,
  WALL_DUPLICATE_DAYS,
  type WallCategory,
  type WallDetailField,
  type WallDetails,
  type WallHoldReason,
  type WallPostStatus,
} from '@utmmsc/shared';

/**
 * The rules of a post's life on the wall that the routes and the D1 layer share: where a new post goes, 擦亮
 * timing, the listing cap, the duplicate check and whether a member's images are reviewed. Pure, so the tests pin
 * them without a database.
 * 接口和 D1 层共用的帖子在墙上的生命周期规则：新帖子的去向、擦亮时间、信息类帖子数量上限、重复检查，以及成员的图片是否需要审核。
 * 都是纯函数，因此测试无需数据库即可确定它们的行为。
 */

const DAY_MS = 86_400_000;

/** A member who joined less than this many days ago has every image post reviewed. */
/** 加入不满这么多天的成员，带图片的帖子都要先审核。 */
export const WALL_NEW_MEMBER_IMAGE_DAYS = 14;

/**
 * Where a new post goes: held for a moderator when wallPostHolds found any reason, else straight onto the wall. The
 * legacy single hold_reason (read by builds from before v2) is contact when contact details are among the holds,
 * else review for any other hold.
 * 新帖子的去向：wallPostHolds 找到任何原因时等待管理员审核，否则直接上墙。旧版的单一 hold_reason（v2 之前的版本读取）
 * 在审核原因包含联系方式时为 contact，其余任何审核原因为 review。
 */
export function wallPostPlacement(holds: readonly WallHoldReason[]): { status: WallPostStatus; holdReason: 'contact' | 'review' | null } {
  if (holds.length === 0) return { status: 'published', holdReason: null };
  return { status: 'pending', holdReason: holds.includes('contact') ? 'contact' : 'review' };
}

/**
 * Whether a member's posts with images wait for review: until one of their image posts has been published, and for
 * everyone who joined in the last WALL_NEW_MEMBER_IMAGE_DAYS days. A join date that cannot be read counts as new.
 * 成员带图片的帖子是否需要审核：在其带图帖子第一次发布之前需要；加入不满 WALL_NEW_MEMBER_IMAGE_DAYS 天的成员也需要。
 * 无法读取的加入日期按新成员处理。
 */
export function wallImagesReviewed(input: { hasPublishedImagePost: boolean; memberCreatedAt: string; now: Date }): boolean {
  if (!input.hasPublishedImagePost) return true;
  const joined = Date.parse(input.memberCreatedAt);
  if (Number.isNaN(joined)) return true;
  return joined > input.now.getTime() - WALL_NEW_MEMBER_IMAGE_DAYS * DAY_MS;
}

/** When a post whose feed time is `feedAt` may next be 擦亮: WALL_BUMP_DAYS later. */
/** 排序时间为 `feedAt` 的帖子下一次可以擦亮的时间：WALL_BUMP_DAYS 天之后。 */
export function wallBumpAvailableAt(feedAt: string): string {
  return new Date(Date.parse(feedAt) + WALL_BUMP_DAYS * DAY_MS).toISOString();
}

/** The latest feed time a post may have to be 擦亮 at `now`: WALL_BUMP_DAYS before it. */
/** 在 `now` 可以擦亮的帖子最晚的排序时间：`now` 之前 WALL_BUMP_DAYS 天。 */
export function wallBumpDueBy(now: Date): string {
  return new Date(now.getTime() - WALL_BUMP_DAYS * DAY_MS).toISOString();
}

/** WALL_BUMP_DAYS have passed since `feedAt` at `now`. */
/** 到 `now` 时距 `feedAt` 已满 WALL_BUMP_DAYS 天。 */
export function wallBumpDue(feedAt: string, now: Date): boolean {
  return Date.parse(feedAt) + WALL_BUMP_DAYS * DAY_MS <= now.getTime();
}

/** The expiry a 擦亮 at `now` sets: the category's expiry days from now, or null when the category never expires. */
/** 在 `now` 擦亮后设定的过期时间：从现在起按分类的过期天数计算；分类永不过期时为 null。 */
export function wallBumpExpiresAt(category: WallCategory, now: Date): string | null {
  const days = WALL_CATEGORY_SPECS[category].expiryDays;
  return days === null ? null : new Date(now.getTime() + days * DAY_MS).toISOString();
}

/** The most open posts a member may have at once in the category, or null when it has no cap. */
/** 成员在该分类中同时可以有的进行中帖子数上限；没有上限时为 null。 */
export function wallListingCap(category: WallCategory): number | null {
  return WALL_ACTIVE_LISTINGS[category] ?? null;
}

/** The oldest creation time a post may have to count against a new post as a duplicate. */
/** 帖子的创建时间不早于这个时间，才会被视为新帖子的重复内容。 */
export function wallDuplicateSince(now: Date): string {
  return new Date(now.getTime() - WALL_DUPLICATE_DAYS * DAY_MS).toISOString();
}

/** The structured fields the duplicate check compares besides the 致 line, the title and the body. */
/** 除「致」一行、标题和正文之外，重复检查还会比较的结构化字段。 */
export const WALL_DUPLICATE_FIELDS: readonly WallDetailField[] = ['date', 'time', 'price', 'rent', 'start', 'end', 'spots', 'course', 'area', 'room', 'place', 'handedTo'];

/**
 * What two posts are compared on for the duplicate check: the 致 line, the title, the body and every field in
 * WALL_DUPLICATE_FIELDS, each NFKC, lower-cased and without any whitespace, so reposting the same words with new line
 * breaks or spacing is still the same post, while a new date, price or rent makes it a new one.
 * 重复检查中比较两条帖子所用的内容：「致」一行、标题、正文以及 WALL_DUPLICATE_FIELDS 中的每个字段，各自经 NFKC 规范化、转为小写并
 * 去掉所有空白，因此只改了换行或空格的重发仍算同一条帖子，而改了日期、价格或租金就是新的帖子。
 */
export function wallDuplicateKey(post: { to?: string | null; title?: string | null; body: string; details?: WallDetails }): string {
  const details = post.details ?? {};
  const parts = [post.to, post.title, post.body, ...WALL_DUPLICATE_FIELDS.map((field) => details[field])];
  return parts.map((part) => (part === undefined || part === null ? '' : String(part).normalize('NFKC').toLowerCase().replace(/\s+/gu, ''))).join('\u0000');
}
