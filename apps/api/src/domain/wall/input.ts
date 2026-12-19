import {
  findWallContacts,
  isMomentClientId,
  isWallCategory,
  isWallKindOf,
  normalizeWallText,
  readWallDetails,
  WALL_CATEGORY_LABELS,
  WALL_CATEGORY_SPECS,
  WALL_COMMENT_MAX,
  WALL_MEDIA_KEY_PATTERN,
  WALL_MODERATION_REASON_MAX,
  WALL_MUTE_DAYS,
  WALL_POST_MAX,
  WALL_REPORT_NOTE_MAX,
  WALL_REPORT_REASONS,
  WALL_REVEAL_REASON_MIN,
  WALL_REVIEW_MODES,
  WALL_SEARCH_MAX,
  WALL_SEARCH_MIN,
  WALL_THEMES,
  WALL_TITLE_MAX,
  WALL_TO_MAX,
  wallDayDiff,
  wallFieldLabel,
  wallIdentityAllowed,
  wallLine,
  wallTextLength,
  type WallCategory,
  type WallDetailField,
  type WallDetails,
  type WallKind,
  type WallMuteDays,
  type WallReportReason,
  type WallReviewMode,
  type WallTargetType,
  type WallTheme,
} from '@utmmsc/shared';

/**
 * What each refusal says, by the code the route sends. The texts are Chinese; the web app adds the English in
 * shared/api/errors/wall.ts. No text names anyone, so a refusal can never hint at who wrote something. A few refusals
 * carry a more precise text of their own (the category, the field), given where they are thrown.
 * 每种拒绝的提示文字，按接口发送的错误码排列。文字为中文；网页端在 shared/api/errors/wall.ts 中补上英文。
 * 提示中不提及任何人，因此拒绝从不会暗示内容是谁写的。少数拒绝在抛出处带有更具体的文字（分类、字段）。
 */
export const WALL_INPUT_MESSAGES = {
  /** A field of the wrong type or an unreadable id; the same text as readJson's invalid_json. */
  /** 字段类型不对或 id 无法读取；与 readJson 的 invalid_json 文字相同。 */
  wall_invalid_body: '请求格式错误',
  wall_text_empty: '写点什么吧',
  wall_text_too_long: `帖子最多 ${WALL_POST_MAX} 字`,
  wall_comment_too_long: `评论最多 ${WALL_COMMENT_MAX} 字`,
  wall_to_too_long: `「致」最多 ${WALL_TO_MAX} 字`,
  wall_theme_invalid: '请选择卡片颜色',
  wall_comment_contact: '评论里不能留联系方式。实名帖可以点作者名字加好友。',
  wall_report_reason: '请选择投诉原因',
  wall_note_too_long: `补充说明最多 ${WALL_REPORT_NOTE_MAX} 字`,
  wall_reason_required: '请填写原因',
  wall_reason_too_long: `原因最多 ${WALL_MODERATION_REASON_MAX} 字`,
  wall_mute_days_invalid: '请选择禁言时长',
  wall_reveal_reason: `请写明查看作者的理由，至少 ${WALL_REVEAL_REASON_MIN} 个字`,
  wall_review_mode_invalid: '请选择是否开启发布前审核',
  wall_category_invalid: '请选择分类',
  wall_kind_invalid: '请选择帖子类型',
  wall_signed_only: '这个分类需要实名发布',
  wall_title_required: '请填写标题',
  wall_title_too_long: `标题最多 ${WALL_TITLE_MAX} 字`,
  wall_details_invalid: '帖子信息填写不正确',
  wall_media_too_many: '图片太多了',
  wall_media_invalid: '图片无效，请重新上传',
  wall_search_query: `搜索词需要 ${WALL_SEARCH_MIN} 到 ${WALL_SEARCH_MAX} 个字`,
  wall_move_identity: '匿名帖不能移到需要实名的分类',
  wall_move_media: '这条帖子的图片太多，不能移到这个分类',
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
 * wallInputCode(error.code), error.message and, for wall_details_invalid, the field that failed (`extra`).
 * 被拒绝的请求体。领域代码不涉及 HTTP，接口把它转换成错误码为 wallInputCode(error.code)、文字为 error.message 的 400；
 * wall_details_invalid 还会带上出错的字段（`extra`）。
 */
export class WallInputError extends Error {
  constructor(
    public readonly code: WallInputErrorCode,
    message?: string,
    public readonly extra?: Record<string, string>,
  ) {
    super(message ?? WALL_INPUT_MESSAGES[code]);
  }
}

/** One image named by a new post: the uploaded JPEG and its preview. Sizes come from wall_uploads, never the body. */
/** 新帖子中的一张图片：上传的 JPEG 及其预览图。尺寸取自 wall_uploads，从不取自请求体。 */
export interface WallMediaInput {
  key: string;
  previewKey: string;
}

/**
 * A post ready to store: its category and kind, identity, the text fields cleaned, the details its category takes,
 * the colour to store and the uploads it names (ownership is checked by the route). Where it goes (published or held)
 * is decided by the route with wallPostHolds.
 * 可以保存的帖子：分类和小类、身份、清理后的文字字段、分类所接受的结构化字段、要保存的颜色，以及所引用的上传图片（归属由接口检查）。
 * 帖子的去向（发布或等待审核）由接口用 wallPostHolds 决定。
 */
export interface CreateWallPostInput {
  clientId: string;
  category: WallCategory;
  kind: WallKind;
  anonymous: boolean;
  title: string | null;
  body: string;
  to: string | null;
  details: WallDetails;
  theme: WallTheme;
  media: WallMediaInput[];
}

export interface CreateWallCommentInput {
  clientId: string;
  body: string;
  /** As the member chose; the route forces it on the member's own post (anonymous post: true; signed post: false). */
  /** 成员的选择；在成员自己的帖子下由接口强制决定（匿名帖为 true，实名帖为 false）。 */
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

/**
 * The clientId of a POST /wall/posts body, read on its own first: a retry with a clientId already stored is answered
 * with the stored post before the rest of the body is read, since the date checks depend on the day and a late retry
 * must not be refused for a post that already exists.
 * POST /wall/posts 请求体中的 clientId，最先单独读取：clientId 已保存过的重试会在读取请求体其余部分之前得到已保存的帖子，
 * 因为日期检查取决于当天，较晚的重试不应因帖子已经存在而被拒绝。
 */
export function readWallClientId(body: Record<string, unknown>): string {
  return readClientId(body.clientId);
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

/** The refusal when the details are not an object at all. */
/** 结构化字段根本不是对象时的拒绝提示。 */
const DETAILS_NAME = '帖子信息';

/** The refusal of an end date that is a real date but not after the start date. */
/** 结束日期是有效日期、却不晚于起租日期时的拒绝提示。 */
export const WALL_END_BEFORE_START = '结束日期要晚于起租日期';

/** A real YYYY-MM-DD date, as readWallDetails accepts one. */
/** 与 readWallDetails 接受的一样，真实存在的 YYYY-MM-DD 日期。 */
function calendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}

/**
 * The refusal of a field readWallDetails failed, named as the composer labels the row (wallFieldLabel for the category
 * and kind): 请填写月租 when it was left out, 月租填写不正确 when its value was bad, and WALL_END_BEFORE_START when the
 * end date is a real date that is not after the start date. The field's name goes in `extra.field` so the composer
 * can point at it.
 * readWallDetails 判定失败的字段对应的拒绝，字段名称与发帖页那一行的标签相同（按分类和小类取 wallFieldLabel）：没有填写时为
 * 「请填写月租」，取值不对时为「月租填写不正确」，结束日期是有效日期却不晚于起租日期时为 WALL_END_BEFORE_START。字段名放在
 * `extra.field` 中，发帖页可以据此指出是哪一项。
 */
export function wallDetailsError(category: WallCategory, kind: WallKind, field: WallDetailField | 'details', raw: unknown): WallInputError {
  if (field === 'details') return new WallInputError('wall_details_invalid', `${DETAILS_NAME}填写不正确`, { field });
  const values = raw === null || typeof raw !== 'object' ? {} : (raw as Record<string, unknown>);
  const value = values[field];
  if (field === 'end' && calendarDate(value) && calendarDate(values.start) && wallDayDiff(values.start, value) < 1) {
    return new WallInputError('wall_details_invalid', WALL_END_BEFORE_START, { field });
  }
  const name = wallFieldLabel(category, kind, field).zh;
  const missing = value === undefined || value === null || value === '';
  return new WallInputError('wall_details_invalid', missing ? `请填写${name}` : `${name}填写不正确`, { field });
}

/**
 * The images of a new post: an array (absent is none) of at most the category's maxImages, each with a key and a
 * previewKey the API issued (WALL_MEDIA_KEY_PATTERN), no key used twice. Whether they are the member's own unused
 * uploads is checked by the route.
 * 新帖子的图片：数组（缺失表示没有），最多为分类的 maxImages 张，每张都有接口签发的 key 和 previewKey（WALL_MEDIA_KEY_PATTERN），
 * 且没有重复的键。是否为成员本人尚未使用的上传由接口检查。
 */
function readMedia(category: WallCategory, value: unknown): WallMediaInput[] {
  if (absent(value)) return [];
  if (!Array.isArray(value)) throw new WallInputError('wall_media_invalid');
  const max = WALL_CATEGORY_SPECS[category].maxImages;
  if (value.length > max) {
    const chip = WALL_CATEGORY_LABELS[category].chip.zh;
    throw new WallInputError('wall_media_too_many', max === 0 ? `${chip}帖不能带图片` : `${chip}帖最多 ${max} 张图片`);
  }
  const seen = new Set<string>();
  return value.map((item: unknown) => {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) throw new WallInputError('wall_media_invalid');
    const { key, previewKey } = item as Record<string, unknown>;
    for (const each of [key, previewKey]) {
      if (typeof each !== 'string' || !WALL_MEDIA_KEY_PATTERN.test(each) || seen.has(each)) throw new WallInputError('wall_media_invalid');
      seen.add(each);
    }
    return { key: key as string, previewKey: previewKey as string };
  });
}

/**
 * POST /wall/posts, checked in this order: the clientId; the category and its kind; the identity, which must be a
 * boolean the category allows; the title where the category has one (one line, 1..WALL_TITLE_MAX), else null; the
 * body through normalizeWallText, at most WALL_POST_MAX and empty only where there is a title; the 致 line where the
 * category has one, else null; the details for the category and kind against today in Toronto (`now`); the colour,
 * the poster's pick (absent is plum) where the category has none of its own, else the category's; the images. Contact
 * details and links are never refused here: wallPostHolds holds the post for a moderator instead.
 * POST /wall/posts，按以下顺序检查：clientId；分类及其小类；身份，必须是该分类允许的布尔值；分类有标题时读取标题（单行，
 * 1..WALL_TITLE_MAX），否则为 null；正文经 normalizeWallText 处理，最多 WALL_POST_MAX，只有在有标题的分类中可以为空；
 * 分类有「致」一行时读取，否则为 null；按多伦多当地今天（`now`）检查该分类和小类的字段；颜色：分类没有固定颜色时为发帖人的选择
 * （缺失为 plum），否则为分类的颜色；最后是图片。联系方式和链接从不在这里被拒绝，而是由 wallPostHolds 让帖子等待管理员审核。
 */
export function readCreateWallPost(body: Record<string, unknown>, now: Date): CreateWallPostInput {
  const clientId = readClientId(body.clientId);
  const category = body.category;
  if (!isWallCategory(category)) throw new WallInputError('wall_category_invalid');
  const kind = body.kind;
  if (!isWallKindOf(category, kind)) throw new WallInputError('wall_kind_invalid');
  const spec = WALL_CATEGORY_SPECS[category];
  const anonymous = body.anonymous;
  if (typeof anonymous !== 'boolean') throw new WallInputError('wall_invalid_body');
  if (!wallIdentityAllowed(category, anonymous)) throw new WallInputError('wall_signed_only', `${WALL_CATEGORY_LABELS[category].chip.zh}帖需要实名发布，方便大家联系你`);

  let title: string | null = null;
  if (spec.title) {
    title = wallLine(optionalText(body.title));
    if (!title) throw new WallInputError('wall_title_required');
    if (wallTextLength(title) > WALL_TITLE_MAX) throw new WallInputError('wall_title_too_long');
  }
  const text = normalizeWallText(optionalText(body.body));
  if (wallTextLength(text) > WALL_POST_MAX) throw new WallInputError('wall_text_too_long');
  if (!text && !spec.title) throw new WallInputError('wall_text_empty');
  const to = spec.to ? readToLine(body.to) : null;

  const read = readWallDetails(category, kind, body.details, now);
  if (!read.ok) throw wallDetailsError(category, kind, read.field, body.details);

  let theme: WallTheme;
  if (spec.theme !== null) theme = spec.theme;
  else if (absent(body.theme)) theme = 'plum';
  else if (typeof body.theme === 'string' && (WALL_THEMES as readonly string[]).includes(body.theme)) theme = body.theme as WallTheme;
  else throw new WallInputError('wall_theme_invalid');

  const media = readMedia(category, body.media);
  return { clientId, category, kind, anonymous, title, body: text, to, details: read.details, theme, media };
}

/** POST /wall/posts/:id/resolve: the boolean resolved, the state the author wants. */
/** POST /wall/posts/:id/resolve：布尔值 resolved，即作者想要的状态。 */
export function readWallResolve(body: Record<string, unknown>): boolean {
  if (typeof body.resolved !== 'boolean') throw new WallInputError('wall_invalid_body');
  return body.resolved;
}

/** GET /wall/search?q=: one line, WALL_SEARCH_MIN..WALL_SEARCH_MAX code points. */
/** GET /wall/search?q=：单行，WALL_SEARCH_MIN..WALL_SEARCH_MAX 个码点。 */
export function readWallSearchQuery(value: string | undefined): string {
  const q = wallLine(value ?? '');
  const length = wallTextLength(q);
  if (length < WALL_SEARCH_MIN || length > WALL_SEARCH_MAX) throw new WallInputError('wall_search_query');
  return q;
}

/**
 * POST /wall/posts/:id/comments. The body goes through normalizeWallText and must be 1..WALL_COMMENT_MAX code
 * points without contact details (members can add each other as friends and message instead); anonymous is a
 * boolean.
 * POST /wall/posts/:id/comments。正文经 normalizeWallText 处理，须为 1..WALL_COMMENT_MAX 个码点且不含联系方式
 * （成员加好友后可以私信）；anonymous 为布尔值。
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

export interface WallMoveInput {
  category: WallCategory;
  kind: WallKind;
  reason: string | null;
}

/**
 * WallMoveBody: a category, a kind of that category and an optional reason (one line, null when empty). Whether the
 * post may go there (identity, images) is decided by planWallMove once the post is read.
 * WallMoveBody：分类、该分类的小类和可选的理由（单行，为空时为 null）。帖子能否移过去（身份、图片）在读取帖子后由 planWallMove 判断。
 */
export function readWallMove(body: Record<string, unknown>): WallMoveInput {
  const category = body.category;
  if (!isWallCategory(category)) throw new WallInputError('wall_category_invalid');
  const kind = body.kind;
  if (!isWallKindOf(category, kind)) throw new WallInputError('wall_kind_invalid');
  return { category, kind, reason: readReasonLine(body.reason) || null };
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
