/**
 * What can go on 表白墙 besides confessions: eight categories, each with its kinds (the 【出】【捡到】 prefixes campus
 * walls use), the structured fields a post may carry, who may post anonymously, images, review, expiry and the
 * 已出 / 已找到 wording. The API enforces these rules and the screens use them to build the composer and the cards.
 * 表白墙除了表白还能发什么：八个分类，每个分类的小类（校园墙常用的【出】【捡到】前缀）、帖子可以带的结构化字段、能否匿名、图片、
 * 审核、过期以及「已出 / 已找到」的说法。接口执行这些规则，页面据此搭建发帖页和卡片。
 */
import { findWallContacts, normalizeWallText, wallTextLength } from './rules';
import type { WallHoldReason, WallReviewMode, WallTheme } from './types';

/** Chip order on the wall and tile order in the category sheet. */
/** 表白墙上分类标签的顺序，也是选择分类时的排列顺序。 */
export const WALL_CATEGORIES = ['crush', 'vent', 'ask', 'market', 'lost', 'buddy', 'housing', 'events'] as const;
export type WallCategory = (typeof WALL_CATEGORIES)[number];

export const WALL_KINDS = {
  crush: ['confess', 'seek', 'wish', 'thanks'],
  vent: ['vent', 'rant', 'life', 'warning'],
  ask: ['question', 'recommend', 'favour'],
  market: ['sell', 'buy', 'free'],
  lost: ['lost', 'found'],
  buddy: ['meal', 'study', 'sport', 'game', 'ride', 'other'],
  housing: ['sublet', 'seek', 'roommate'],
  events: ['event', 'notice', 'referral'],
} as const satisfies Record<WallCategory, readonly string[]>;
export type WallKindOf<C extends WallCategory> = (typeof WALL_KINDS)[C][number];
export type WallKind = { [C in WallCategory]: WallKindOf<C> }[WallCategory];

export interface WallLabel {
  zh: string;
  en: string;
}

export interface WallCategoryLabel {
  /** The chip and the tag on a card, e.g. 二手. */
  /** 分类标签和卡片上的标记，例如「二手」。 */
  chip: WallLabel;
  /** The full name, e.g. 二手闲置, used as the detail page's title and in the category sheet. */
  /** 完整名称，例如「二手闲置」，用作详情页标题和分类选择中的名称。 */
  name: WallLabel;
  /** One line under the name in the category sheet. */
  /** 分类选择中名称下方的一行说明。 */
  scope: WallLabel;
}

export const WALL_CATEGORY_LABELS: Record<WallCategory, WallCategoryLabel> = {
  crush: {
    chip: { zh: '表白', en: 'Crush' },
    name: { zh: '表白捞人', en: 'Crushes & shout-outs' },
    scope: { zh: '表白、捞人、祝福和感谢', en: 'Confessions, looking for someone, wishes and thanks' },
  },
  vent: {
    chip: { zh: '树洞', en: 'Vent' },
    name: { zh: '树洞日常', en: 'Vent & life' },
    scope: { zh: '倾诉、吐槽、日常和避雷', en: 'Venting, complaints, daily life and warnings' },
  },
  ask: {
    chip: { zh: '求助', en: 'Ask' },
    name: { zh: '求助问答', en: 'Ask & help' },
    scope: { zh: '课程、生活、求推荐和求帮忙', en: 'Courses, life, recommendations and favours' },
  },
  market: {
    chip: { zh: '二手', en: 'Market' },
    name: { zh: '二手闲置', en: 'Buy & sell' },
    scope: { zh: '出、收、送自己的闲置', en: 'Sell, buy or give away your own things' },
  },
  lost: {
    chip: { zh: '失物', en: 'Lost' },
    name: { zh: '失物招领', en: 'Lost & found' },
    scope: { zh: '丢了东西或捡到东西', en: 'Lost something or found something' },
  },
  buddy: {
    chip: { zh: '搭子', en: 'Buddy' },
    name: { zh: '搭子拼车', en: 'Buddies & rides' },
    scope: { zh: '饭搭子、学习搭子、运动、游戏和拼车', en: 'Meals, study, sports, games and rides' },
  },
  housing: {
    chip: { zh: '租房', en: 'Housing' },
    name: { zh: '租房转租', en: 'Housing & sublets' },
    scope: { zh: '转租、求租和找室友', en: 'Sublets, looking for a place and roommates' },
  },
  events: {
    chip: { zh: '活动', en: 'Events' },
    name: { zh: '活动资讯', en: 'Events & notices' },
    scope: { zh: '活动、提醒和内推', en: 'Events, reminders and referrals' },
  },
};

export const WALL_KIND_LABELS: { [C in WallCategory]: Record<WallKindOf<C>, WallLabel> } = {
  crush: {
    confess: { zh: '表白', en: 'Confession' },
    seek: { zh: '捞人', en: 'Looking for' },
    wish: { zh: '祝福', en: 'Wishes' },
    thanks: { zh: '感谢', en: 'Thanks' },
  },
  vent: {
    vent: { zh: '树洞', en: 'Vent' },
    rant: { zh: '吐槽', en: 'Rant' },
    life: { zh: '日常', en: 'Daily life' },
    warning: { zh: '避雷', en: 'Warning' },
  },
  ask: {
    question: { zh: '求问', en: 'Question' },
    recommend: { zh: '求推荐', en: 'Recommendation' },
    favour: { zh: '求帮忙', en: 'Favour' },
  },
  market: {
    sell: { zh: '出', en: 'Selling' },
    buy: { zh: '收', en: 'Buying' },
    free: { zh: '送', en: 'Free' },
  },
  lost: {
    lost: { zh: '丢失', en: 'Lost' },
    found: { zh: '捡到', en: 'Found' },
  },
  buddy: {
    meal: { zh: '约饭', en: 'Meal' },
    study: { zh: '学习', en: 'Study' },
    sport: { zh: '运动', en: 'Sports' },
    game: { zh: '游戏', en: 'Games' },
    ride: { zh: '拼车', en: 'Ride' },
    other: { zh: '其他', en: 'Other' },
  },
  housing: {
    sublet: { zh: '转租', en: 'Sublet' },
    seek: { zh: '求租', en: 'Looking' },
    roommate: { zh: '找室友', en: 'Roommate' },
  },
  events: {
    event: { zh: '活动', en: 'Event' },
    notice: { zh: '提醒', en: 'Notice' },
    referral: { zh: '内推', en: 'Referral' },
  },
};

/** Areas of Mississauga as UTM Housing names them. A housing or market post gives an area, never an address. */
/** 按 UTM 住宿办公室的叫法划分的密西沙加区域。租房和二手帖只写区域，从不写具体地址。 */
export const WALL_AREAS = ['utm', 'erin_mills', 'square_one', 'streetsville', 'port_credit', 'cooksville', 'meadowvale', 'downtown', 'other'] as const;
export type WallArea = (typeof WALL_AREAS)[number];
export const WALL_AREA_LABELS: Record<WallArea, WallLabel> = {
  utm: { zh: '校内', en: 'On campus' },
  erin_mills: { zh: 'Erin Mills', en: 'Erin Mills' },
  square_one: { zh: 'Square One', en: 'Square One' },
  streetsville: { zh: 'Streetsville', en: 'Streetsville' },
  port_credit: { zh: 'Port Credit', en: 'Port Credit' },
  cooksville: { zh: 'Cooksville', en: 'Cooksville' },
  meadowvale: { zh: 'Meadowvale', en: 'Meadowvale' },
  downtown: { zh: '多伦多市区', en: 'Downtown Toronto' },
  other: { zh: '其他区域', en: 'Elsewhere' },
};

export const WALL_ROOM_TYPES = ['master', 'second', 'living', 'whole', 'other'] as const;
export type WallRoomType = (typeof WALL_ROOM_TYPES)[number];
export const WALL_ROOM_LABELS: Record<WallRoomType, WallLabel> = {
  master: { zh: '主卧', en: 'Master bedroom' },
  second: { zh: '次卧', en: 'Bedroom' },
  living: { zh: '客厅', en: 'Living room' },
  whole: { zh: '整套', en: 'Whole unit' },
  other: { zh: '其他房型', en: 'Other room' },
};

/** Code points in a title (the item, the place, the event). */
/** 标题（物品、房源、活动名称）的字数上限（按码点计）。 */
export const WALL_TITLE_MAX = 30;
/** Code points in a place, a 交到哪里 or a time. */
/** 地点、「已交到」和时间的字数上限（按码点计）。 */
export const WALL_PLACE_MAX = 24;
export const WALL_TIME_MAX = 16;
/** Whole Canadian dollars in a price, a budget or a monthly rent. */
/** 价格、预算或月租的上限（整数加元）。 */
export const WALL_PRICE_MAX = 20000;
export const WALL_SPOTS_MAX = 9;

/**
 * The structured fields of a post. Which ones a category takes, and which are required for a kind, is in
 * WALL_FIELD_RULES; readWallDetails drops every other field. Dates are calendar days in Toronto, YYYY-MM-DD.
 * 帖子的结构化字段。每个分类接受哪些字段、某个小类必须填写哪些，见 WALL_FIELD_RULES；readWallDetails 会丢弃其余字段。
 * 日期为多伦多当地的日历日，格式 YYYY-MM-DD。
 */
export interface WallDetails {
  /** 求助: a U of T course code such as MAT135H5, upper-cased. */
  /** 求助：多大课程代码，例如 MAT135H5，转为大写。 */
  course?: string;
  /** 二手: asking price (出) or budget (收), whole CAD. */
  /** 二手：售价（出）或预算（收），整数加元。 */
  price?: number;
  /** 二手 and 租房. */
  /** 二手和租房。 */
  area?: WallArea;
  /** 失物: where it was lost or found. 搭子 and 活动: where to meet, or the route of a ride. */
  /** 失物：在哪里丢失或捡到。搭子和活动：在哪里见面，或拼车的路线。 */
  place?: string;
  /** 失物: the day it was lost or found. 搭子 and 活动: the day it happens. */
  /** 失物：丢失或捡到的日期。搭子和活动：举行的日期。 */
  date?: string;
  /** 搭子 and 活动: free text such as 晚上 7 点. */
  /** 搭子和活动：自由填写，例如「晚上 7 点」。 */
  time?: string;
  /** 失物 · 捡到: where it was handed in, e.g. Campus Police. */
  /** 失物 · 捡到：交到了哪里，例如 Campus Police。 */
  handedTo?: string;
  /** 搭子: people still wanted. */
  /** 搭子：还差几个人。 */
  spots?: number;
  /** 租房: monthly rent (转租, 找室友) or budget (求租), whole CAD. */
  /** 租房：月租（转租、找室友）或预算（求租），整数加元。 */
  rent?: number;
  /** 租房: from and to. */
  /** 租房：起止日期。 */
  start?: string;
  end?: string;
  room?: WallRoomType;
}
export type WallDetailField = keyof WallDetails;

type FieldNeed = 'required' | 'optional';
type FieldRule = Partial<Record<WallDetailField, FieldNeed>>;

/**
 * For each category, the fields it takes; a kind may tighten or drop them (null drops the field for that kind).
 * 每个分类接受的字段；小类可以收紧或去掉某个字段（null 表示该小类不接受此字段）。
 */
export const WALL_FIELD_RULES: {
  [C in WallCategory]: { fields: FieldRule; byKind?: Partial<Record<WallKindOf<C>, Partial<Record<WallDetailField, FieldNeed | null>>>> };
} = {
  crush: { fields: {} },
  vent: { fields: {} },
  ask: { fields: { course: 'optional' } },
  market: {
    fields: { price: 'optional', area: 'required' },
    byKind: { sell: { price: 'required' }, free: { price: null } },
  },
  lost: {
    fields: { place: 'required', date: 'required', handedTo: 'optional' },
    byKind: { lost: { handedTo: null } },
  },
  buddy: { fields: { date: 'optional', time: 'optional', place: 'optional', spots: 'optional' } },
  housing: {
    fields: { area: 'required', rent: 'optional', start: 'required', end: 'optional', room: 'optional' },
    byKind: { sublet: { rent: 'required', end: 'required' }, roommate: { rent: 'required' } },
  },
  events: {
    fields: { date: 'optional', time: 'optional', place: 'optional' },
    byKind: { event: { date: 'required' } },
  },
};

/** The fields a category and kind take, in the order the composer shows them, with whether each is required. */
/** 某个分类和小类接受的字段（按发帖页显示顺序），以及每个字段是否必填。 */
export function wallFieldsFor(category: WallCategory, kind: WallKind): { field: WallDetailField; required: boolean }[] {
  const rule = WALL_FIELD_RULES[category];
  const byKind = (rule.byKind as Record<string, Partial<Record<WallDetailField, FieldNeed | null>>> | undefined)?.[kind] ?? {};
  const order: WallDetailField[] = ['price', 'rent', 'area', 'room', 'start', 'end', 'date', 'time', 'place', 'handedTo', 'spots', 'course'];
  const out: { field: WallDetailField; required: boolean }[] = [];
  for (const field of order) {
    const need = field in byKind ? byKind[field] : rule.fields[field];
    if (need) out.push({ field, required: need === 'required' });
  }
  return out;
}

/**
 * anonymous_default: 匿名 preselected, 实名 allowed. signed_default: 实名 preselected, 匿名 allowed. signed_only: a
 * signed post is the only kind, because people must be able to reach the poster (trades, rides, housing, events).
 * anonymous_default：默认匿名，可以选实名。signed_default：默认实名，可以选匿名。signed_only：只能实名，因为别人需要能联系到发帖人
 * （交易、拼车、租房、活动）。
 */
export type WallIdentityRule = 'anonymous_default' | 'signed_default' | 'signed_only';

export interface WallCategorySpec {
  identity: WallIdentityRule;
  /** The voice the comment bar starts with on this category's posts. */
  /** 这个分类的帖子下，评论栏默认的身份。 */
  commentVoice: 'anonymous' | 'signed';
  /** Images a post may carry; 0 means none. */
  /** 帖子最多可带的图片数；0 表示不能带图片。 */
  maxImages: number;
  /** Every post with images in this category waits for review. */
  /** 这个分类中带图片的帖子都要先审核。 */
  imagesReviewed: boolean;
  /** The card colour, or null when the poster picks one. */
  /** 卡片颜色；为 null 时由发帖人选择。 */
  theme: WallTheme | null;
  /** A listing: no 心动, not in 热门, and the chip offers 只看进行中. */
  /** 信息类帖子：没有「心动」，不进「热门」，分类标签下提供「只看进行中」。 */
  listing: boolean;
  /** A title is required, and only these categories take one. */
  /** 必须填写标题，而且只有这些分类有标题。 */
  title: boolean;
  /** The 致 line. */
  /** 「致」一行。 */
  to: boolean;
  /** A signed post may carry the poster's own phone, WeChat and the like without review. Links always wait. */
  /** 实名帖可以直接留下发帖人自己的电话、微信等联系方式，无需审核。链接一律需要审核。 */
  signedContacts: boolean;
  /** Kinds that always wait for review, or 'all'. */
  /** 总是需要先审核的小类，或 'all' 表示全部。 */
  reviewedKinds: readonly WallKind[] | 'all';
  /** Holders of wall.moderate skip the category review (club officers posting events). */
  /** 持有 wall.moderate 的人不受分类审核限制（干事发布活动）。 */
  moderatorsSkipReview: boolean;
  /** Days an open post stays open after publishing or 擦亮, or null when it never expires. */
  /** 帖子发布或擦亮后保持「进行中」的天数；为 null 表示永不过期。 */
  expiryDays: number | null;
  /** The post's date, when given, ends it the day after instead. */
  /** 若填写了日期，则改为在该日期的第二天结束。 */
  dateExpiry: boolean;
  /** The author may 擦亮 the post once every WALL_BUMP_DAYS. */
  /** 作者每 WALL_BUMP_DAYS 天可以擦亮一次。 */
  bumpable: boolean;
}

export const WALL_CATEGORY_SPECS: Record<WallCategory, WallCategorySpec> = {
  crush: {
    identity: 'anonymous_default',
    commentVoice: 'anonymous',
    maxImages: 0,
    imagesReviewed: false,
    theme: null,
    listing: false,
    title: false,
    to: true,
    signedContacts: false,
    reviewedKinds: ['seek'],
    moderatorsSkipReview: false,
    expiryDays: null,
    dateExpiry: false,
    bumpable: false,
  },
  vent: {
    identity: 'anonymous_default',
    commentVoice: 'anonymous',
    maxImages: 4,
    imagesReviewed: true,
    theme: null,
    listing: false,
    title: false,
    to: false,
    signedContacts: false,
    reviewedKinds: ['warning'],
    moderatorsSkipReview: false,
    expiryDays: null,
    dateExpiry: false,
    bumpable: false,
  },
  ask: {
    identity: 'anonymous_default',
    commentVoice: 'anonymous',
    maxImages: 4,
    imagesReviewed: false,
    theme: 'mist',
    listing: false,
    title: false,
    to: false,
    signedContacts: false,
    reviewedKinds: [],
    moderatorsSkipReview: false,
    expiryDays: null,
    dateExpiry: false,
    bumpable: false,
  },
  market: {
    identity: 'signed_only',
    commentVoice: 'signed',
    maxImages: 9,
    imagesReviewed: false,
    theme: 'sand',
    listing: true,
    title: true,
    to: false,
    signedContacts: true,
    reviewedKinds: [],
    moderatorsSkipReview: false,
    expiryDays: 30,
    dateExpiry: false,
    bumpable: true,
  },
  lost: {
    identity: 'signed_default',
    commentVoice: 'signed',
    maxImages: 4,
    imagesReviewed: false,
    theme: 'sage',
    listing: true,
    title: true,
    to: false,
    signedContacts: true,
    reviewedKinds: [],
    moderatorsSkipReview: false,
    expiryDays: 30,
    dateExpiry: false,
    bumpable: false,
  },
  buddy: {
    identity: 'signed_only',
    commentVoice: 'signed',
    maxImages: 0,
    imagesReviewed: false,
    theme: 'clay',
    listing: true,
    title: false,
    to: false,
    signedContacts: true,
    reviewedKinds: [],
    moderatorsSkipReview: false,
    expiryDays: 14,
    dateExpiry: true,
    bumpable: false,
  },
  housing: {
    identity: 'signed_only',
    commentVoice: 'signed',
    maxImages: 9,
    imagesReviewed: false,
    theme: 'plum',
    listing: true,
    title: true,
    to: false,
    signedContacts: true,
    reviewedKinds: 'all',
    moderatorsSkipReview: false,
    expiryDays: 45,
    dateExpiry: false,
    bumpable: true,
  },
  events: {
    identity: 'signed_only',
    commentVoice: 'signed',
    maxImages: 4,
    imagesReviewed: false,
    theme: 'ink',
    listing: false,
    title: true,
    to: false,
    signedContacts: true,
    reviewedKinds: 'all',
    moderatorsSkipReview: true,
    expiryDays: 30,
    dateExpiry: true,
    bumpable: false,
  },
};

export function isWallCategory(value: unknown): value is WallCategory {
  return typeof value === 'string' && (WALL_CATEGORIES as readonly string[]).includes(value);
}

export function isWallKindOf(category: WallCategory, value: unknown): value is WallKind {
  return typeof value === 'string' && (WALL_KINDS[category] as readonly string[]).includes(value);
}

/** The kind a new post in the category starts with. */
/** 某个分类的新帖子默认的小类。 */
export function defaultWallKind(category: WallCategory): WallKind {
  return WALL_KINDS[category][0];
}

export function wallKindLabel(category: WallCategory, kind: WallKind): WallLabel {
  const labels = WALL_KIND_LABELS[category] as Record<string, WallLabel>;
  return labels[kind] ?? WALL_CATEGORY_LABELS[category].chip;
}

/**
 * The tag at the top of a card or a queue row: the chip and the kind (二手 · 出), or the chip alone where the kind
 * says the same, compared in each language on its own (树洞 · 树洞 is 树洞; Lost · Lost is Lost). The member and admin
 * screens both use it, so a post carries the same tag everywhere.
 * 卡片或审核列表顶部的标记：分类和小类（「二手 · 出」）；小类与分类说法相同时只显示分类，两种语言分别比较（「树洞 · 树洞」显示为「树洞」，
 * 「Lost · Lost」显示为「Lost」）。成员页面和管理页面都用它，因此同一条帖子在各处的标记一致。
 */
export function wallTagLabel(category: WallCategory, kind: WallKind): WallLabel {
  const chip = WALL_CATEGORY_LABELS[category].chip;
  const label = wallKindLabel(category, kind);
  const join = (a: string, b: string) => (a.toLowerCase() === b.toLowerCase() ? a : `${a} · ${b}`);
  return { zh: join(chip.zh, label.zh), en: join(chip.en, label.en) };
}

/** Whether a post in the category may be anonymous (`anonymous` true) or signed (false). */
/** 某个分类的帖子能否匿名（`anonymous` 为 true）或实名（false）。 */
export function wallIdentityAllowed(category: WallCategory, anonymous: boolean): boolean {
  return anonymous ? WALL_CATEGORY_SPECS[category].identity !== 'signed_only' : true;
}

/** The identity the composer preselects; it resets to this on every new post. */
/** 发帖页预先选中的身份；每次新建帖子都会重置为它。 */
export function wallDefaultAnonymous(category: WallCategory): boolean {
  return WALL_CATEGORY_SPECS[category].identity === 'anonymous_default';
}

/** The card colour actually shown: the category's own, or the poster's pick in 表白 and 树洞. */
/** 实际显示的卡片颜色：分类固定的颜色，或在「表白」「树洞」中由发帖人选择的颜色。 */
export function wallThemeFor(category: WallCategory, picked: WallTheme): WallTheme {
  return WALL_CATEGORY_SPECS[category].theme ?? picked;
}

// ---------------------------------------------------------------------------------------------------------------
// Field values
// 字段取值
// ---------------------------------------------------------------------------------------------------------------

/** One line: wall normalisation, then line breaks and runs of spaces become one space. */
/** 单行文字：先按表白墙规则规范化，再把换行和连续空白合并为一个空格。 */
export function wallLine(text: string): string {
  return normalizeWallText(text).replace(/\s+/gu, ' ').trim();
}

/** A U of T course code (MAT135, MAT135H5, CSC108Y1, MAT102H5F), upper-cased with spaces removed, or null. */
/** 多大课程代码（MAT135、MAT135H5、CSC108Y1、MAT102H5F），转为大写并去掉空格；不符合时为 null。 */
export function readWallCourseCode(text: string): string | null {
  const code = text.normalize('NFKC').replace(/\s+/g, '').toUpperCase();
  return /^[A-Z]{3}\d{3}(?:[HY][135]?[FSY]?)?$/.test(code) ? code : null;
}

/** Today's calendar day in Toronto, YYYY-MM-DD. */
/** 多伦多当地今天的日期，格式 YYYY-MM-DD。 */
export function wallToday(now: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** Days from `from` to `to`, both YYYY-MM-DD; positive when `to` is later. */
/** 从 `from` 到 `to` 相差的天数（两者均为 YYYY-MM-DD）；`to` 较晚时为正数。 */
export function wallDayDiff(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

function isCalendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}

/**
 * The days a date field may take, relative to today in Toronto: [earliest, latest]. A lost item is in the past
 * year (tomorrow allowed for time zones); a meetup or event is from yesterday to a year ahead; a lease starts from a
 * month ago to just over a year ahead.
 * 日期字段允许的范围，相对于多伦多当地今天：[最早, 最晚]。失物日期在过去一年内（考虑时区允许到明天）；搭子和活动从昨天到一年后；
 * 租约开始日期从一个月前到一年多以后。
 */
export function wallDateRange(category: WallCategory, field: 'date' | 'start' | 'end'): [number, number] {
  if (category === 'lost') return [-366, 1];
  if (field === 'start') return [-31, 400];
  if (field === 'end') return [-31, 1200];
  return [-1, 366];
}

function readMoney(value: unknown, min: number): number | undefined | false {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > WALL_PRICE_MAX) return false;
  return value;
}

function readShortLine(value: unknown, max: number): string | undefined | false {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') return false;
  const line = wallLine(value);
  if (line === '') return undefined;
  return wallTextLength(line) <= max ? line : false;
}

export type ReadWallDetailsResult = { ok: true; details: WallDetails } | { ok: false; field: WallDetailField | 'details' };

/**
 * Validates and cleans the fields of a post for its category and kind against today in Toronto. Unknown fields and
 * fields the category does not take are dropped; a required field that is missing, or any field with a bad value,
 * fails with that field's name.
 * 按分类、小类和多伦多当地今天，校验并清理帖子的字段。未知字段和该分类不接受的字段会被丢弃；缺少必填字段或任何字段取值不合法时，
 * 返回该字段名。
 */
export function readWallDetails(category: WallCategory, kind: WallKind, raw: unknown, now: Date): ReadWallDetailsResult {
  if (raw !== undefined && raw !== null && (typeof raw !== 'object' || Array.isArray(raw))) return { ok: false, field: 'details' };
  const input = (raw ?? {}) as Record<string, unknown>;
  const today = wallToday(now);
  const out: WallDetails = {};
  for (const { field, required } of wallFieldsFor(category, kind)) {
    const value = input[field];
    let read: unknown;
    switch (field) {
      case 'course': {
        if (value === undefined || value === null || value === '') read = undefined;
        else read = typeof value === 'string' ? (readWallCourseCode(value) ?? false) : false;
        break;
      }
      case 'price':
        read = readMoney(value, kind === 'buy' ? 1 : 0);
        break;
      case 'rent':
        read = readMoney(value, 1);
        break;
      case 'spots':
        if (value === undefined || value === null || value === '') read = undefined;
        else read = typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= WALL_SPOTS_MAX ? value : false;
        break;
      case 'area':
        if (value === undefined || value === null || value === '') read = undefined;
        else read = (WALL_AREAS as readonly unknown[]).includes(value) ? value : false;
        break;
      case 'room':
        if (value === undefined || value === null || value === '') read = undefined;
        else read = (WALL_ROOM_TYPES as readonly unknown[]).includes(value) ? value : false;
        break;
      case 'place':
      case 'handedTo':
        read = readShortLine(value, WALL_PLACE_MAX);
        break;
      case 'time':
        read = readShortLine(value, WALL_TIME_MAX);
        break;
      case 'date':
      case 'start':
      case 'end': {
        if (value === undefined || value === null || value === '') read = undefined;
        else if (!isCalendarDate(value)) read = false;
        else {
          const [earliest, latest] = wallDateRange(category, field);
          const diff = wallDayDiff(today, value);
          read = diff >= earliest && diff <= latest ? value : false;
        }
        break;
      }
    }
    if (read === false) return { ok: false, field };
    if (read === undefined) {
      if (required) return { ok: false, field };
      continue;
    }
    (out as Record<string, unknown>)[field] = read;
  }
  if (out.start && out.end && wallDayDiff(out.start, out.end) < 1) return { ok: false, field: 'end' };
  return { ok: true, details: out };
}

/**
 * The name of a field, worded for the category and kind (预算 when buying). The composer labels its rows with it, the
 * admin screens name fields with it, and the API's 请填写X / X填写不正确 messages use its Chinese, so a refusal always
 * names the row the member sees.
 * 字段名称，按分类和小类措辞（收东西时为「预算」）。发帖页的每一行、管理页面提到的字段，以及接口「请填写X」「X填写不正确」中的 X 都用它，
 * 因此提示总是指向成员看到的那一行。
 */
export function wallFieldLabel(category: WallCategory, kind: WallKind, field: WallDetailField): WallLabel {
  switch (field) {
    case 'price':
      return kind === 'buy' ? { zh: '预算', en: 'Budget' } : { zh: '价格', en: 'Price' };
    case 'rent':
      return kind === 'seek' ? { zh: '每月预算', en: 'Monthly budget' } : { zh: '月租', en: 'Monthly rent' };
    case 'area':
      return { zh: '区域', en: 'Area' };
    case 'room':
      return { zh: '房型', en: 'Room' };
    case 'start':
      return { zh: '起租日期', en: 'Move-in date' };
    case 'end':
      return { zh: '结束日期', en: 'End date' };
    case 'date':
      if (category === 'lost') return kind === 'found' ? { zh: '捡到日期', en: 'Date found' } : { zh: '丢失日期', en: 'Date lost' };
      return { zh: '日期', en: 'Date' };
    case 'time':
      return { zh: '时间', en: 'Time' };
    case 'place':
      if (category === 'lost') return kind === 'found' ? { zh: '捡到地点', en: 'Where found' } : { zh: '丢失地点', en: 'Where lost' };
      if (kind === 'ride') return { zh: '路线', en: 'Route' };
      return { zh: '地点', en: 'Place' };
    case 'handedTo':
      return { zh: '已交到', en: 'Handed in at' };
    case 'spots':
      return { zh: '还差几人', en: 'People wanted' };
    case 'course':
      return { zh: '课程代码', en: 'Course code' };
  }
}

/**
 * The short facts a card shows under the title, in order, e.g. $40 · Erin Mills, or 5月1日–8月31日 · $850/月 · 主卧.
 * Dates are written by the caller's formatter; this returns them raw with `date: true`.
 * 卡片在标题下显示的简短信息（按顺序），例如「$40 · Erin Mills」或「5月1日–8月31日 · $850/月 · 主卧」。
 * 日期交给调用方格式化；这里原样返回，并标记 `date: true`。
 */
export type WallDetailPart =
  | { type: 'text'; zh: string; en: string }
  | { type: 'date'; from: string; to?: string; prefix?: WallLabel };

export function wallDetailParts(category: WallCategory, kind: WallKind, details: WallDetails, state: WallPostState = 'open'): WallDetailPart[] {
  const parts: WallDetailPart[] = [];
  const text = (zh: string, en: string) => parts.push({ type: 'text', zh, en });
  switch (category) {
    case 'ask':
      if (details.course) text(details.course, details.course);
      break;
    case 'market':
      if (kind === 'free') text('免费', 'Free');
      else if (details.price !== undefined) {
        if (kind === 'buy') text(`预算 $${details.price}`, `Budget $${details.price}`);
        else text(details.price === 0 ? '免费' : `$${details.price}`, details.price === 0 ? 'Free' : `$${details.price}`);
      }
      if (details.area) text(WALL_AREA_LABELS[details.area].zh, WALL_AREA_LABELS[details.area].en);
      break;
    case 'lost':
      if (details.date) parts.push({ type: 'date', from: details.date });
      if (details.place) text(details.place, details.place);
      if (details.handedTo) text(`已交 ${details.handedTo}`, `Handed to ${details.handedTo}`);
      break;
    case 'buddy':
    case 'events':
      if (details.date) parts.push({ type: 'date', from: details.date });
      if (details.time) text(details.time, details.time);
      if (details.place) text(details.place, details.place);
      // A full or past 搭子 post no longer wants anyone, so its spots are left out.
      // 已满员或已过期的搭子帖不再招人，因此不显示人数。
      if (category === 'buddy' && details.spots !== undefined && state === 'open') text(`还差 ${details.spots} 人`, `${details.spots} more wanted`);
      break;
    case 'housing':
      if (details.start) parts.push({ type: 'date', from: details.start, ...(details.end ? { to: details.end } : {}), ...(details.end ? {} : { prefix: { zh: '起租', en: 'From' } }) });
      if (details.rent !== undefined) {
        if (kind === 'seek') text(`预算 $${details.rent}/月`, `Budget $${details.rent}/mo`);
        else text(`$${details.rent}/月`, `$${details.rent}/mo`);
      }
      if (details.room) text(WALL_ROOM_LABELS[details.room].zh, WALL_ROOM_LABELS[details.room].en);
      if (details.area) text(WALL_AREA_LABELS[details.area].zh, WALL_AREA_LABELS[details.area].en);
      break;
    default:
      break;
  }
  return parts;
}

// ---------------------------------------------------------------------------------------------------------------
// Open, resolved and expired
// 进行中、已解决和已过期
// ---------------------------------------------------------------------------------------------------------------

/** open: still current. resolved: the author marked it 已出 / 已找到 / …. expired: its time ran out. */
/** open：仍在进行中。resolved：作者标记为「已出 / 已找到 / …」。expired：已经过期。 */
export type WallPostState = 'open' | 'resolved' | 'expired';

const RESOLVED_LABELS: { [C in WallCategory]?: Partial<Record<WallKindOf<C>, { done: WallLabel; mark: WallLabel }>> } = {
  ask: {
    question: { done: { zh: '已解决', en: 'Solved' }, mark: { zh: '标记为已解决', en: 'Mark as solved' } },
    recommend: { done: { zh: '已解决', en: 'Solved' }, mark: { zh: '标记为已解决', en: 'Mark as solved' } },
    favour: { done: { zh: '已解决', en: 'Solved' }, mark: { zh: '标记为已解决', en: 'Mark as solved' } },
  },
  market: {
    sell: { done: { zh: '已出', en: 'Sold' }, mark: { zh: '标记为已出', en: 'Mark as sold' } },
    buy: { done: { zh: '已收到', en: 'Got it' }, mark: { zh: '标记为已收到', en: 'Mark as found' } },
    free: { done: { zh: '已送出', en: 'Given away' }, mark: { zh: '标记为已送出', en: 'Mark as given away' } },
  },
  lost: {
    lost: { done: { zh: '已找到', en: 'Found' }, mark: { zh: '标记为已找到', en: 'Mark as found' } },
    found: { done: { zh: '已归还', en: 'Returned' }, mark: { zh: '标记为已归还', en: 'Mark as returned' } },
  },
  crush: {
    seek: { done: { zh: '已找到', en: 'Found' }, mark: { zh: '标记为已找到', en: 'Mark as found' } },
  },
  buddy: {
    meal: { done: { zh: '已满员', en: 'Full' }, mark: { zh: '标记为已满员', en: 'Mark as full' } },
    study: { done: { zh: '已满员', en: 'Full' }, mark: { zh: '标记为已满员', en: 'Mark as full' } },
    sport: { done: { zh: '已满员', en: 'Full' }, mark: { zh: '标记为已满员', en: 'Mark as full' } },
    game: { done: { zh: '已满员', en: 'Full' }, mark: { zh: '标记为已满员', en: 'Mark as full' } },
    ride: { done: { zh: '已满员', en: 'Full' }, mark: { zh: '标记为已满员', en: 'Mark as full' } },
    other: { done: { zh: '已满员', en: 'Full' }, mark: { zh: '标记为已满员', en: 'Mark as full' } },
  },
  housing: {
    sublet: { done: { zh: '已租出', en: 'Taken' }, mark: { zh: '标记为已租出', en: 'Mark as taken' } },
    seek: { done: { zh: '已租到', en: 'Found a place' }, mark: { zh: '标记为已租到', en: 'Mark as found' } },
    roommate: { done: { zh: '已找到', en: 'Found' }, mark: { zh: '标记为已找到', en: 'Mark as found' } },
  },
};

/** The stamp of a resolved post and the menu item that sets it, or null when the kind cannot be resolved. */
/** 已解决帖子的印章文字和标记它的菜单项；该小类不能标记时为 null。 */
export function wallResolvedLabel(category: WallCategory, kind: WallKind): { done: WallLabel; mark: WallLabel } | null {
  const labels = RESOLVED_LABELS[category] as Record<string, { done: WallLabel; mark: WallLabel }> | undefined;
  return labels?.[kind] ?? null;
}

/** The stamp of an expired post: 已结束 for an event, 已过期 otherwise. */
/** 已过期帖子的印章文字：活动为「已结束」，其余为「已过期」。 */
export function wallExpiredLabel(category: WallCategory): WallLabel {
  return category === 'events' ? { zh: '已结束', en: 'Ended' } : { zh: '已过期', en: 'Expired' };
}

/**
 * When an open post stops being current, counted from `from` (publishing, or the latest 擦亮): the day after its
 * date for meetups and events that give one, else the category's expiry days; null when the category never expires.
 * 进行中的帖子何时不再有效，从 `from`（发布或最近一次擦亮）算起：填写了日期的搭子和活动在该日期的第二天结束，否则按分类的天数；
 * 分类永不过期时为 null。
 */
export function wallExpiresAt(category: WallCategory, details: WallDetails, from: Date): string | null {
  const spec = WALL_CATEGORY_SPECS[category];
  if (spec.dateExpiry && details.date) {
    // The end of the day after, in Toronto: 05:00 UTC two days later is midnight EST (01:00 EDT).
    // 多伦多当地第二天结束时：两天后的 05:00 UTC 即东部标准时间零点（夏令时为凌晨 1 点）。
    const [y, m, d] = details.date.split('-').map(Number) as [number, number, number];
    return new Date(Date.UTC(y, m - 1, d + 2, 5)).toISOString();
  }
  if (spec.expiryDays === null) return null;
  return new Date(from.getTime() + spec.expiryDays * 86_400_000).toISOString();
}

export function wallStateOf(post: { resolvedAt: string | null; expiresAt: string | null }, now: Date): WallPostState {
  if (post.resolvedAt) return 'resolved';
  if (post.expiresAt && Date.parse(post.expiresAt) <= now.getTime()) return 'expired';
  return 'open';
}

// ---------------------------------------------------------------------------------------------------------------
// Review holds
// 审核原因
// ---------------------------------------------------------------------------------------------------------------

/**
 * Words that put a post on hold for a moderator: contract cheating, money moving and sexual offers. Matched on the
 * NFKC, lower-cased text with spaces removed. A match is held, never refused, because the same words appear in
 * warnings and questions. Bare 约 is left out on purpose: 约饭 is everywhere in 搭子.
 * 会让帖子进入审核的词：代写代考、换汇跑分和色情交易。在 NFKC 规范化、转小写并去掉空白的文字上匹配。命中后进入审核而不是直接拒绝，
 * 因为提醒和提问中也会出现这些词。故意不包括单独的「约」：搭子帖里到处都是「约饭」。
 */
export const WALL_HOLD_WORDS: readonly string[] = [
  '代写',
  '代考',
  '代课',
  '代修',
  '代做',
  '代刷',
  '包过',
  '保分',
  '押题',
  '换汇',
  '跑分',
  '刷单',
  '日结',
  '包养',
  '约炮',
  '招嫖',
  'essayhelp',
  'examhelp',
  'takemyexam',
  'sugardaddy',
  'sugarbaby',
];

export function findWallHoldWords(text: string): string[] {
  const plain = text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\u200b-\u200d\u2060\ufeff]/g, '');
  return WALL_HOLD_WORDS.filter((word) => plain.includes(word));
}

/** Every piece of text a post shows, joined, for contact and word checks: 致 line, title, body and text fields. */
/** 帖子显示的全部文字拼在一起，用于检查联系方式和敏感词：「致」一行、标题、正文和文字字段。 */
export function wallPostText(post: { to?: string | null; title?: string | null; body: string; details?: WallDetails }): string {
  const d = post.details ?? {};
  return [post.to, post.title, post.body, d.place, d.handedTo, d.time].filter((part): part is string => typeof part === 'string' && part !== '').join('\n');
}

export interface WallHoldInput {
  category: WallCategory;
  kind: WallKind;
  anonymous: boolean;
  /** wallPostText of the post. */
  /** 帖子的 wallPostText。 */
  text: string;
  imageCount: number;
  /** The viewer's image posts wait for review (no published image post yet, or joined in the last 14 days). */
  /** 查看者带图片的帖子需要审核（还没有已发布的带图帖子，或加入不满 14 天）。 */
  imagesReviewed: boolean;
  reviewMode: WallReviewMode;
  canModerate: boolean;
}

/**
 * Every reason a new post would wait for a moderator, in a fixed order; empty means it publishes at once. The API
 * decides with this; the composer shows the same answer before the member presses 发布.
 * 新帖子需要等待管理员审核的所有原因（顺序固定）；为空表示立即发布。接口据此决定；发帖页在成员按「发布」之前显示同样的结果。
 */
export function wallPostHolds(input: WallHoldInput): WallHoldReason[] {
  const spec = WALL_CATEGORY_SPECS[input.category];
  const holds: WallHoldReason[] = [];
  const contacts = findWallContacts(input.text);
  const personal = contacts.filter((kind) => kind !== 'link');
  if (personal.length > 0 && (input.anonymous || !spec.signedContacts)) holds.push('contact');
  if (contacts.includes('link')) holds.push('link');
  if (findWallHoldWords(input.text).length > 0) holds.push('keyword');
  // An anonymous post's images are always reviewed, so the hold never depends on who wrote it (whether the author is
  // new or has posted images before would otherwise narrow down an anonymous author for the moderators).
  // 匿名帖子的图片一律先审核，因此是否审核永远不取决于作者是谁（否则「作者是不是新成员、有没有发过带图帖子」会让管理员缩小匿名作者的范围）。
  if (input.imageCount > 0 && (spec.imagesReviewed || input.anonymous || input.imagesReviewed)) holds.push('image');
  const reviewedKind = spec.reviewedKinds === 'all' || spec.reviewedKinds.includes(input.kind);
  if (reviewedKind && !(spec.moderatorsSkipReview && input.canModerate)) holds.push('category');
  if (input.reviewMode === 'all') holds.push('review');
  return holds;
}
