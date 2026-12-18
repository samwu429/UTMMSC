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
  WALL_COMMENT_MAX,
  WALL_DAILY_POSTS,
  WALL_DAILY_REPORTS,
  WALL_DAILY_REVEALS,
  WALL_MODERATION_REASON_MAX,
  WALL_PIN_MAX,
  WALL_POST_MAX,
  WALL_REPORT_NOTE_MAX,
  WALL_REVEAL_REASON_MIN,
  WALL_TO_MAX,
} from '@utmmsc/shared';
import type { EnglishPattern } from '../errors';

/**
 * Every code the wall routes answer with: build spec section 6, then the codes the routes added
 * (apps/api/src/http/routes/wall/common.ts), then the field checks of the API's domain/wall/input.ts. A code missing
 * here still shows the server's Chinese, never nothing.
 * wall_comment_too_long is that file's name for a comment over the limit; the route sends it as
 * wall_text_too_long with the comment's own text, which is why translation goes by text first.
 * 表白墙接口可能返回的每个代码：构建说明第 6 节中的代码，然后是接口新增的代码（apps/api/src/http/routes/wall/common.ts），
 * 再是接口 domain/wall/input.ts 中的字段校验代码。不在这里的代码仍会显示服务器的中文，不会什么都不显示。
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
] as const;

export type WallErrorCode = (typeof WALL_ERROR_CODES)[number];

/**
 * The Chinese the server sends for each code, word for word, and its English. Where the same Chinese is also in
 * the core map of shared/api/errors.ts (没有权限执行此操作, 无法回复这条评论, 分页参数无效, 这条内容已经发过了,
 * 请求格式错误), the English is the core's own, since this map is merged after it and must not reword other features.
 * 服务器为每个代码发送的中文（逐字一致），以及对应的英文。同样的中文也出现在 shared/api/errors.ts 的核心对照中时（没有权限执行此操作、
 * 无法回复这条评论、分页参数无效、这条内容已经发过了、请求格式错误），英文与核心对照完全相同，因为本对照在它之后合并，不能改变其他功能的英文。
 */
export const WALL_ERROR_TEXT: Readonly<Record<WallErrorCode, { zh: string; en: string }>> = {
  wall_unavailable: { zh: '表白墙暂时不可用', en: "The confession wall isn't available right now. Try again later." },
  wall_muted: { zh: '你已被禁言，暂时不能发表白、评论或心动', en: "You've been muted and can't post, comment or like for now." },
  wall_daily_limit: { zh: `24 小时内最多发 ${WALL_DAILY_POSTS} 条表白`, en: `You can post up to ${WALL_DAILY_POSTS} confessions in 24 hours.` },
  wall_text_empty: { zh: '写点什么吧', en: 'Write something first.' },
  wall_text_too_long: { zh: `表白最多 ${WALL_POST_MAX} 字`, en: `Confessions can be ${WALL_POST_MAX} characters at most.` },
  wall_to_too_long: { zh: `「致」最多 ${WALL_TO_MAX} 字`, en: `The "To" line can be ${WALL_TO_MAX} characters at most.` },
  wall_theme_invalid: { zh: '请选择卡片颜色', en: 'Choose a card colour.' },
  wall_comment_contact: { zh: '评论里不能留联系方式，可以直接私信对方', en: "Comments can't include contact details. Message them directly instead." },
  wall_post_not_found: { zh: '这条表白不存在或已被隐藏', en: "This confession doesn't exist or has been hidden." },
  wall_comment_not_found: { zh: '这条评论不存在或已被隐藏', en: "This comment doesn't exist or has been hidden." },
  wall_not_published: { zh: '这条表白还没上墙', en: "This confession isn't on the wall yet." },
  wall_report_own: { zh: '不能投诉自己的内容', en: "You can't report your own content." },
  wall_report_limit: { zh: `24 小时内最多投诉 ${WALL_DAILY_REPORTS} 次`, en: `You can report up to ${WALL_DAILY_REPORTS} times in 24 hours.` },
  wall_moderation_own: { zh: '不能处理自己的内容', en: "You can't moderate your own content." },
  wall_moderation_outranked: { zh: '不能处理职位不低于你的成员的内容', en: "You can't act on content from someone at or above your level." },
  wall_pin_limit: { zh: `最多置顶 ${WALL_PIN_MAX} 条`, en: `You can pin up to ${WALL_PIN_MAX} confessions.` },
  wall_reveal_reason: { zh: `请写明查看作者的理由，至少 ${WALL_REVEAL_REASON_MIN} 个字`, en: `Write why you need to see the author, in at least ${WALL_REVEAL_REASON_MIN} characters.` },
  wall_reveal_limit: { zh: `24 小时内最多查看 ${WALL_DAILY_REVEALS} 次作者`, en: `You can reveal up to ${WALL_DAILY_REVEALS} authors in 24 hours.` },
  wall_reveal_signed: { zh: '实名评论无需查看作者', en: 'This comment is signed, so its author is already shown.' },
  wall_forbidden: { zh: '没有权限执行此操作', en: 'You do not have permission to do that.' },
  wall_reply_invalid: { zh: '无法回复这条评论', en: "You can't reply to this comment." },
  wall_mute_not_found: { zh: '这条禁言不存在', en: "This mute doesn't exist anymore." },
  wall_already_handled: { zh: '这条表白已经处理过了，请刷新', en: 'Someone already handled this confession. Refresh to see the latest.' },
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
};

/** Exact server text to its English. */
/** 服务端原文到英文的对照。 */
export const ENGLISH: Readonly<Record<string, string>> = Object.fromEntries(
  (Object.keys(WALL_ERROR_TEXT) as WallErrorCode[]).map((code) => [WALL_ERROR_TEXT[code].zh, WALL_ERROR_TEXT[code].en]),
);

const count = (m: RegExpMatchArray) => m[1] ?? '';

/**
 * The same sentences with another number, said with 最多 or 不能超过, or with 「致」 written without its brackets.
 * 评论不能超过 N 字, 补充说明不能超过 N 字 and 原因不能超过 N 字 are already matched by the core patterns.
 * 数字不同、用「最多」或「不能超过」表述的同一句话，或「致」不带括号的写法。「评论不能超过 N 字」「补充说明不能超过 N 字」
 * 「原因不能超过 N 字」已由核心模式匹配。
 */
export const ENGLISH_PATTERNS: readonly EnglishPattern[] = [
  [/^24 ?小时内最多发 ?(\d+) ?条表白$/, (m) => `You can post up to ${count(m)} confessions in 24 hours.`],
  [/^表白(?:最多|不能超过) ?(\d+) ?个?字$/, (m) => `Confessions can be ${count(m)} characters at most.`],
  [/^评论最多 ?(\d+) ?个?字$/, (m) => `Comments can be ${count(m)} characters at most.`],
  [/^[「“"]?致[」”"]?(?:最多|不能超过) ?(\d+) ?个?字$/, (m) => `The "To" line can be ${count(m)} characters at most.`],
  [/^最多置顶 ?(\d+) ?条(?:表白)?$/, (m) => `You can pin up to ${count(m)} confessions.`],
  [/^24 ?小时内最多投诉 ?(\d+) ?次$/, (m) => `You can report up to ${count(m)} times in 24 hours.`],
  [/^24 ?小时内最多查看 ?(\d+) ?次作者$/, (m) => `You can reveal up to ${count(m)} authors in 24 hours.`],
  [/^请写明(?:查看作者的)?理由，至少 ?(\d+) ?个?字$/, (m) => `Write why you need to see the author, in at least ${count(m)} characters.`],
  [/^补充说明最多 ?(\d+) ?个?字$/, (m) => `The note can be ${count(m)} characters at most.`],
  [/^(?:原因|理由)最多 ?(\d+) ?个?字$/, (m) => `The reason can be ${count(m)} characters at most.`],
  [/^理由不能超过 ?(\d+) ?个?字$/, (m) => `The reason can be ${count(m)} characters at most.`],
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
