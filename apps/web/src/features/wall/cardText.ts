import {
  wallExpiredLabel,
  wallResolvedLabel,
  wallTagLabel as wallCategoryTag,
  type WallDetailPart,
  type WallHoldReason,
  type WallLabel,
  type WallPost,
} from '@utmmsc/shared';
import type { Locale } from '../../shared/i18n/locale';

/**
 * The words on a wall card that are worked out from the post rather than written by its author: the category tag,
 * the details line with its dates, the 已出 / 已过期 stamp, the 擦亮 countdown and the review reasons. Pure, so
 * every one of them is tested in Node (cardText.test.ts).
 * 表白墙卡片上由帖子推算、而不是作者写下的文字：分类标记、带日期的信息行、「已出 / 已过期」印章、擦亮倒计时和审核原因。都是纯函数，
 * 因此全部在 Node 中测试（cardText.test.ts）。
 */

/** The text of a label in the reader's language. */
/** 标签在读者语言中的文字。 */
export function labelText(label: WallLabel, locale: Locale): string {
  return locale === 'en' ? label.en : label.zh;
}

/**
 * The tag at the top of a card: the shared wallTagLabel, so a member's card and a moderator's queue row carry the
 * same tag (二手 · 出; 树洞 alone where the kind says the same, compared in each language, so never Lost · Lost).
 * 卡片顶部的标记：直接使用共享的 wallTagLabel，成员看到的卡片和管理员的审核列表因此标记一致（「二手 · 出」；小类与分类说法相同时只显示
 * 分类，两种语言分别比较，因此不会出现「Lost · Lost」）。
 */
export function wallTagLabel(post: Pick<WallPost, 'category' | 'kind'>): WallLabel {
  return wallCategoryTag(post.category, post.kind);
}

const EN_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function splitDay(day: string): { year: number; month: number; date: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!match) return null;
  return { year: Number(match[1]), month: Number(match[2]), date: Number(match[3]) };
}

/**
 * A calendar day (YYYY-MM-DD) as a card shows it: 12月21日 / Dec 21, with the year only when it is not this year
 * (2027年1月5日 / Jan 5, 2027). `today` is today in Toronto (wallToday), the same day the rules count from.
 * 卡片上显示的日历日（YYYY-MM-DD）：「12月21日」/「Dec 21」；不是今年时才带年份（「2027年1月5日」/「Jan 5, 2027」）。
 * `today` 是多伦多当地的今天（wallToday），与规则计算所用的日期相同。
 */
export function formatWallDay(day: string, today: string, locale: Locale): string {
  const parts = splitDay(day);
  if (!parts) return day;
  const withYear = parts.year !== splitDay(today)?.year;
  if (locale === 'en') {
    const text = `${EN_MONTHS[parts.month - 1] ?? ''} ${parts.date}`;
    return withYear ? `${text}, ${parts.year}` : text;
  }
  const text = `${parts.month}月${parts.date}日`;
  return withYear ? `${parts.year}年${text}` : text;
}

/**
 * A range of days with an en dash: 5月1日–8月31日 / May 1–Aug 31. A year that is not this year is written once when
 * both ends share it, where each language puts it (2027年1月1日–4月30日 / Jan 1–Apr 30, 2027), so the range stays on
 * one line; ends in different years each carry their own.
 * 用短横线连接的日期范围：「5月1日–8月31日」/「May 1–Aug 31」。两端在同一个非今年的年份时，年份只按各语言的习惯写一次
 * （「2027年1月1日–4月30日」/「Jan 1–Apr 30, 2027」），范围因此保持一行；两端年份不同时各自带上年份。
 */
export function formatWallRange(from: string, to: string, today: string, locale: Locale): string {
  const start = splitDay(from);
  const end = splitDay(to);
  if (!start || !end || start.year !== end.year || start.year === splitDay(today)?.year) {
    return `${formatWallDay(from, today, locale)}–${formatWallDay(to, today, locale)}`;
  }
  if (locale === 'en') return `${EN_MONTHS[start.month - 1] ?? ''} ${start.date}–${EN_MONTHS[end.month - 1] ?? ''} ${end.date}, ${end.year}`;
  return `${start.year}年${start.month}月${start.date}日–${end.month}月${end.date}日`;
}

/** One part of the details line in the reader's language. */
/** 信息行中的一项，使用读者的语言。 */
export function formatWallDetailPart(part: WallDetailPart, today: string, locale: Locale): string {
  if (part.type === 'text') return locale === 'en' ? part.en : part.zh;
  const dates = part.to ? formatWallRange(part.from, part.to, today, locale) : formatWallDay(part.from, today, locale);
  return part.prefix ? `${labelText(part.prefix, locale)} ${dates}` : dates;
}

/**
 * The details line under a card's title: the parts of wallDetailParts joined by a middle dot, e.g. $40 · Erin Mills
 * or 5月1日–8月31日 · $850/月 · 主卧. Empty when there are none.
 * 卡片标题下方的信息行：wallDetailParts 的各项用间隔号连接，例如「$40 · Erin Mills」或「5月1日–8月31日 · $850/月 · 主卧」。没有时为空字符串。
 */
export function wallDetailsLine(parts: readonly WallDetailPart[], today: string, locale: Locale): string {
  return parts.map((part) => formatWallDetailPart(part, today, locale)).join(' · ');
}

/**
 * The stamp in a card's corner: what the author marked it (已出, 已找到, …) once resolved, 已过期 or 已结束 once its
 * time ran out, nothing while it is open.
 * 卡片角上的印章：标记完成后为作者标记的状态（「已出」「已找到」……），到期后为「已过期」或「已结束」，进行中时没有。
 */
export function wallStampLabel(post: Pick<WallPost, 'category' | 'kind' | 'state'>): WallLabel | null {
  if (post.state === 'resolved') return wallResolvedLabel(post.category, post.kind)?.done ?? { zh: '已完成', en: 'Done' };
  if (post.state === 'expired') return wallExpiredLabel(post.category);
  return null;
}

/** Whole days, rounded up and at least 1, until a post can be bumped again; null when it already can. */
/** 距离可以再次擦亮的整天数（向上取整，至少为 1）；已经可以擦亮时为 null。 */
export function bumpDaysLeft(bumpAvailableAt: string | undefined, now: number): number | null {
  if (!bumpAvailableAt) return null;
  const at = Date.parse(bumpAvailableAt);
  if (Number.isNaN(at) || at <= now) return null;
  return Math.max(1, Math.ceil((at - now) / 86_400_000));
}

/** The menu item for 擦亮 that is not available yet: {n} 天后可以擦亮. */
/** 暂时不能擦亮时的菜单项：「{n} 天后可以擦亮」。 */
export function bumpLaterLabel(days: number): WallLabel {
  return { zh: `${days} 天后可以擦亮`, en: days === 1 ? 'Bump available in 1 day' : `Bump available in ${days} days` };
}

/** Why a post waits for a moderator, as 我的帖子 and the composer name it. */
/** 帖子等待管理员审核的原因，「我的帖子」和发帖页使用同样的说法。 */
export const WALL_HOLD_LABELS: Record<WallHoldReason, WallLabel> = {
  contact: { zh: '含联系方式', en: 'Contact details' },
  link: { zh: '含链接', en: 'Link' },
  keyword: { zh: '含敏感词', en: 'Flagged words' },
  image: { zh: '图片待审核', en: 'Images' },
  category: { zh: '此类帖子需审核', en: 'Reviewed category' },
  review: { zh: '全部审核', en: 'Review mode' },
};

/** The review reasons in one line, in the order given: 含联系方式、图片待审核 / Contact details, Images. */
/** 一行中的审核原因，按给定顺序：「含联系方式、图片待审核」/「Contact details, Images」。 */
export function wallHoldsText(holds: readonly WallHoldReason[], locale: Locale): string {
  return holds.map((reason) => labelText(WALL_HOLD_LABELS[reason], locale)).join(locale === 'en' ? ', ' : '、');
}

/**
 * The time a card shows: when it was last bumped, else when it went up; `bumped` adds 擦亮于 / Bumped. A resolved post
 * is no longer being bumped, so it shows when it went up, never 擦亮于 under its 已出 stamp.
 * 卡片显示的时间：最近一次擦亮的时间，没有时为上墙时间；`bumped` 时加上「擦亮于」/「Bumped」。已标记完成的帖子不再擦亮，因此显示
 * 上墙时间，「已出」印章下不会再出现「擦亮于」。
 */
export function wallCardTime(post: Pick<WallPost, 'createdAt' | 'bumpedAt'> & Partial<Pick<WallPost, 'state'>>): { at: string; bumped: boolean } {
  return post.bumpedAt && post.state !== 'resolved' ? { at: post.bumpedAt, bumped: true } : { at: post.createdAt, bumped: false };
}
