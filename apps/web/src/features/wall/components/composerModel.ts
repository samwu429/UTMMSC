import {
  WALL_CATEGORY_SPECS,
  WALL_KINDS,
  WALL_POST_MAX,
  WALL_TITLE_MAX,
  WALL_TO_MAX,
  findWallContacts,
  normalizeWallText,
  readWallDetails,
  wallDateRange,
  wallDayDiff,
  wallFieldLabel,
  wallFieldsFor,
  wallLine,
  wallPostHolds,
  wallPostText,
  wallTextLength,
  wallToday,
  type WallCategory,
  type WallDetailField,
  type WallDetails,
  type WallHoldReason,
  type WallKind,
  type WallLabel,
  type WallTheme,
  type WallViewer,
} from '@utmmsc/shared';
import { WALL_END_BEFORE_START_TEXT, wallFieldErrorText } from '../../../shared/api/errors/wall';
import { wallHoldsText } from '../cardText';
import { wallDraftDetails, wallPostBody, type WallDraft, type WallDraftDetails } from '../model';
import { wallThemeColors } from '../theme';

/**
 * What the 表白墙 composer works out from the draft, kept pure so it is tested in Node (composerModel.test.ts): what
 * a category switch keeps, which fields still need filling and which typed value the shared rules refuse, whether
 * 发布 can go, the review the post would wait for, the signed-contact warning, the toast after a held post, the
 * labels, placeholders and refusal line of each field, the photo status line and the picker's colours. Every rule
 * comes from the shared contract (readWallDetails, wallPostHolds, wallPostBody); nothing here decides on its own.
 * 表白墙发帖页根据草稿推算的内容，都是纯函数，因此在 Node 中测试（composerModel.test.ts）：切换分类时保留什么、哪些字段还需要填写、
 * 共享规则不接受哪个已填的值、「发布」能否使用、帖子会因什么等待审核、实名留联系方式的提醒、待审核后的提示、每个字段的名称、占位文字
 * 和拒绝提示、图片状态的一行，以及分类选择的颜色。所有规则都来自共享约定（readWallDetails、wallPostHolds、wallPostBody）；这里不自行
 * 判断任何规则。
 */

type Translate = (zh: string, en: string) => string;

const DAY_MS = 86_400_000;

/** `day` (YYYY-MM-DD) moved by `days` calendar days. */
/** 把 `day`（YYYY-MM-DD）移动 `days` 个日历日。 */
export function wallAddDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** The min and max of a date input, from the shared range around today in Toronto. */
/** 日期输入框的最小值和最大值，取自共享规则以多伦多当地今天为准的范围。 */
export function wallDateBounds(category: WallCategory, field: 'date' | 'start' | 'end', now: Date): { min: string; max: string } {
  const today = wallToday(now);
  const [earliest, latest] = wallDateRange(category, field);
  return { min: wallAddDays(today, earliest), max: wallAddDays(today, latest) };
}

/** Every field some kind of the category takes, in the composer's order. */
/** 该分类任一小类接受的全部字段，按发帖页的顺序。 */
export function wallCategoryFields(category: WallCategory): WallDetailField[] {
  const seen = new Set<WallDetailField>();
  const out: WallDetailField[] = [];
  for (const kind of WALL_KINDS[category] as readonly WallKind[]) {
    for (const { field } of wallFieldsFor(category, kind)) {
      if (seen.has(field)) continue;
      seen.add(field);
      out.push(field);
    }
  }
  return out;
}

const DATE_FIELDS: readonly WallDetailField[] = ['date', 'start', 'end'];

/**
 * The identity a draft keeps through a category switch. 匿名 stays wherever the new category allows it, so a switch
 * never signs a post by itself, except into a signed-only category (the composer confirms that first). 实名 stays
 * where it needs no confirm (a signed-by-default category) or was already confirmed for this draft; going into an
 * anonymous-by-default category unconfirmed, it goes back to that category's 匿名.
 * 切换分类时草稿保留的身份。新分类允许匿名时一直保留「匿名」，切换本身因此不会把帖子变成实名；只有切到只能实名的分类时例外
 * （发帖页会先确认）。「实名」在不需要确认的地方（默认实名的分类）或这份草稿已经确认过时保留；切到默认匿名的分类且没有确认过时，
 * 回到该分类的「匿名」。
 */
export function wallSwitchedAnonymous(anonymous: boolean, category: WallCategory, signedConfirmed: boolean): boolean {
  const identity = WALL_CATEGORY_SPECS[category].identity;
  if (identity === 'signed_only') return false;
  if (anonymous) return true;
  return identity === 'anonymous_default' && !signedConfirmed;
}

/**
 * A category switch: the patch for updateDraft, the photos that go, and whether the switch signs an anonymous draft
 * (`signs`, only into a signed-only category; the composer confirms it). The body always stays; the title and the 致
 * line stay only where the new category has them; a field stays when the new category takes it (a date also only
 * within the new category's range, so a lost item's past day is not carried into a meetup). The kind is left out on
 * purpose, so updateDraft gives the new category's first kind; the identity is kept as wallSwitchedAnonymous says.
 * Photos past the new cap go, the last ones first; the composer confirms that before switching.
 * 切换分类：交给 updateDraft 的修改、要去掉的照片，以及切换是否会让匿名草稿变成实名（`signs`，只在切到只能实名的分类时出现；
 * 发帖页会先确认）。正文始终保留；标题和「致」一行只在新分类也有时保留；字段在新分类也接受时保留（日期还必须在新分类的范围内，
 * 失物的过去日期因此不会带进搭子帖）。故意不包含小类，updateDraft 会因此使用新分类的第一个小类；身份按 wallSwitchedAnonymous
 * 保留。超出新上限的照片会被去掉，从最后一张开始；发帖页在切换前会先确认。
 */
export function wallSwitchCategory(
  draft: WallDraft,
  category: WallCategory,
  now: Date,
  options: { signedConfirmed?: boolean } = {},
): { patch: Partial<Omit<WallDraft, 'clientId' | 'media'>>; keep: number; drop: string[]; signs: boolean } {
  const spec = WALL_CATEGORY_SPECS[category];
  const fields = new Set(wallCategoryFields(category));
  const today = wallToday(now);
  const details: WallDraftDetails = {};
  for (const [field, value] of Object.entries(draft.details) as [WallDetailField, WallDraftDetails[WallDetailField]][]) {
    if (value === undefined || !fields.has(field)) continue;
    if (DATE_FIELDS.includes(field) && typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
      const [earliest, latest] = wallDateRange(category, field as 'date' | 'start' | 'end');
      const diff = wallDayDiff(today, value);
      if (!(diff >= earliest && diff <= latest)) continue;
    }
    (details as Record<string, unknown>)[field] = value;
  }
  const keep = Math.min(draft.media.length, spec.maxImages);
  const anonymous = wallSwitchedAnonymous(draft.anonymous, category, options.signedConfirmed ?? false);
  return {
    patch: { category, anonymous, title: spec.title ? draft.title : '', to: spec.to ? draft.to : '', details },
    keep,
    drop: draft.media.slice(keep).map((item) => item.id),
    signs: draft.anonymous && !anonymous,
  };
}

/** What a member must still fill in: the title, something written, or a required field. */
/** 成员还必须填写的内容：标题、正文，或某个必填字段。 */
export type WallComposerNeed = 'title' | 'body' | WallDetailField;

/** The required parts still empty, in the order the composer shows them. */
/** 仍为空的必填部分，按发帖页的显示顺序。 */
export function wallMissingParts(draft: WallDraft): WallComposerNeed[] {
  const spec = WALL_CATEGORY_SPECS[draft.category];
  const out: WallComposerNeed[] = [];
  if (spec.title && !wallLine(draft.title)) out.push('title');
  const raw = wallDraftDetails(draft.details);
  for (const { field, required } of wallFieldsFor(draft.category, draft.kind)) if (required && raw[field] === undefined) out.push(field);
  if (!spec.title && !normalizeWallText(draft.body)) out.push('body');
  return out;
}

/** A value the composer puts in for an empty required field while it looks for a typed value the rules refuse. */
/** 查找规则不接受的已填值时，发帖页给空着的必填字段临时填入的值。 */
function standIn(field: WallDetailField, raw: Record<string, unknown>, today: string): unknown {
  switch (field) {
    case 'price':
    case 'rent':
    case 'spots':
      return 1;
    case 'area':
      return 'utm';
    case 'room':
      return 'master';
    case 'date':
    case 'start':
      return today;
    case 'end':
      return wallAddDays(typeof raw.start === 'string' ? raw.start : today, 1);
    default:
      return 'x';
  }
}

/**
 * The first field holding a typed value the shared rules refuse (a bad course code, a day out of range, an end
 * before the start), or null. Empty required fields are not blamed here (see wallMissingParts): each is filled with
 * a stand-in and the rules are asked again, so a refusal always points at something the member typed.
 * 第一个已填但共享规则不接受的字段（课程代码不对、日期超出范围、结束早于开始），没有时为 null。空着的必填字段不在这里指出
 * （见 wallMissingParts）：每个都先填入临时值再重新检查，因此指出的总是成员实际填写的内容。
 */
export function wallInvalidField(draft: WallDraft, now: Date): WallDetailField | null {
  const raw = wallDraftDetails(draft.details);
  const today = wallToday(now);
  const filled = new Set<WallDetailField>();
  for (let tries = 0; tries <= wallFieldsFor(draft.category, draft.kind).length; tries += 1) {
    const result = readWallDetails(draft.category, draft.kind, raw, now);
    if (result.ok || result.field === 'details') return null;
    const field = result.field;
    // A stand-in refused, or an end measured against a stand-in start: nothing typed to blame.
    // 临时值被拒绝，或结束日期是和临时的开始日期比较：没有可以指出的已填内容。
    if (filled.has(field) || (field === 'end' && filled.has('start'))) return null;
    if (raw[field] !== undefined) return field;
    raw[field] = standIn(field, raw, today);
    filled.add(field);
  }
  return null;
}

/** A typed day (YYYY-MM-DD) inside the shared range of the field around today in Toronto. */
/** 已填的日期（YYYY-MM-DD）是否在该字段以多伦多当地今天为准的共享范围内。 */
function dayInRange(category: WallCategory, field: 'start' | 'end', value: unknown, today: string): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [earliest, latest] = wallDateRange(category, field);
  const diff = wallDayDiff(today, value);
  return diff >= earliest && diff <= latest;
}

/**
 * The line under a refused field (wallInvalidField), named the way its row is (wallFieldLabel), so the two always
 * agree: 每月预算填写不正确 under 每月预算. An end that is a fine day on its own but not after the start says so. The
 * words are the API's own (wallFieldErrorText, WALL_END_BEFORE_START_TEXT), so the line under the field and the
 * message of a refused send never say the same thing two ways.
 * 被拒绝字段（wallInvalidField）下方的一行，用该行自己的名称（wallFieldLabel），两者因此总是一致：「每月预算」下方是
 * 「每月预算填写不正确」。结束日期本身没问题、只是不晚于起租日期时，直接说明这一点。用词与接口相同（wallFieldErrorText、
 * WALL_END_BEFORE_START_TEXT），字段下方的一行和发送被拒绝时的提示因此不会把同一件事说成两种样子。
 */
export function wallFieldError(category: WallCategory, kind: WallKind, field: WallDetailField, details: WallDraftDetails, now: Date): WallLabel {
  if (field === 'end') {
    const today = wallToday(now);
    const { start, end } = details;
    if (dayInRange(category, 'start', start, today) && dayInRange(category, 'end', end, today) && wallDayDiff(start, end) < 1) {
      return WALL_END_BEFORE_START_TEXT;
    }
  }
  return wallFieldErrorText(field, false, { category, kind });
}

/**
 * Tiles still preparing or uploading, tiles that failed, and how many of those a tap can try again (`canRetry`, the
 * upload queue's; a photo that could not be read or made small enough cannot).
 * 仍在处理或上传的图块、失败的图块，以及其中轻触可以重试的数量（`canRetry` 由上传队列提供；无法读取或无法压小的图片不能重试）。
 */
export function wallUploadCounts(draft: WallDraft, canRetry: (id: string) => boolean = () => true): { busy: number; failed: number; retryable: number } {
  let busy = 0;
  let failed = 0;
  let retryable = 0;
  for (const item of draft.media) {
    if (item.status === 'failed') {
      failed += 1;
      if (canRetry(item.id)) retryable += 1;
    } else if (item.status !== 'done') busy += 1;
  }
  return { busy, failed, retryable };
}

/**
 * The line under the form about photos, once nothing is left to fill in: a failed one that a tap can try again, one
 * that can only be removed, or uploads still going. Null when every photo is stored.
 * 没有需要填写的内容之后，表单下方关于图片的一行：轻触可以重试的失败图片、只能移除的图片，或仍在上传。全部图片都已保存时为 null。
 */
export function wallUploadStatus(counts: { busy: number; failed: number; retryable: number }): WallLabel | null {
  if (counts.failed > 0) {
    return counts.retryable > 0
      ? { zh: '有图片没有传上去：轻触图片重试，或者移除它', en: "A photo didn't upload: tap it to try again, or remove it" }
      : { zh: '有图片无法使用，移除后才能发布', en: "A photo can't be used. Remove it to post." };
  }
  if (counts.busy > 0) return { zh: '图片传完就可以发布', en: 'You can post once the photos finish uploading' };
  return null;
}

/**
 * Whether 发布 can go for the draft as it is (the member's mute, daily limit and the rules box are the page's): the
 * request the shared rules accept (wallPostBody: title, body, identity, fields against now, photos all stored) and
 * every text within its limit.
 * 按草稿当前的样子「发布」能否使用（禁言、每日上限和公约勾选由页面判断）：共享规则接受的请求（wallPostBody：标题、正文、身份、
 * 以当前时间检查的字段、照片全部保存），且每段文字都在上限以内。
 */
export function wallDraftReady(draft: WallDraft, now: Date): boolean {
  if (wallTextLength(normalizeWallText(draft.body)) > WALL_POST_MAX) return false;
  if (wallTextLength(wallLine(draft.title)) > WALL_TITLE_MAX || wallTextLength(wallLine(draft.to)) > WALL_TO_MAX) return false;
  return wallPostBody(draft, now).ok;
}

/**
 * The text the post will show, as the API reads it for contact and word checks: the 致 line and the title only
 * where the category has them, the body, and the text fields the kind takes.
 * 帖子将要显示的文字，与接口检查联系方式和敏感词时读取的一致：「致」一行和标题只在分类有时计入，加上正文和该小类接受的文字字段。
 */
export function wallComposerText(draft: WallDraft): string {
  const spec = WALL_CATEGORY_SPECS[draft.category];
  const fields = new Set(wallFieldsFor(draft.category, draft.kind).map((item) => item.field));
  const details: WallDetails = {};
  for (const field of ['place', 'handedTo', 'time'] as const) {
    const value = draft.details[field];
    if (fields.has(field) && typeof value === 'string' && wallLine(value)) details[field] = wallLine(value);
  }
  return wallPostText({ to: spec.to ? draft.to : null, title: spec.title ? draft.title : null, body: draft.body, details });
}

/**
 * Every reason the post would wait for a moderator, the same answer the API will give (wallPostHolds), from the
 * viewer the wall last sent. Without a viewer yet, nothing about the member is assumed.
 * 帖子会等待管理员审核的全部原因，与接口将给出的结果一致（wallPostHolds），使用表白墙最近一次发来的查看者信息。还没有查看者信息时，
 * 不对成员做任何假设。
 */
export function wallComposerHolds(draft: WallDraft, viewer: Pick<WallViewer, 'imagesReviewed' | 'reviewMode' | 'canModerate'> | null): WallHoldReason[] {
  return wallPostHolds({
    category: draft.category,
    kind: draft.kind,
    anonymous: draft.anonymous,
    text: wallComposerText(draft),
    imageCount: draft.media.length,
    imagesReviewed: viewer?.imagesReviewed ?? false,
    reviewMode: viewer?.reviewMode ?? 'off',
    canModerate: viewer?.canModerate ?? false,
  });
}

/**
 * A signed post in a category that takes the poster's own contact details, and the text has some: everyone will see
 * them, so the composer says so (links are a hold, not this).
 * 在接受发帖人自己联系方式的分类中实名发帖，且文字中含有联系方式：所有成员都会看到，因此发帖页会提醒（链接属于审核，不在此列）。
 */
export function wallShowsContactWarning(draft: WallDraft): boolean {
  if (draft.anonymous || !WALL_CATEGORY_SPECS[draft.category].signedContacts) return false;
  return findWallContacts(wallComposerText(draft)).some((kind) => kind !== 'link');
}

/** Anything written, filled in or picked, so opening the composer again goes back to it rather than starting over. */
/** 是否写了、填了或选了任何内容；有内容时再次打开发帖页会回到它，而不是重新开始。 */
export function wallDraftHasContent(draft: WallDraft | null): boolean {
  if (!draft) return false;
  if (draft.media.length > 0) return true;
  if (wallLine(draft.title) || wallLine(draft.to) || normalizeWallText(draft.body)) return true;
  return Object.keys(wallDraftDetails(draft.details)).length > 0;
}

/**
 * How the composer opens. A category asked for (?category=) starts a fresh draft there, unless a draft with something
 * in it is waiting, which then opens as it was, in its own category (its chip switches it). Without one, a waiting
 * draft opens as it was, and otherwise the category picker comes first.
 * 发帖页如何打开。指定了分类（?category=）时在该分类新建草稿，除非已有一份写了内容的草稿，这时按原样打开它，保持它自己的分类（可以用
 * 分类标签切换）。没有指定分类时，已有的草稿按原样打开，否则先选择分类。
 */
export function wallComposerStart(draft: WallDraft | null, asked: WallCategory | null): { pick: boolean; fresh: WallCategory | null } {
  if (wallDraftHasContent(draft)) return { pick: false, fresh: null };
  if (asked) return { pick: false, fresh: asked };
  return { pick: true, fresh: null };
}

/** The name of a part still to fill in, for the line under the form (还需填写：标题、价格). */
/** 还需填写的部分的名称，用于表单下方的一行（「还需填写：标题、价格」）。 */
export function wallNeedLabel(category: WallCategory, kind: WallKind, need: WallComposerNeed): WallLabel {
  if (need === 'title') return { zh: '标题', en: 'title' };
  if (need === 'body') return { zh: '正文', en: 'text' };
  const label = wallFieldLabel(category, kind, need);
  return { zh: label.zh, en: label.en.toLowerCase() };
}

/** The toast after a post went to review, naming every reason. */
/** 帖子进入审核后的提示，列出全部原因。 */
export function wallReviewToast(holds: readonly WallHoldReason[] | undefined, tr: Translate): string {
  if (!holds || holds.length === 0) return tr('已提交审核，通过后就会上墙', "Sent for review. It goes up once it's approved.");
  return tr(`已提交审核（${wallHoldsText(holds, 'zh')}），通过后就会上墙`, `Sent for review (${wallHoldsText(holds, 'en')}). It goes up once it's approved.`);
}

/* Labels and placeholders */
/* 字段名称和占位文字 */

// wallFieldLabel now lives in @utmmsc/shared, so the composer, the admin screens and the API's messages share one name
// for each field; it is re-exported here for the composer's existing imports.
// wallFieldLabel 现在位于 @utmmsc/shared，使发帖页、管理页面和接口的提示对每个字段使用同一个名称；这里重新导出，供发帖页原有的导入使用。
export { wallFieldLabel };

/** The placeholder of a text field, or null for the others. */
/** 文字字段的占位文字；其他字段为 null。 */
export function wallFieldPlaceholder(category: WallCategory, kind: WallKind, field: WallDetailField): WallLabel | null {
  switch (field) {
    case 'time':
      return { zh: '例如：晚上 7 点', en: 'e.g. 7 pm' };
    case 'place':
      if (category === 'lost') return { zh: '例如：图书馆二楼', en: 'e.g. Library, 2nd floor' };
      if (kind === 'ride') return { zh: '例如：UTM → Square One', en: 'e.g. UTM to Square One' };
      return { zh: '例如：学生中心', en: 'e.g. Student Centre' };
    case 'handedTo':
      return { zh: '例如：Campus Police', en: 'e.g. Campus Police' };
    case 'course':
      return { zh: '例如：MAT135H5', en: 'e.g. MAT135H5' };
    default:
      return null;
  }
}

/** The title's placeholder, for the categories that have one; each fits the one-line title box of a 375px phone. */
/** 有标题的分类的标题占位文字；每条都放得下 375px 宽手机上的单行标题框。 */
export const WALL_TITLE_PLACEHOLDERS: Readonly<Partial<Record<WallCategory, WallLabel>>> = {
  market: { zh: '东西的名字，例如：宜家台灯', en: 'What it is, e.g. IKEA desk lamp' },
  lost: { zh: '什么东西，例如：黑色雨伞', en: 'What it is, e.g. black umbrella' },
  housing: { zh: '一句话介绍，例如：近校区主卧转租', en: 'One line, e.g. room near campus' },
  events: { zh: '活动名称', en: 'Event name' },
};

/**
 * The body's placeholder per category. Each, with （选填） / (optional) after it where the body is optional, fits one
 * line of a 375px phone, so nothing is left alone on a second line (where and when have their own fields).
 * 各分类正文的占位文字。正文选填时后面还有「（选填）」/ (optional)，加上之后每条都能在 375px 宽的手机上放进一行，不会有字单独落到
 * 第二行（地点和日期有自己的字段）。
 */
export const WALL_BODY_PLACEHOLDERS: Readonly<Record<WallCategory, WallLabel>> = {
  crush: { zh: '写下想说的话…', en: 'Write what you want to say…' },
  vent: { zh: '想说什么都可以…', en: "Say whatever's on your mind…" },
  ask: { zh: '想问什么？', en: 'What do you want to ask?' },
  market: { zh: '成色、尺寸、怎么交易…', en: 'Condition, size, pickup…' },
  lost: { zh: '长什么样、有什么特征…', en: 'What it looks like…' },
  buddy: { zh: '想找什么样的搭子、去哪、什么时候…', en: "Who you're after, where, when…" },
  housing: { zh: '房子情况、交通、室友要求…', en: 'Place, transit, roommates…' },
  events: { zh: '活动内容、怎么报名…', en: "What's on, how to sign up…" },
};

/* Colours of the category picker */
/* 分类选择的颜色 */

/**
 * The paper of each category tile: the category's own colour, and for 表白 and 树洞 (whose colour the poster picks)
 * one of their own, so no two tiles side by side share one: 陶土 for 表白, 鼠尾草 for 树洞.
 * 每个分类图块的纸色：分类自己的颜色；表白和树洞的颜色由发帖人选择，这里给它们各自一种，使相邻的图块不会同色：表白用陶土，
 * 树洞用鼠尾草。
 */
export function wallPickerTheme(category: WallCategory): WallTheme {
  return WALL_CATEGORY_SPECS[category].theme ?? (category === 'crush' ? 'clay' : 'sage');
}

/**
 * The ring around a chosen swatch or tile: the theme's accent, or for 墨色, whose accent is pale, the dark paper
 * itself, so the ring shows on the light page.
 * 选中的色块或图块外圈的颜色：主题的强调色；墨色的强调色太浅，改用它自己的深色底色，外圈才能在浅色页面上看清。
 */
export function wallRingColor(theme: WallTheme): string {
  const colors = wallThemeColors(theme);
  return theme === 'ink' ? colors.bg : colors.accent;
}
