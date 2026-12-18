import type { Context } from 'hono';
import {
  canManageWall,
  canModerateWall,
  canReadWallLog,
  canRevealWall,
  WALL_DAILY_POSTS,
  WALL_DAILY_REPORTS,
  WALL_DAILY_REVEALS,
  WALL_PIN_MAX,
  type Role,
  type WallViewer,
} from '@utmmsc/shared';
import { decodeWallCursor, encodeWallCursor, type WallCursor } from '../../../domain/wall/cursor';
import { WallInputError, wallInputCode } from '../../../domain/wall/input';
import { effectiveWallMute, wallPostsLeft } from '../../../domain/wall/moderation';
import { wallItemDecision, type WallDecisionFacts, type WallReader } from '../../../domain/wall/shape';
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
 * wall_reveal_signed, only for a signed comment, whose author everyone already sees.
 * 第 6 节的错误表。提示为中文；网页端在 shared/api/errors/wall.ts 中补上英文。提示中不提及任何成员，也不会因内容是谁写的而不同：
 * 只有实名评论（所有人都已能看到其作者）才会让管理员收到 wall_moderation_outranked、让查看者收到 wall_reveal_signed。
 */
export const wallUnavailable = () => serviceUnavailable('wall_unavailable', '表白墙暂时不可用');
export const wallMuted = () => new ApiHttpError(403, 'wall_muted', '你已被禁言，暂时不能发表白、评论或心动');
export const wallDailyLimit = () => new ApiHttpError(429, 'wall_daily_limit', `24 小时内最多发 ${WALL_DAILY_POSTS} 条表白`);
export const wallPostNotFound = () => new ApiHttpError(404, 'wall_post_not_found', '这条表白不存在或已被隐藏');
export const wallCommentNotFound = () => new ApiHttpError(404, 'wall_comment_not_found', '这条评论不存在或已被隐藏');
export const wallMuteNotFound = () => new ApiHttpError(404, 'wall_mute_not_found', '这条禁言不存在');
export const wallNotPublished = () => conflict('wall_not_published', '这条表白还没上墙');
export const wallAlreadyHandled = () => conflict('wall_already_handled', '这条表白已经处理过了，请刷新');
export const wallClientIdConflict = () => conflict('wall_client_id_conflict', '这条内容已经发过了');
export const wallReportOwn = () => badRequest('wall_report_own', '不能投诉自己的内容');
export const wallReportLimit = () => new ApiHttpError(429, 'wall_report_limit', `24 小时内最多投诉 ${WALL_DAILY_REPORTS} 次`);
export const wallModerationOwn = () => new ApiHttpError(403, 'wall_moderation_own', '不能处理自己的内容');
export const wallModerationOutranked = () => new ApiHttpError(403, 'wall_moderation_outranked', '不能处理职位不低于你的成员的内容');
export const wallPinLimit = () => conflict('wall_pin_limit', `最多置顶 ${WALL_PIN_MAX} 条`);
export const wallRevealLimit = () => new ApiHttpError(429, 'wall_reveal_limit', `24 小时内最多查看 ${WALL_DAILY_REVEALS} 次作者`);
export const wallRevealSigned = () => badRequest('wall_reveal_signed', '实名评论无需查看作者');
export const wallForbidden = () => new ApiHttpError(403, 'wall_forbidden', '没有权限执行此操作');
export const wallReplyInvalid = () => badRequest('wall_reply_invalid', '无法回复这条评论');
export const wallInvalidCursor = () => badRequest('wall_invalid_cursor', '分页参数无效');
export const wallInvalidQuery = () => badRequest('wall_invalid_query', '请求参数无效');

/** Runs a domain reader and turns its refusal into a 400 with the code the route sends and the same text. */
/** 执行领域层的读取函数，把它的拒绝转换成接口错误码、文字相同的 400。 */
export function readInput<T>(read: () => T): T {
  try {
    return read();
  } catch (error) {
    if (error instanceof WallInputError) throw badRequest(wallInputCode(error.code), error.message);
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
 * Builds WallViewer from one batch: the effective mute, posts left today, 发布前审核, and capabilities from the
 * viewed role.
 * 用一个批次构建 WallViewer：实际生效的禁言、今天还能发的帖子数、发布前审核，以及按当前查看身份得出的权限。
 */
export async function loadWallSession(db: D1Database, member: MemberRow): Promise<WallSession> {
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const facts = await loadWallViewerFacts(db, member.id, nowIso, dayAgo(now));
  const mute = effectiveWallMute(facts.mutes, nowIso);
  const role = viewedRole(member);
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
    },
    writtenLastDay: facts.writtenLastDay,
  };
}

/**
 * Applies decideWallModeration to one item: 403 wall_forbidden without wall.moderate, 403 wall_moderation_own for
 * the moderator's own item, 403 wall_moderation_outranked only for a signed comment whose signer is not in a lower
 * tier. Anonymous items pass no author role, so their answer never depends on who wrote them.
 * 对一条内容应用 decideWallModeration：没有 wall.moderate 时返回 403 wall_forbidden；管理员自己的内容返回 403 wall_moderation_own；
 * 只有实名评论的署名者档位不低于操作者时才返回 403 wall_moderation_outranked。匿名内容不传入作者身份，因此结果从不取决于作者是谁。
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
