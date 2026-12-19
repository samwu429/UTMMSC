import type { Context } from 'hono';
import {
  canManageWall,
  canModerateWall,
  canReadWallLog,
  canRevealWall,
  WALL_BUMP_DAYS,
  WALL_CATEGORY_LABELS,
  WALL_COMMENTS_PER_HOUR,
  WALL_DAILY_POSTS,
  WALL_DAILY_REPORTS,
  WALL_DAILY_REVEALS,
  WALL_DUPLICATE_DAYS,
  WALL_IMAGE_MAX_BYTES,
  WALL_PIN_MAX,
  type Role,
  type WallCategory,
  type WallPost,
  type WallViewer,
} from '@utmmsc/shared';
import { decodeWallCursor, encodeWallCursor, type WallCursor } from '../../../domain/wall/cursor';
import { WALL_INPUT_MESSAGES, WallInputError, wallInputCode } from '../../../domain/wall/input';
import { wallImagesReviewed } from '../../../domain/wall/lifecycle';
import { issueWallMediaToken, withOwnWallMediaTokens } from '../../../domain/wall/media-token';
import { effectiveWallMute, wallPostsLeft } from '../../../domain/wall/moderation';
import { toWallPost, wallItemDecision, type WallDecisionFacts, type WallPostRecord, type WallReader } from '../../../domain/wall/shape';
import { viewedRole, type MemberRow } from '../../../infrastructure/d1/members';
import { loadWallViewerFacts } from '../../../infrastructure/d1/wall-posts';
import { notifyWallEvent, type WallPushEvent } from '../../../infrastructure/push/wall';
import type { AppEnv } from '../../context';
import { ApiHttpError, badRequest, conflict, serviceUnavailable } from '../../errors';

/** Window of every per-member limit in the wall routes. */
/** 表白墙接口中每个按成员限制的时间窗口。 */
export const MINUTE = 60_000;
/** The durable caps count the last 24 hours. */
/** 持久上限统计过去 24 小时。 */
export const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The §6 error table. Messages are Chinese; the web app adds the English in shared/api/errors/wall.ts. None of them
 * names a member or differs by who wrote something: a moderator gets wall_moderation_outranked, and a revealer
 * wall_reveal_signed, only for a signed post or comment, whose author everyone already sees.
 * 第 6 节的错误表。提示为中文；网页端在 shared/api/errors/wall.ts 中补上英文。提示中不提及任何成员，也不会因内容是谁写的而不同：
 * 只有实名帖子和实名评论（所有人都已能看到其作者）才会让管理员收到 wall_moderation_outranked、让查看者收到 wall_reveal_signed。
 */
export const wallUnavailable = () => serviceUnavailable('wall_unavailable', '表白墙暂时不可用');
export const wallMuted = () => new ApiHttpError(403, 'wall_muted', '你已被禁言，暂时不能发帖、评论或心动');
export const wallDailyLimit = () => new ApiHttpError(429, 'wall_daily_limit', `24 小时内最多发 ${WALL_DAILY_POSTS} 条帖子`);
export const wallPostNotFound = () => new ApiHttpError(404, 'wall_post_not_found', '这条帖子不存在或已被隐藏');
export const wallCommentNotFound = () => new ApiHttpError(404, 'wall_comment_not_found', '这条评论不存在或已被隐藏');
export const wallMuteNotFound = () => new ApiHttpError(404, 'wall_mute_not_found', '这条禁言不存在');
export const wallNotPublished = () => conflict('wall_not_published', '这条帖子还没上墙');
export const wallAlreadyHandled = () => conflict('wall_already_handled', '这条帖子已经处理过了，请刷新');
export const wallClientIdConflict = () => conflict('wall_client_id_conflict', '这条内容已经发过了');
export const wallReportOwn = () => badRequest('wall_report_own', '不能投诉自己的内容');
export const wallReportLimit = () => new ApiHttpError(429, 'wall_report_limit', `24 小时内最多投诉 ${WALL_DAILY_REPORTS} 次`);
export const wallModerationOwn = () => new ApiHttpError(403, 'wall_moderation_own', '不能处理自己的内容');
export const wallModerationOutranked = () => new ApiHttpError(403, 'wall_moderation_outranked', '不能处理职位不低于你的成员的内容');
export const wallPinLimit = () => conflict('wall_pin_limit', `最多置顶 ${WALL_PIN_MAX} 条`);
export const wallRevealLimit = () => new ApiHttpError(429, 'wall_reveal_limit', `24 小时内最多查看 ${WALL_DAILY_REVEALS} 次作者`);
export const wallRevealSigned = () => badRequest('wall_reveal_signed', '实名内容无需查看作者');
export const wallForbidden = () => new ApiHttpError(403, 'wall_forbidden', '没有权限执行此操作');
export const wallReplyInvalid = () => badRequest('wall_reply_invalid', '无法回复这条评论');
export const wallInvalidCursor = () => badRequest('wall_invalid_cursor', '分页参数无效');
export const wallInvalidQuery = () => badRequest('wall_invalid_query', '请求参数无效');
export const wallListingLimit = (category: WallCategory, cap: number) =>
  new ApiHttpError(429, 'wall_listing_limit', `${WALL_CATEGORY_LABELS[category].chip.zh}帖最多同时进行 ${cap} 条，先把已经结束的标记一下或删掉吧`);
export const wallDuplicate = () => conflict('wall_duplicate', `${WALL_DUPLICATE_DAYS} 天内已经发过一样的内容了`);
export const wallMediaInvalid = () => badRequest('wall_media_invalid', WALL_INPUT_MESSAGES.wall_media_invalid);
export const wallUploadType = () => new ApiHttpError(415, 'wall_upload_type', '只能上传 JPEG 图片');
export const wallUploadTooLarge = () => new ApiHttpError(413, 'wall_upload_too_large', `图片不能超过 ${WALL_IMAGE_MAX_BYTES / 1024 / 1024}MB`);
export const wallUploadLimit = () => new ApiHttpError(429, 'wall_upload_limit', '今天上传的图片太多了，明天再试吧');
export const wallNotResolvable = () => badRequest('wall_not_resolvable', '这条帖子不能标记');
export const wallNotBumpable = () => badRequest('wall_not_bumpable', '这条帖子不能擦亮');
export const wallBumpEarly = (availableAt: string) =>
  new ApiHttpError(429, 'wall_bump_early', `每 ${WALL_BUMP_DAYS} 天只能擦亮一次，${torontoTime(availableAt)} 之后可以再擦亮`);
export const wallNotLikeable = () => badRequest('wall_not_likeable', '这类帖子没有心动');
export const wallCommentRate = () => new ApiHttpError(429, 'wall_comment_rate', `一小时内最多评论 ${WALL_COMMENTS_PER_HOUR} 条，休息一下吧`);

/**
 * A time as Toronto reads it, e.g. 12月25日 14:30 or 3月4日 09:05, for messages. en-CA pads the month and day to two
 * digits, so they are read back as numbers: Chinese writes 3月4日, never 03月04日.
 * 按多伦多当地时间显示的时刻，例如「12月25日 14:30」或「3月4日 09:05」，用于提示文字。en-CA 会把月和日补成两位数，所以这里
 * 转回数字：中文写「3月4日」，不写「03月04日」。
 */
export function torontoTime(iso: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Toronto',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(iso));
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((each) => each.type === type)?.value ?? '';
  return `${Number(part('month'))}月${Number(part('day'))}日 ${part('hour')}:${part('minute')}`;
}

/**
 * A refusal that names the field it is about, sent as `error.field` beside the code and message (wallRoutes.onError
 * writes it), so the composer can point at the field. Only wall_details_invalid uses it.
 * 指明所涉及字段的拒绝，以 `error.field` 与错误码和提示一同发送（由 wallRoutes.onError 写出），发帖页据此指出是哪一项。
 * 只有 wall_details_invalid 使用它。
 */
export class WallFieldError extends ApiHttpError {
  constructor(
    code: string,
    message: string,
    public readonly field: string,
  ) {
    super(400, code, message);
  }
}

/** Runs a domain reader and turns its refusal into a 400 with the code the route sends and the same text. */
/** 执行领域层的读取函数，把它的拒绝转换成接口错误码、文字相同的 400。 */
export function readInput<T>(read: () => T): T {
  try {
    return read();
  } catch (error) {
    if (error instanceof WallInputError) {
      if (error.extra?.field) throw new WallFieldError(wallInputCode(error.code), error.message, error.extra.field);
      throw badRequest(wallInputCode(error.code), error.message);
    }
    throw error;
  }
}

/** ?cursor: missing means page 1, and a value that is present but unreadable is a 400. */
/** ?cursor：缺失表示第一页；有值却无法读取时返回 400。 */
export function readCursor(raw: string | undefined): WallCursor | null {
  if (raw === undefined || raw === '') return null;
  const cursor = decodeWallCursor(raw);
  if (!cursor) throw wallInvalidCursor();
  return cursor;
}

export function cursorOut(cursor: WallCursor | null): string | null {
  return cursor ? encodeWallCursor(cursor) : null;
}

/** The start of the 24 hours the durable caps count. */
/** 持久上限统计的 24 小时的起点。 */
export function dayAgo(now: number = Date.now()): string {
  return new Date(now - DAY_MS).toISOString();
}

/** The reader and the viewer state of the member, computed for every feed and detail response. */
/** 成员作为读者的信息和查看者状态，每个信息流和详情响应都会计算。 */
export interface WallSession {
  reader: WallReader;
  viewer: WallViewer;
  /** Posts the member wrote in the last 24 hours, deleted ones included. */
  /** 成员在过去 24 小时内写的帖子数，包括已删除的。 */
  writtenLastDay: number;
}

/**
 * Builds WallViewer from one batch: the effective mute, posts left today, 发布前审核, whether the member's image posts
 * are reviewed, capabilities from the viewed role, and the member's wall media token (signed with `secret`): the
 * member kind, which opens published posts only, or the moderator kind for a holder of wall.moderate.
 * 用一个批次构建 WallViewer：实际生效的禁言、今天还能发的帖子数、发布前审核、成员带图片的帖子是否需要审核、按当前查看身份得出的权限，
 * 以及成员的表白墙媒体令牌（用 `secret` 签名）：只能打开已发布帖子的成员令牌，或持有 wall.moderate 的人的管理员令牌。
 */
export async function loadWallSession(db: D1Database, member: MemberRow, secret: string): Promise<WallSession> {
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const role = viewedRole(member);
  // A holder of wall.moderate gets the moderator kind, which opens every post that is not deleted.
  // 持有 wall.moderate 的人得到管理员令牌，可以打开所有未删除帖子的图片。
  const [facts, mediaToken] = await Promise.all([
    loadWallViewerFacts(db, member.id, nowIso, dayAgo(now)),
    issueWallMediaToken(secret, member.id, canModerateWall(role), now),
  ]);
  const mute = effectiveWallMute(facts.mutes, nowIso);
  return {
    reader: { id: member.id, role, muted: mute !== null },
    viewer: {
      mutedUntil: mute?.until ?? null,
      muteReason: mute?.reason ?? null,
      canModerate: canModerateWall(role),
      canReveal: canRevealWall(role),
      canAudit: canReadWallLog(role),
      canManage: canManageWall(role),
      reviewMode: facts.reviewMode,
      postsLeft: wallPostsLeft(facts.writtenLastDay),
      imagesReviewed: wallImagesReviewed({ hasPublishedImagePost: facts.hasPublishedImagePost, memberCreatedAt: member.created_at, now: new Date(now) }),
      mediaToken,
    },
    writtenLastDay: facts.writtenLastDay,
  };
}

/**
 * The posts of a response as the reader sees them (toWallPost), with WallMedia.token on the images of the reader's own
 * posts that are not published, which the reader's mediaToken does not open. Every route that answers with posts goes
 * through this, so the author always sees the images of a held, hidden or rejected post.
 * 按读者视角给出的响应中的帖子（toWallPost），读者自己尚未发布的帖子的图片带上 WallMedia.token，因为读者的 mediaToken 打不开它们。
 * 每个返回帖子的接口都经过这里，因此作者总能看到自己待审核、被隐藏或未通过的帖子的图片。
 */
export async function wallPostsOut(posts: readonly WallPostRecord[], reader: WallReader, secret: string, now: Date = new Date()): Promise<WallPost[]> {
  const shaped = posts.map((post) => toWallPost(post, reader, now));
  // A holder of wall.moderate gets the moderator token, which already opens every post that is not deleted; an own
  // token on their own post would only tell whoever sees a copied link that they wrote it.
  // 持有 wall.moderate 的人拿到的是管理员令牌，已经能打开所有未删除帖子的图片；在其本人帖子上再加本人令牌，只会让看到复制链接的人知道是他写的。
  if (canModerateWall(reader.role)) return shaped;
  return withOwnWallMediaTokens(shaped, secret, now.getTime());
}

/** wallPostsOut for one post. */
/** 单条帖子的 wallPostsOut。 */
export async function wallPostOut(post: WallPostRecord, reader: WallReader, secret: string, now: Date = new Date()): Promise<WallPost> {
  const [out] = await wallPostsOut([post], reader, secret, now);
  return out as WallPost;
}

/**
 * Deletes R2 objects after the response, logging instead of failing the request, as moments do. A key that is
 * already gone is no error.
 * 在响应之后删除 R2 对象，出错只记录日志，不影响请求，与好友动态的做法相同。已不存在的键不算出错。
 */
export function deleteWallObjectsLater(c: Context<AppEnv>, keys: readonly string[]): void {
  const bucket = c.env.FILES;
  const unique = [...new Set(keys)];
  if (!bucket || unique.length === 0) return;
  c.executionCtx.waitUntil(
    bucket.delete(unique).catch((err: unknown) => {
      console.error(`wall: could not delete ${unique.length} objects`, err instanceof Error ? err.message : String(err));
    }),
  );
}

/**
 * Applies decideWallModeration to one item: 403 wall_forbidden without wall.moderate, 403 wall_moderation_own for
 * the moderator's own item, 403 wall_moderation_outranked only for a signed post or comment whose author is not in a
 * lower tier. Anonymous items pass no author role, so their answer never depends on who wrote them.
 * 对一条内容应用 decideWallModeration：没有 wall.moderate 时返回 403 wall_forbidden；管理员自己的内容返回 403 wall_moderation_own；
 * 只有实名帖子或实名评论的作者档位不低于操作者时才返回 403 wall_moderation_outranked。匿名内容不传入作者身份，因此结果从不取决于作者是谁。
 */
export function requireWallModeration(role: Role, item: WallDecisionFacts): void {
  const decision = wallItemDecision(role, item);
  if (decision === 'no_permission') throw wallForbidden();
  if (decision === 'own') throw wallModerationOwn();
  if (decision === 'outranked') throw wallModerationOutranked();
}

/** Sends a wall push after the response, logging instead of failing the request. */
/** 在响应之后发送表白墙推送；出错只记录日志，不影响请求。 */
export function sendWallPush(c: Context<AppEnv>, event: WallPushEvent): void {
  c.executionCtx.waitUntil(notifyWallEvent(c.env, event).then(() => undefined));
}

/**
 * A JSON object body that may be left out: moderation actions whose reason is optional accept no body at all.
 * 可以省略的 JSON 对象请求体：理由可选的管理操作也接受完全没有请求体。
 */
export async function readOptionalBody(c: Context<AppEnv>): Promise<Record<string, unknown>> {
  const text = await c.req.text();
  if (text.trim() === '') return {};
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw badRequest('invalid_json', '请求格式错误');
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw badRequest('invalid_json', '请求格式错误');
  return body as Record<string, unknown>;
}
