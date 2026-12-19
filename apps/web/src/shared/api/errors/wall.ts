/**
 * English for the 表白墙 routes' messages (/wall and /wall/moderation), member and moderator side alike. Every error
 * code the routes answer with is listed in WALL_ERROR_TEXT with its Chinese text and its English; the numbers come
 * from the same shared limits as the Chinese, so a changed limit changes both. ENGLISH keys the English by the
 * Chinese text, which is how errorMessage() finds it; ENGLISH_PATTERNS also catch the same sentences with another
 * number. wallEnglishFor() looks a code up directly, for screens that would rather not depend on the exact wording.
 * Owner: 表白墙. shared/api/errors.ts merges this file and is otherwise frozen.
 * 表白墙接口（/wall 与 /wall/moderation）提示的英文，成员端和管理端共用。接口可能返回的每个错误代码都列在 WALL_ERROR_TEXT 中，
 * 带有中文和英文；其中的数字与中文取自同样的共享上限，修改上限时两者一同改变。ENGLISH 以中文为键存放英文，errorMessage() 正是这样
 * 找到它的；ENGLISH_PATTERNS 还能匹配数字不同的同一句话。wallEnglishFor() 直接按代码查找，供不想依赖具体措辞的页面使用。
 * 维护者：表白墙。shared/api/errors.ts 合并本文件，此外不再改动。
 */
import {
  WALL_BUMP_DAYS,
  WALL_CATEGORIES,
  WALL_CATEGORY_LABELS,
  WALL_COMMENTS_PER_HOUR,
  WALL_COMMENT_MAX,
  WALL_DAILY_POSTS,
  WALL_DAILY_REPORTS,
  WALL_DAILY_REVEALS,
  WALL_DUPLICATE_DAYS,
  WALL_IMAGE_MAX_BYTES,
  WALL_MODERATION_REASON_MAX,
  WALL_PIN_MAX,
  WALL_POST_MAX,
  WALL_REPORT_NOTE_MAX,
  WALL_REVEAL_REASON_MIN,
  WALL_SEARCH_MAX,
  WALL_SEARCH_MIN,
  WALL_KINDS,
  WALL_TITLE_MAX,
  WALL_TO_MAX,
  wallDayDiff,
  wallFieldLabel,
  wallFieldsFor,
  type WallCategory,
  type WallDetailField,
  type WallKind,
  type WallLabel,
} from '@utmmsc/shared';
import type { EnglishPattern } from '../errors';

/** Whole megabytes in a wall image, as the messages say it. */
/** 表白墙图片大小上限的整兆字节数，与提示中的说法一致。 */
const IMAGE_MB = Math.round(WALL_IMAGE_MAX_BYTES / (1024 * 1024));

/**
 * Every code the wall routes answer with: the v1 codes, then the codes of build spec v2 section 3.9 (categories,
 * images, listings, search, moving), then the field checks of the API's domain/wall/input.ts. A code missing here
 * still shows the server's Chinese, never nothing.
 * wall_comment_too_long is that file's name for a comment over the limit; the route sends it as
 * wall_text_too_long with the comment's own text, which is why translation goes by text first.
 * 表白墙接口可能返回的每个代码：v1 的代码，然后是构建说明 v2 第 3.9 节的代码（分类、图片、信息类、搜索、移动），再是接口
 * domain/wall/input.ts 中的字段校验代码。不在这里的代码仍会显示服务器的中文，不会什么都不显示。
 * wall_comment_too_long 是该文件对超长评论的命名；接口以 wall_text_too_long 发送它，但带有评论自己的文字，所以翻译优先按文字进行。
 */
export const WALL_ERROR_CODES = [
  'wall_unavailable',
  'wall_muted',
  'wall_daily_limit',
  'wall_text_empty',
  'wall_text_too_long',
  'wall_to_too_long',
  'wall_theme_invalid',
  'wall_comment_contact',
  'wall_post_not_found',
  'wall_comment_not_found',
  'wall_not_published',
  'wall_report_own',
  'wall_report_limit',
  'wall_moderation_own',
  'wall_moderation_outranked',
  'wall_pin_limit',
  'wall_reveal_reason',
  'wall_reveal_limit',
  'wall_reveal_signed',
  'wall_forbidden',
  'wall_reply_invalid',
  'wall_mute_not_found',
  'wall_already_handled',
  'wall_client_id_conflict',
  'wall_invalid_cursor',
  'wall_invalid_query',
  'wall_invalid_body',
  'wall_comment_too_long',
  'wall_report_reason',
  'wall_note_too_long',
  'wall_reason_required',
  'wall_reason_too_long',
  'wall_mute_days_invalid',
  'wall_review_mode_invalid',
  'wall_category_invalid',
  'wall_kind_invalid',
  'wall_signed_only',
  'wall_title_required',
  'wall_title_too_long',
  'wall_details_invalid',
  'wall_media_too_many',
  'wall_media_invalid',
  'wall_upload_type',
  'wall_upload_too_large',
  'wall_upload_limit',
  'wall_listing_limit',
  'wall_duplicate',
  'wall_not_resolvable',
  'wall_not_bumpable',
  'wall_bump_early',
  'wall_not_likeable',
  'wall_comment_rate',
  'wall_search_query',
  'wall_move_identity',
  'wall_move_media',
] as const;

export type WallErrorCode = (typeof WALL_ERROR_CODES)[number];

/**
 * The Chinese of each code and its English. For most codes it is what the server sends, word for word. A few the
 * server words for the case at hand, with the category, a field or a time in it: wall_details_invalid (请填写月租,
 * 结束日期要晚于起租日期), wall_signed_only, wall_media_too_many, wall_listing_limit, wall_bump_early, wall_move_identity
 * and wall_move_media. ENGLISH_PATTERNS and the field texts below translate those sentences, and the text here is the
 * fallback when only the code is known. Where the same Chinese is also in the core map of shared/api/errors.ts
 * (没有权限执行此操作, 无法回复这条评论, 分页参数无效, 这条内容已经发过了, 请求格式错误), the English is the core's own,
 * since this map is merged after it and must not reword other features. The wall carries every kind of post now, so
 * a message that meant any post says 帖子, not 表白.
 * 每个代码的中文及其英文。大多数代码的中文与服务器发送的逐字一致。少数代码服务器会按具体情况措辞，带上分类、字段或时间：
 * wall_details_invalid（「请填写月租」「结束日期要晚于起租日期」）、wall_signed_only、wall_media_too_many、wall_listing_limit、
 * wall_bump_early、wall_move_identity 和 wall_move_media。这些句子由 ENGLISH_PATTERNS 和下面的字段提示翻译，这里的文字是只知道代码时的
 * 兜底。同样的中文也出现在 shared/api/errors.ts 的核心对照中时（没有权限执行此操作、无法回复这条评论、分页参数无效、这条内容已经发过了、
 * 请求格式错误），英文与核心对照完全相同，因为本对照在它之后合并，不能改变其他功能的英文。表白墙现在承载各种帖子，所以泛指帖子的提示说
 * 「帖子」而不是「表白」。
 */
export const WALL_ERROR_TEXT: Readonly<Record<WallErrorCode, { zh: string; en: string }>> = {
  wall_unavailable: { zh: '表白墙暂时不可用', en: "The campus wall isn't available right now. Try again later." },
  wall_muted: { zh: '你已被禁言，暂时不能发帖、评论或心动', en: "You've been muted and can't post, comment or like for now." },
  wall_daily_limit: { zh: `24 小时内最多发 ${WALL_DAILY_POSTS} 条帖子`, en: `You can post up to ${WALL_DAILY_POSTS} times in 24 hours.` },
  wall_text_empty: { zh: '写点什么吧', en: 'Write something first.' },
  wall_text_too_long: { zh: `帖子最多 ${WALL_POST_MAX} 字`, en: `Posts can be ${WALL_POST_MAX} characters at most.` },
  wall_to_too_long: { zh: `「致」最多 ${WALL_TO_MAX} 字`, en: `The "To" line can be ${WALL_TO_MAX} characters at most.` },
  wall_theme_invalid: { zh: '请选择卡片颜色', en: 'Choose a card colour.' },
  wall_comment_contact: {
    zh: '评论里不能留联系方式。实名帖可以点作者名字加好友。',
    en: "Comments can't include contact details. On a signed post, tap the author's name to add them as a friend.",
  },
  wall_post_not_found: { zh: '这条帖子不存在或已被隐藏', en: "This post doesn't exist or has been hidden." },
  wall_comment_not_found: { zh: '这条评论不存在或已被隐藏', en: "This comment doesn't exist or has been hidden." },
  wall_not_published: { zh: '这条帖子还没上墙', en: "This post isn't on the wall yet." },
  wall_report_own: { zh: '不能投诉自己的内容', en: "You can't report your own content." },
  wall_report_limit: { zh: `24 小时内最多投诉 ${WALL_DAILY_REPORTS} 次`, en: `You can report up to ${WALL_DAILY_REPORTS} times in 24 hours.` },
  wall_moderation_own: { zh: '不能处理自己的内容', en: "You can't moderate your own content." },
  wall_moderation_outranked: { zh: '不能处理职位不低于你的成员的内容', en: "You can't act on content from someone at or above your level." },
  wall_pin_limit: { zh: `最多置顶 ${WALL_PIN_MAX} 条`, en: `You can pin up to ${WALL_PIN_MAX} posts.` },
  wall_reveal_reason: { zh: `请写明查看作者的理由，至少 ${WALL_REVEAL_REASON_MIN} 个字`, en: `Write why you need to see the author, in at least ${WALL_REVEAL_REASON_MIN} characters.` },
  wall_reveal_limit: { zh: `24 小时内最多查看 ${WALL_DAILY_REVEALS} 次作者`, en: `You can reveal up to ${WALL_DAILY_REVEALS} authors in 24 hours.` },
  wall_reveal_signed: { zh: '实名内容无需查看作者', en: 'This is signed, so its author is already shown.' },
  wall_forbidden: { zh: '没有权限执行此操作', en: 'You do not have permission to do that.' },
  wall_reply_invalid: { zh: '无法回复这条评论', en: "You can't reply to this comment." },
  wall_mute_not_found: { zh: '这条禁言不存在', en: "This mute doesn't exist anymore." },
  wall_already_handled: { zh: '这条帖子已经处理过了，请刷新', en: 'Someone already handled this post. Refresh to see the latest.' },
  wall_client_id_conflict: { zh: '这条内容已经发过了', en: 'This was already sent.' },
  wall_invalid_cursor: { zh: '分页参数无效', en: 'The page link is not valid.' },
  wall_invalid_query: { zh: '请求参数无效', en: 'The request was not valid.' },
  wall_invalid_body: { zh: '请求格式错误', en: 'The request was not valid.' },
  wall_comment_too_long: { zh: `评论最多 ${WALL_COMMENT_MAX} 字`, en: `Comments can be ${WALL_COMMENT_MAX} characters at most.` },
  wall_report_reason: { zh: '请选择投诉原因', en: 'Choose a reason for the report.' },
  wall_note_too_long: { zh: `补充说明最多 ${WALL_REPORT_NOTE_MAX} 字`, en: `The note can be ${WALL_REPORT_NOTE_MAX} characters at most.` },
  wall_reason_required: { zh: '请填写原因', en: 'Write a reason.' },
  wall_reason_too_long: { zh: `原因最多 ${WALL_MODERATION_REASON_MAX} 字`, en: `The reason can be ${WALL_MODERATION_REASON_MAX} characters at most.` },
  wall_mute_days_invalid: { zh: '请选择禁言时长', en: 'Choose how long the mute lasts.' },
  wall_review_mode_invalid: { zh: '请选择是否开启发布前审核', en: 'Choose whether posts are reviewed before they go up.' },
  wall_category_invalid: { zh: '请选择分类', en: 'Choose a category.' },
  wall_kind_invalid: { zh: '请选择帖子类型', en: 'Choose what kind of post this is.' },
  wall_signed_only: { zh: '这个分类需要实名发布', en: 'Posts in this category must be signed.' },
  wall_title_required: { zh: '请填写标题', en: 'Add a title.' },
  wall_title_too_long: { zh: `标题最多 ${WALL_TITLE_MAX} 字`, en: `Titles can be ${WALL_TITLE_MAX} characters at most.` },
  wall_details_invalid: { zh: '帖子信息填写不正确', en: 'Check the details of the post.' },
  wall_media_too_many: { zh: '图片太多了', en: 'Too many photos for this category.' },
  wall_media_invalid: { zh: '图片无效，请重新上传', en: "A photo couldn't be used. Upload it again." },
  wall_upload_type: { zh: '只能上传 JPEG 图片', en: 'Only JPEG images can be uploaded.' },
  wall_upload_too_large: { zh: `图片不能超过 ${IMAGE_MB}MB`, en: `Images can be ${IMAGE_MB} MB at most.` },
  wall_upload_limit: { zh: '今天上传的图片太多了，明天再试吧', en: "You've uploaded too many photos today. Try again tomorrow." },
  wall_listing_limit: {
    zh: '进行中的帖子太多了，先把已经结束的标记一下或删掉吧',
    en: 'You have too many open posts here. Mark or delete the ones that are over first.',
  },
  wall_duplicate: { zh: `${WALL_DUPLICATE_DAYS} 天内已经发过一样的内容了`, en: `You already posted the same thing in the last ${WALL_DUPLICATE_DAYS} days.` },
  wall_not_resolvable: { zh: '这条帖子不能标记', en: "This post can't be marked." },
  wall_not_bumpable: { zh: '这条帖子不能擦亮', en: "This post can't be bumped." },
  wall_bump_early: { zh: `每 ${WALL_BUMP_DAYS} 天只能擦亮一次`, en: `You can bump a post once every ${WALL_BUMP_DAYS} days.` },
  wall_not_likeable: { zh: '这类帖子没有心动', en: "Posts like this can't be liked." },
  wall_comment_rate: {
    zh: `一小时内最多评论 ${WALL_COMMENTS_PER_HOUR} 条，休息一下吧`,
    en: `You can comment up to ${WALL_COMMENTS_PER_HOUR} times an hour. Take a short break.`,
  },
  wall_search_query: { zh: `搜索词需要 ${WALL_SEARCH_MIN} 到 ${WALL_SEARCH_MAX} 个字`, en: `Search for ${WALL_SEARCH_MIN} to ${WALL_SEARCH_MAX} characters.` },
  wall_move_identity: { zh: '匿名帖不能移到需要实名的分类', en: "An anonymous post can't move to a category where posts must be signed." },
  wall_move_media: { zh: '这条帖子的图片太多，不能移到这个分类', en: 'This post has more photos than that category allows.' },
};

/**
 * Field names as a server before v2 named them in a refusal (租金填写不正确, 请填写人数), and in English. A v2 server names
 * a field the way its composer row does (wallFieldLabel); these stay so an older server's text still has English,
 * and they name a field when the category and kind are not known.
 * v2 之前的服务器在拒绝提示中对字段的称呼（「租金填写不正确」「请填写人数」）及其英文。v2 服务器按发帖页那一行的标签称呼字段
 * （wallFieldLabel）；保留这些称呼，旧服务器的提示仍有英文，不知道分类和小类时也用它们称呼字段。
 */
export const WALL_DETAIL_FIELD_TEXT: Readonly<Record<WallDetailField | 'details', { zh: string; en: string }>> = {
  course: { zh: '课程代码', en: 'Course code' },
  price: { zh: '价格', en: 'Price' },
  area: { zh: '区域', en: 'Area' },
  place: { zh: '地点', en: 'Place' },
  date: { zh: '日期', en: 'Date' },
  time: { zh: '时间', en: 'Time' },
  handedTo: { zh: '交到哪里', en: 'Handed in at' },
  spots: { zh: '人数', en: 'Number of people' },
  rent: { zh: '租金', en: 'Rent' },
  start: { zh: '起租日期', en: 'Move-in date' },
  end: { zh: '结束日期', en: 'End date' },
  room: { zh: '房型', en: 'Room type' },
  details: { zh: '帖子信息', en: 'Post details' },
};

/**
 * Every field name a refusal can carry: each label wallFieldLabel gives for a field some category and kind has, then
 * the older names above. Built from the shared tables, so a new label is translated without a change here.
 * 拒绝提示中可能出现的每个字段名：先是 wallFieldLabel 为各分类、小类实际拥有的字段给出的标签，再是上面的旧称呼。由共享表格生成，
 * 新增的标签无需修改这里就有英文。
 */
export const WALL_FIELD_NAMES: readonly WallLabel[] = (() => {
  const names = new Map<string, WallLabel>();
  for (const category of WALL_CATEGORIES) {
    for (const kind of WALL_KINDS[category] as readonly WallKind[]) {
      for (const { field } of wallFieldsFor(category, kind)) {
        const label = wallFieldLabel(category, kind, field);
        if (!names.has(label.zh)) names.set(label.zh, label);
      }
    }
  }
  for (const text of Object.values(WALL_DETAIL_FIELD_TEXT)) if (!names.has(text.zh)) names.set(text.zh, text);
  return [...names.values()];
})();

/**
 * Field names that do not read well after "the" in English, as a phrase that does: Fill in where you found it.
 * 英文中放在 the 后面读起来不自然的字段名，改用读得通的短语：Fill in where you found it.
 */
const ENGLISH_FIELD_PHRASE: Readonly<Record<string, string>> = {
  'Where found': 'where you found it',
  'Where lost': 'where you lost it',
  'Handed in at': 'where you handed it in',
  'People wanted': 'how many people you need',
};

/** A field name as the object of Fill in / Check: the price, where you found it. */
/** 作为 Fill in / Check 宾语的字段名：the price、where you found it。 */
function englishField(en: string): string {
  return ENGLISH_FIELD_PHRASE[en] ?? `the ${en.toLowerCase()}`;
}

/** The refusal of an end date that is a real date but not after the move-in date, as the API words it. */
/** 结束日期是有效日期、却不晚于起租日期时的拒绝提示，与接口的措辞相同。 */
export const WALL_END_BEFORE_START_TEXT: { zh: string; en: string } = { zh: '结束日期要晚于起租日期', en: 'The end date must be after the move-in date.' };

/** Where a field is refused: the post's category and kind, and the details as sent, for the end-before-start case. */
/** 字段被拒绝的位置：帖子的分类和小类，以及发送的信息（用于判断结束日期是否早于起租日期）。 */
export interface WallFieldErrorAt {
  category: WallCategory;
  kind: WallKind;
  details?: Readonly<Record<string, unknown>> | null;
}

/** A real YYYY-MM-DD date. */
/** 真实存在的 YYYY-MM-DD 日期。 */
function calendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}

/**
 * The refusal of one field, the way the API says it: 月租填写不正确 for a bad value, 请填写月租 when a required field was
 * left out (`missing`), and 结束日期要晚于起租日期 for an end date that is real but not after the start. With `at`, the
 * field is named as its composer row is (wallFieldLabel: 预算 when buying, 丢失地点 on a lost item); without it, by the
 * older names above.
 * 某个字段的拒绝提示，与接口的说法一致：取值不对时为「月租填写不正确」，必填字段没有填写（`missing`）时为「请填写月租」，结束日期是有效
 * 日期却不晚于起租日期时为「结束日期要晚于起租日期」。提供 `at` 时，字段名与发帖页那一行的标签相同（wallFieldLabel：收东西时为「预算」，
 * 失物为「丢失地点」）；不提供时使用上面的旧称呼。
 */
export function wallFieldErrorText(field: WallDetailField | 'details', missing = false, at?: WallFieldErrorAt): { zh: string; en: string } {
  if (field === 'end' && at?.details) {
    const { start, end } = at.details;
    if (calendarDate(start) && calendarDate(end) && wallDayDiff(start, end) < 1) return WALL_END_BEFORE_START_TEXT;
  }
  const name = field === 'details' || !at ? WALL_DETAIL_FIELD_TEXT[field] : wallFieldLabel(at.category, at.kind, field);
  if (missing && field !== 'details') return { zh: `请填写${name.zh}`, en: `Fill in ${englishField(name.en)}.` };
  return { zh: `${name.zh}填写不正确`, en: `Check ${englishField(name.en)}.` };
}

/** A field name of a refusal, as the object of an English sentence. */
/** 拒绝提示中的字段名，作为英文句子的宾语。 */
function fieldEnglish(zh: string): string {
  const name = WALL_FIELD_NAMES.find((label) => label.zh === zh);
  return name ? englishField(name.en) : 'the details';
}

/** A category chip of a refusal (二手帖…), in English. */
/** 拒绝提示中的分类名（「二手帖……」）对应的英文。 */
function chipEnglish(zh: string): string {
  for (const label of Object.values(WALL_CATEGORY_LABELS)) if (label.chip.zh === zh) return label.chip.en;
  return 'These';
}

/** The field names and chips as regex alternatives, so a pattern only matches a wall refusal. */
/** 字段名和分类名组成的正则备选项，模式因此只匹配表白墙的拒绝提示。 */
const FIELDS = WALL_FIELD_NAMES.map((label) => label.zh.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
const CHIPS = Object.values(WALL_CATEGORY_LABELS)
  .map((label) => label.chip.zh)
  .join('|');

/**
 * What v1 of the wall said, word for word, where v2 rewords it: a server not yet updated still gets English.
 * 表白墙 v1 的原话（逐字一致），v2 已改写：尚未更新的服务器发来的提示仍有英文。
 */
const V1_TEXT: Readonly<Record<string, WallErrorCode>> = {
  '你已被禁言，暂时不能发表白、评论或心动': 'wall_muted',
  '评论里不能留联系方式，可以直接私信对方': 'wall_comment_contact',
  '这条表白不存在或已被隐藏': 'wall_post_not_found',
  '这条表白还没上墙': 'wall_not_published',
  '这条表白已经处理过了，请刷新': 'wall_already_handled',
  '实名评论无需查看作者': 'wall_reveal_signed',
};

/** Exact server text to its English. */
/** 服务端原文到英文的对照。 */
export const ENGLISH: Readonly<Record<string, string>> = Object.fromEntries([
  ...Object.entries(V1_TEXT).map(([zh, code]) => [zh, WALL_ERROR_TEXT[code].en]),
  ...WALL_FIELD_NAMES.flatMap((name) => [
    [`${name.zh}填写不正确`, `Check ${englishField(name.en)}.`],
    [`请填写${name.zh}`, `Fill in ${englishField(name.en)}.`],
  ]),
  [WALL_END_BEFORE_START_TEXT.zh, WALL_END_BEFORE_START_TEXT.en],
  ...(Object.keys(WALL_ERROR_TEXT) as WallErrorCode[]).map((code) => [WALL_ERROR_TEXT[code].zh, WALL_ERROR_TEXT[code].en]),
]);

const count = (m: RegExpMatchArray) => m[1] ?? '';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** 12月25日 14:30 of a server message, in English (Dec 25, 14:30). */
/** 服务器提示中的「12月25日 14:30」对应的英文（Dec 25, 14:30）。 */
function englishTime(month: string, day: string, time: string): string {
  return `${MONTHS[Number(month) - 1] ?? month} ${Number(day)}, ${time}`;
}

/**
 * The same sentences with another number, said with 最多 or 不能超过, with 表白 where v1 said it, or with 「致」
 * written without its brackets. 评论不能超过 N 字, 补充说明不能超过 N 字 and 原因不能超过 N 字 are already matched by the
 * core patterns. Every pattern is anchored, so it never catches another feature's message.
 * 数字不同、用「最多」或「不能超过」表述、沿用 v1「表白」说法的同一句话，或「致」不带括号的写法。「评论不能超过 N 字」「补充说明不能超过 N 字」
 * 「原因不能超过 N 字」已由核心模式匹配。每个模式都有首尾锚定，因此不会匹配其他功能的提示。
 */
export const ENGLISH_PATTERNS: readonly EnglishPattern[] = [
  [/^24 ?小时内最多发 ?(\d+) ?条(?:表白|帖子)?$/, (m) => `You can post up to ${count(m)} times in 24 hours.`],
  [/^(?:表白|帖子)(?:最多|不能超过) ?(\d+) ?个?字$/, (m) => `Posts can be ${count(m)} characters at most.`],
  [/^评论最多 ?(\d+) ?个?字$/, (m) => `Comments can be ${count(m)} characters at most.`],
  [/^[「“"]?致[」”"]?(?:最多|不能超过) ?(\d+) ?个?字$/, (m) => `The "To" line can be ${count(m)} characters at most.`],
  [/^标题(?:最多|不能超过) ?(\d+) ?个?字$/, (m) => `Titles can be ${count(m)} characters at most.`],
  [/^最多置顶 ?(\d+) ?条(?:表白|帖子)?$/, (m) => `You can pin up to ${count(m)} posts.`],
  [/^24 ?小时内最多投诉 ?(\d+) ?次$/, (m) => `You can report up to ${count(m)} times in 24 hours.`],
  [/^24 ?小时内最多查看 ?(\d+) ?次作者$/, (m) => `You can reveal up to ${count(m)} authors in 24 hours.`],
  [/^请写明(?:查看作者的)?理由，至少 ?(\d+) ?个?字$/, (m) => `Write why you need to see the author, in at least ${count(m)} characters.`],
  [/^补充说明最多 ?(\d+) ?个?字$/, (m) => `The note can be ${count(m)} characters at most.`],
  [/^(?:原因|理由)最多 ?(\d+) ?个?字$/, (m) => `The reason can be ${count(m)} characters at most.`],
  [/^理由不能超过 ?(\d+) ?个?字$/, (m) => `The reason can be ${count(m)} characters at most.`],
  [/^(?:1 ?|一)?小时内最多评论 ?(\d+) ?条(?:，休息一下吧)?$/, (m) => `You can comment up to ${count(m)} times an hour. Take a short break.`],
  [/^图片不能超过 ?(\d+) ?MB$/, (m) => `Images can be ${count(m)} MB at most.`],
  [/^(\d+) ?天后(?:才)?(?:可以|能)(?:再)?擦亮$/, (m) => `You can bump it again in ${count(m)} days.`],
  [/^每 ?(\d+) ?天(?:只能|可以)擦亮一次$/, (m) => `You can bump a post once every ${count(m)} days.`],
  [
    /^每 ?(\d+) ?天只能擦亮一次，(\d{1,2})月(\d{1,2})日 (\d{1,2}:\d{2}) ?之后可以再擦亮$/,
    (m) => `You can bump a post once every ${count(m)} days. Bump it again after ${englishTime(m[2] ?? '', m[3] ?? '', m[4] ?? '')}.`,
  ],
  [/^(\d+) ?天内已经发过一样的内容了$/, (m) => `You already posted the same thing in the last ${count(m)} days.`],
  [/^搜索词需要 ?(\d+) ?到 ?(\d+) ?个?字$/, (m) => `Search for ${m[1] ?? ''} to ${m[2] ?? ''} characters.`],
  [new RegExp(`^(${CHIPS})帖需要实名发布，方便大家联系你$`), (m) => `${chipEnglish(m[1] ?? '')} posts must be signed so people can reach you.`],
  [new RegExp(`^(${CHIPS})帖不能带图片$`), (m) => `${chipEnglish(m[1] ?? '')} posts can't have photos.`],
  [
    new RegExp(`^(${CHIPS})帖最多同时进行 ?(\\d+) ?条，先把已经结束的标记一下或删掉吧$`),
    (m) => `${chipEnglish(m[1] ?? '')} posts: up to ${m[2] ?? ''} can be open at once. Mark or delete the ones that are over first.`,
  ],
  [new RegExp(`^(${CHIPS})帖最多 ?(\\d+) ?张图片$`), (m) => `${chipEnglish(m[1] ?? '')} posts can have at most ${m[2] ?? ''} photos.`],
  [new RegExp(`^(${CHIPS})帖需要实名，匿名帖不能移过去$`), (m) => `${chipEnglish(m[1] ?? '')} posts must be signed, so an anonymous post can't move there.`],
  [new RegExp(`^(${CHIPS})帖不能带图片，这条帖子不能移过去$`), (m) => `${chipEnglish(m[1] ?? '')} posts can't have photos, so this post can't move there.`],
  [
    new RegExp(`^(${CHIPS})帖最多 ?(\\d+) ?张图片，这条帖子不能移过去$`),
    (m) => `${chipEnglish(m[1] ?? '')} posts can have at most ${m[2] ?? ''} photos, so this post can't move there.`,
  ],
  [new RegExp(`^(${FIELDS})填写不正确$`), (m) => `Check ${fieldEnglish(m[1] ?? '')}.`],
  [new RegExp(`^请填写(${FIELDS})$`), (m) => `Fill in ${fieldEnglish(m[1] ?? '')}.`],
];

/**
 * The English of a wall error code, or null for a code that is not a wall one. Used only when the server's text
 * itself has no English (a reworded message), since wall_text_too_long covers both posts and comments.
 * 表白墙错误代码的英文；不是表白墙的代码时为 null。只在服务器的文字本身没有英文时使用（措辞改过的提示），
 * 因为 wall_text_too_long 同时用于帖子和评论。
 */
export function wallEnglishFor(code: string): string | null {
  return Object.prototype.hasOwnProperty.call(WALL_ERROR_TEXT, code) ? WALL_ERROR_TEXT[code as WallErrorCode].en : null;
}
