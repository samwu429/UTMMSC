import {
  findWallContacts,
  isWallCategory,
  findWallHoldWords,
  wallDetailParts,
  wallExcerpt,
  wallExpiredLabel,
  wallPostText,
  wallResolvedLabel,
  wallTagLabel,
  type WallAction,
  type WallCategory,
  type WallDetailPart,
  type WallHoldReason,
  type WallKind,
  type WallPlacement,
  type WallPost,
} from '@utmmsc/shared';
import type { Locale } from '../../../shared/i18n/locale';
import { formatWallDetailPart as formatMemberDetailPart, wallCardTime as memberCardTime } from '../../wall/cardText';
import { WALL_CONTACT_LABELS, type Pair } from './wallLabels';

/**
 * How a post reads on the moderator's screens, without the screens: its category tag, the facts line under the
 * title with dates in the reader's language, the stamp of a resolved or expired post, the time a card shows, and why
 * a pending post waits. Pure, so it is tested in Node.
 * 帖子在管理界面上的文字，不含界面：分类标记、标题下的信息行（日期按读者的语言书写）、已解决或已过期帖子的印章、卡片显示的时间，
 * 以及待审核帖子等待的原因。纯函数，可以在 Node 中测试。
 */

/**
 * The category a card is drawn as: the post's own, or 表白 for one a server does not name (a post from before
 * categories), so the screen never breaks on it.
 * 卡片按哪个分类绘制：帖子自己的分类；服务器没有给出分类时（分类出现之前的帖子）按「表白」绘制，界面因此不会出错。
 */
export function wallCardCategory(category: unknown): WallCategory {
  return isWallCategory(category) ? category : 'crush';
}

/**
 * The tag on a card and a row: 二手 · 出, or just the chip where the kind says the same (树洞 · 树洞 is 树洞), compared
 * in each language on its own. It is the shared wallTagLabel, so a post carries the same tag here as on the wall.
 * 卡片和行上的分类标记：「二手 · 出」；小类与分类说法相同时只显示分类（「树洞 · 树洞」显示为「树洞」），两种语言分别比较。
 * 它就是共享的 wallTagLabel，因此同一条帖子在这里和在墙上的标记一致。
 */
export function wallCategoryTag(category: WallCategory, kind: WallKind): Pair {
  const tag = wallTagLabel(category, kind);
  return [tag.zh, tag.en];
}

/** A place a post was filed under, as its tag; a category this screen does not know is shown as its slug. */
/** 帖子所在的位置，写成分类标记；这个界面不认识的分类按原样显示。 */
function placementTag(place: WallPlacement): Pair {
  return isWallCategory(place.category) ? wallCategoryTag(place.category, place.kind) : [place.category, place.category];
}

/**
 * Where a move_post line of 操作记录 took the post, e.g. 二手 · 出 → 失物 · 捡到; null for every other line.
 * 「操作记录」中 move_post 一行把帖子从哪里移到哪里，例如「二手 · 出 → 失物 · 捡到」；其他行为 null。
 */
export function wallMoveLine(action: Pick<WallAction, 'action' | 'move'>): Pair | null {
  if (action.action !== 'move_post' || !action.move) return null;
  const [fromZh, fromEn] = placementTag(action.move.from);
  const [toZh, toEn] = placementTag(action.move.to);
  return [`${fromZh} → ${toZh}`, `${fromEn} → ${toEn}`];
}

const MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * A calendar day (YYYY-MM-DD) as a card writes it: 12月21日 / Dec 21, with the year only when it is not the year of
 * `today` (Toronto, YYYY-MM-DD). Anything that is not a day is returned as it came.
 * 卡片上的日历日（YYYY-MM-DD）写法：「12月21日」/「Dec 21」，只有不在 `today`（多伦多，YYYY-MM-DD）所在年份时才加年份。
 * 不是日期的内容原样返回。
 */
export function formatWallDay(day: string, locale: Locale, today: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!match) return day;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const date = Number(match[3]);
  const name = MONTHS_EN[month - 1];
  if (!name || date < 1) return day;
  const showYear = String(year) !== today.slice(0, 4);
  if (locale === 'en') return `${name} ${date}${showYear ? `, ${year}` : ''}`;
  return `${showYear ? `${year}年` : ''}${month}月${date}日`;
}

/**
 * One part of wallDetailParts in the reader's language, written exactly as the member card writes it (a range in one
 * year names the year once: 2027年1月1日–4月30日), so a post reads the same on both screens.
 * wallDetailParts 中的一项，按读者的语言书写，与成员卡片的写法完全相同（同一年内的日期范围只写一次年份：「2027年1月1日–4月30日」），
 * 因此同一条帖子在两个页面上读起来一样。
 */
export function formatWallDetailPart(part: WallDetailPart, locale: Locale, today: string): string {
  return formatMemberDetailPart(part, today, locale);
}

/**
 * The facts line under a title, joined with ` · `, e.g. $40 · Erin Mills; empty when the post has none. The post's
 * state goes along, so a full or past 搭子 post no longer says how many it still wants.
 * 标题下的信息行，以「 · 」连接，例如「$40 · Erin Mills」；帖子没有这些信息时为空。帖子的状态一并传入，因此已满员或已过期的搭子帖不再显示还差几人。
 */
export function wallDetailLine(post: Pick<WallPost, 'category' | 'kind' | 'details' | 'state'>, locale: Locale, today: string): string {
  return wallDetailParts(post.category, post.kind, post.details, post.state)
    .map((part) => formatWallDetailPart(part, locale, today))
    .join(' · ');
}

/**
 * The stamp of a post that is no longer current: 已出, 已找到 … when its author resolved it, 已过期 / 已结束 when its
 * time ran out; null while open. A resolved post whose kind has no wording (moved since) reads 已解决.
 * 不再进行中的帖子的印章：作者标记解决后为「已出」「已找到」……，到期后为「已过期」或「已结束」；进行中时为 null。已解决但其小类没有对应说法
 * （之后被移动过）的帖子显示「已解决」。
 */
export function wallStateStamp(post: Pick<WallPost, 'category' | 'kind' | 'state'>): Pair | null {
  if (post.state === 'resolved') {
    const done = wallResolvedLabel(post.category, post.kind)?.done;
    return done ? [done.zh, done.en] : ['已解决', 'Resolved'];
  }
  if (post.state === 'expired') {
    const label = wallExpiredLabel(post.category);
    return [label.zh, label.en];
  }
  return null;
}

/**
 * The time a card shows, as on the member card: the latest 擦亮 when there is one (with `bumped`), otherwise when it
 * reached the wall; a resolved post never shows 擦亮于 under its stamp.
 * 卡片显示的时间，与成员卡片相同：有「擦亮」时为最近一次擦亮（`bumped` 为 true），否则为上墙时间；已标记完成的帖子印章下不会出现「擦亮于」。
 */
export function wallCardTime(post: Pick<WallPost, 'createdAt' | 'bumpedAt'> & Partial<Pick<WallPost, 'state'>>): { at: string; bumped: boolean } {
  return memberCardTime(post);
}

/** The start of a post for a line that names it (a comment's post, 操作记录): its title, else its text. */
/** 用于提及某条帖子的一行（评论所在的帖子、操作记录）的开头：有标题时用标题，否则用正文。 */
export function wallPostExcerpt(post: Pick<WallPost, 'title' | 'body'>, max = 24): string {
  return wallExcerpt(post.title || post.body, max);
}

function joinZh(items: string[]): string {
  return items.join('、');
}

function joinEn(items: string[]): string {
  return items.join(', ');
}

/**
 * The sentence for a 'category' hold. It states the rule rather than naming the post's category: a moderator may
 * have moved the post since it was held, and the hold may still be the one from before the move.
 * 'category' 审核原因的说明。它说明规则，而不是说出帖子现在的分类：帖子被扣下之后可能已被管理员移动过，审核原因可能仍是移动之前的。
 */
export const WALL_CATEGORY_HOLD_NOTE: Pair = ['租房、捞人、避雷和活动类的帖子总是先审核。', 'Housing, looking-for, warning and event posts are always reviewed first.'];

/**
 * One sentence per reason a pending post waits, in the holds' order, for the note under its card. The contact
 * sentence names what findWallContacts finds in everything the post shows (致 line, title, text and fields), the
 * keyword sentence the words found; links have their own sentence.
 * 待审核帖子每个等待原因各一句，按原因的顺序，用于卡片下方的说明。联系方式一句会说出 findWallContacts 在帖子显示的全部文字（「致」一行、
 * 标题、正文和字段）中找到了什么，敏感词一句会说出找到的词；链接单独一句。
 */
export function wallHoldNotes(post: Pick<WallPost, 'to' | 'title' | 'body' | 'details'>, holds: readonly WallHoldReason[]): Pair[] {
  const text = wallPostText(post);
  return holds.map((hold): Pair => {
    switch (hold) {
      case 'contact': {
        const kinds = findWallContacts(text).filter((kind) => kind !== 'link');
        if (kinds.length === 0) return ['含有联系方式，需要审核后才能上墙。', 'It contains contact details, so it waits for review.'];
        return [
          `含有联系方式（${joinZh(kinds.map((kind) => WALL_CONTACT_LABELS[kind][0]))}），需要审核后才能上墙。`,
          `It contains contact details (${joinEn(kinds.map((kind) => WALL_CONTACT_LABELS[kind][1]))}), so it waits for review.`,
        ];
      }
      case 'link':
        return ['含有链接，链接都要先审核。', 'It contains a link, and links always wait for review.'];
      case 'keyword': {
        const words = findWallHoldWords(text);
        if (words.length === 0) return ['含有需要留意的词，需要审核。', 'It contains flagged words, so it waits for review.'];
        return [`含有需要留意的词（${joinZh(words)}），需要审核。`, `It contains flagged words (${joinEn(words)}), so it waits for review.`];
      }
      case 'image':
        return ['带有图片，图片要先看过才能上墙。', 'It has images, which need a look before it goes up.'];
      case 'category':
        return WALL_CATEGORY_HOLD_NOTE;
      case 'review':
        return ['发布前审核已开启，每条帖子都要审核后才能上墙。', 'Review before posting is on, so every post waits for review.'];
    }
  });
}
