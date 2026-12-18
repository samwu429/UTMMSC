import {
  findWallContacts,
  isMomentClientId,
  normalizeWallText,
  WALL_COMMENT_MAX,
  WALL_MODERATION_REASON_MAX,
  WALL_MUTE_DAYS,
  WALL_POST_MAX,
  WALL_REPORT_NOTE_MAX,
  WALL_REPORT_REASONS,
  WALL_REVEAL_REASON_MIN,
  WALL_REVIEW_MODES,
  WALL_THEMES,
  WALL_TO_MAX,
  wallTextLength,
  type WallMuteDays,
  type WallReportReason,
  type WallReviewMode,
  type WallTargetType,
  type WallTheme,
} from '@utmmsc/shared';

/**
 * What each refusal says, by the code the route sends. The texts are Chinese; the web app adds the English in
 * shared/api/errors/wall.ts. No text names anyone, so a refusal can never hint at who wrote something.
 * 每种拒绝的提示文字，按接口发送的错误码排列。文字为中文；网页端在 shared/api/errors/wall.ts 中补上英文。
 * 提示中不提及任何人，因此拒绝从不会暗示内容是谁写的。
 */
export const WALL_INPUT_MESSAGES = {
  /** A field of the wrong type or an unreadable id; the same text as readJson's invalid_json. */
  /** 字段类型不对或 id 无法读取；与 readJson 的 invalid_json 文字相同。 */
  wall_invalid_body: '请求格式错误',
  wall_text_empty: '写点什么吧',
  wall_text_too_long: `表白最多 ${WALL_POST_MAX} 字`,
  wall_comment_too_long: `评论最多 ${WALL_COMMENT_MAX} 字`,
  wall_to_too_long: `「致」最多 ${WALL_TO_MAX} 字`,
  wall_theme_invalid: '请选择卡片颜色',
  wall_comment_contact: '评论里不能留联系方式，可以直接私信对方',
  wall_report_reason: '请选择投诉原因',
  wall_note_too_long: `补充说明最多 ${WALL_REPORT_NOTE_MAX} 字`,
  wall_reason_required: '请填写原因',
  wall_reason_too_long: `原因最多 ${WALL_MODERATION_REASON_MAX} 字`,
  wall_mute_days_invalid: '请选择禁言时长',
  wall_reveal_reason: `请写明查看作者的理由，至少 ${WALL_REVEAL_REASON_MIN} 个字`,
  wall_review_mode_invalid: '请选择是否开启发布前审核',
} as const;

export type WallInputErrorCode = keyof typeof WALL_INPUT_MESSAGES;

/**
 * The code the route sends for each refusal. A comment that is too long answers wall_text_too_long like a post,
 * with its own text.
 * 每种拒绝在接口中使用的错误码。过长的评论与帖子一样返回 wall_text_too_long，但提示文字不同。
 */
export function wallInputCode(code: WallInputErrorCode): string {
  return code === 'wall_comment_too_long' ? 'wall_text_too_long' : code;
}

/**
 * A refused request body. Domain code does not know HTTP, so routes turn this into a 400 with
 * wallInputCode(error.code) and error.message.
 * 被拒绝的请求体。领域代码不涉及 HTTP，接口把它转换成错误码为 wallInputCode(error.code)、文字为 error.message 的 400。
 */
export class WallInputError extends Error {
  constructor(public readonly code: WallInputErrorCode) {
    super(WALL_INPUT_MESSAGES[code]);
  }
}

/** A confession ready to store. hold says whether it must wait for a moderator because of contact details. */
/** 可以保存的表白。hold 表示是否因含有联系方式而需要等待管理员审核。 */
export interface CreateWallPostInput {
  clientId: string;
  body: string;
  to: string | null;
  theme: WallTheme;
  /** findWallContacts found contact details in the body or the 致 line. */
  /** findWallContacts 在正文或「致」一行中发现了联系方式。 */
  hasContact: boolean;
}

export interface CreateWallCommentInput {
  clientId: string;
  body: string;
  /** As the member chose; the route forces true on the member's own post. */
  /** 成员的选择；在成员自己的帖子下接口会强制为 true。 */
  anonymous: boolean;
  replyToCommentId: string | null;
}

export interface WallTargetInput {
  targetType: WallTargetType;
  targetId: string;
}

export interface WallReportInput extends WallTargetInput {
  reason: WallReportReason;
  note: string | null;
}

export interface WallMuteInput extends WallTargetInput {
  days: WallMuteDays;
  reason: string;
}

export interface WallRevealInput extends WallTargetInput {
  reason: string;
}

/** Longest id a body may name; stored ids are far shorter. */
/** 请求体中 id 的最大长度；已保存的 id 远比这短。 */
const ROW_ID_MAX = 100;

function absent(value: unknown): boolean {
  return value === undefined || value === null;
}

function optionalText(value: unknown): string {
  if (absent(value)) return '';
  if (typeof value !== 'string') throw new WallInputError('wall_invalid_body');
  return value;
}

function readClientId(value: unknown): string {
  if (!isMomentClientId(value)) throw new WallInputError('wall_invalid_body');
  return value;
}

/** A row id named by a body or a path: a non-empty string of at most ROW_ID_MAX characters. */
/** 请求体或路径中给出的行 id：不为空且最多 ROW_ID_MAX 个字符的字符串。 */
export function readWallRowId(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > ROW_ID_MAX) throw new WallInputError('wall_invalid_body');
  return value;
}

function readTarget(body: Record<string, unknown>): WallTargetInput {
  const targetType = body.targetType;
  if (targetType !== 'post' && targetType !== 'comment') throw new WallInputError('wall_invalid_body');
  return { targetType, targetId: readWallRowId(body.targetId) };
}

/** The 致 line: one line, spaces folded, empty means none. */
/** 「致」一行：单行，连续空白合并为一个空格，为空表示没有。 */
function readToLine(value: unknown): string | null {
  const to = normalizeWallText(optionalText(value)).replace(/\s+/gu, ' ').trim();
  if (!to) return null;
  if (wallTextLength(to) > WALL_TO_MAX) throw new WallInputError('wall_to_too_long');
  return to;
}

/**
 * POST /wall/posts. The body goes through normalizeWallText and must be 1..WALL_POST_MAX code points; the 致 line
 * is optional, one line, at most WALL_TO_MAX; theme must be one of WALL_THEMES. Contact details anywhere in the
 * text are not refused here: the post is held for a moderator instead.
 * POST /wall/posts。正文经 normalizeWallText 处理，须为 1..WALL_POST_MAX 个码点；「致」一行可选，单行，最多 WALL_TO_MAX 个码点；
 * theme 须在 WALL_THEMES 中。文字中的联系方式不会在这里被拒绝，而是让帖子等待管理员审核。
 */
export function readCreateWallPost(body: Record<string, unknown>): CreateWallPostInput {
  const clientId = readClientId(body.clientId);
  const text = normalizeWallText(optionalText(body.body));
  if (!text) throw new WallInputError('wall_text_empty');
  if (wallTextLength(text) > WALL_POST_MAX) throw new WallInputError('wall_text_too_long');
  const to = readToLine(body.to);
  const theme = body.theme;
  if (typeof theme !== 'string' || !(WALL_THEMES as readonly string[]).includes(theme)) throw new WallInputError('wall_theme_invalid');
  const hasContact = findWallContacts(to ? `${to}\n${text}` : text).length > 0;
  return { clientId, body: text, to, theme: theme as WallTheme, hasContact };
}

/**
 * POST /wall/posts/:id/comments. The body goes through normalizeWallText and must be 1..WALL_COMMENT_MAX code
 * points without contact details (members can message each other instead); anonymous is a boolean.
 * POST /wall/posts/:id/comments。正文经 normalizeWallText 处理，须为 1..WALL_COMMENT_MAX 个码点且不含联系方式
 * （成员之间可以直接私信）；anonymous 为布尔值。
 */
export function readCreateWallComment(body: Record<string, unknown>): CreateWallCommentInput {
  const clientId = readClientId(body.clientId);
  const text = normalizeWallText(optionalText(body.body));
  if (!text) throw new WallInputError('wall_text_empty');
  if (wallTextLength(text) > WALL_COMMENT_MAX) throw new WallInputError('wall_comment_too_long');
  if (findWallContacts(text).length > 0) throw new WallInputError('wall_comment_contact');
  if (typeof body.anonymous !== 'boolean') throw new WallInputError('wall_invalid_body');
  const replyToCommentId = absent(body.replyToCommentId) ? null : readWallRowId(body.replyToCommentId);
  return { clientId, body: text, anonymous: body.anonymous, replyToCommentId };
}

/** POST /wall/posts/:id/like: the boolean liked, the state the member wants. */
/** POST /wall/posts/:id/like：布尔值 liked，即成员想要的状态。 */
export function readWallLike(body: Record<string, unknown>): boolean {
  if (typeof body.liked !== 'boolean') throw new WallInputError('wall_invalid_body');
  return body.liked;
}

/** POST /wall/reports: a target, a reason in WALL_REPORT_REASONS and an optional note of at most WALL_REPORT_NOTE_MAX. */
/** POST /wall/reports：目标、WALL_REPORT_REASONS 中的原因，以及最多 WALL_REPORT_NOTE_MAX 个字的可选补充说明。 */
export function readWallReport(body: Record<string, unknown>): WallReportInput {
  const target = readTarget(body);
  const reason = body.reason;
  if (typeof reason !== 'string' || !(WALL_REPORT_REASONS as readonly string[]).includes(reason)) throw new WallInputError('wall_report_reason');
  const note = normalizeWallText(optionalText(body.note));
  if (wallTextLength(note) > WALL_REPORT_NOTE_MAX) throw new WallInputError('wall_note_too_long');
  return { ...target, reason: reason as WallReportReason, note: note || null };
}

/** One line, folded, at most WALL_MODERATION_REASON_MAX code points; empty is ''. */
/** 单行，连续空白合并，最多 WALL_MODERATION_REASON_MAX 个码点；为空时为 ''。 */
function readReasonLine(value: unknown): string {
  const reason = normalizeWallText(optionalText(value)).replace(/\s+/gu, ' ').trim();
  if (wallTextLength(reason) > WALL_MODERATION_REASON_MAX) throw new WallInputError('wall_reason_too_long');
  return reason;
}

/** WallModerationBody: an optional reason, null when empty. */
/** WallModerationBody：可选的理由，为空时为 null。 */
export function readWallModeration(body: Record<string, unknown>): string | null {
  return readReasonLine(body.reason) || null;
}

/** WallMuteBody: a target, days in WALL_MUTE_DAYS (null until lifted) and a required reason. */
/** WallMuteBody：目标、WALL_MUTE_DAYS 中的天数（null 表示直到解除）和必填的理由。 */
export function readWallMute(body: Record<string, unknown>): WallMuteInput {
  const target = readTarget(body);
  if (!('days' in body) || !(WALL_MUTE_DAYS as readonly unknown[]).includes(body.days)) throw new WallInputError('wall_mute_days_invalid');
  const reason = readReasonLine(body.reason);
  if (!reason) throw new WallInputError('wall_reason_required');
  return { ...target, days: body.days as WallMuteDays, reason };
}

/** WallRevealBody: a target and a reason of at least WALL_REVEAL_REASON_MIN code points. */
/** WallRevealBody：目标，以及至少 WALL_REVEAL_REASON_MIN 个码点的理由。 */
export function readWallReveal(body: Record<string, unknown>): WallRevealInput {
  const target = readTarget(body);
  const reason = readReasonLine(body.reason);
  if (wallTextLength(reason) < WALL_REVEAL_REASON_MIN) throw new WallInputError('wall_reveal_reason');
  return { ...target, reason };
}

/** POST /wall/reports/dismiss: the target whose open reports are dismissed. */
/** POST /wall/reports/dismiss：要驳回其未处理投诉的目标。 */
export function readWallTarget(body: Record<string, unknown>): WallTargetInput {
  return readTarget(body);
}

/** WallSettings: reviewMode in WALL_REVIEW_MODES. */
/** WallSettings：reviewMode 须在 WALL_REVIEW_MODES 中。 */
export function readWallSettings(body: Record<string, unknown>): WallReviewMode {
  const mode = body.reviewMode;
  if (typeof mode !== 'string' || !(WALL_REVIEW_MODES as readonly string[]).includes(mode)) throw new WallInputError('wall_review_mode_invalid');
  return mode as WallReviewMode;
}
