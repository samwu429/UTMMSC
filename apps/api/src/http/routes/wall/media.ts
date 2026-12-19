import { Hono, type Context } from 'hono';
import { canModerateWall, WALL_IMAGE_DIMENSION_MAX, WALL_IMAGE_MAX_BYTES, type WallUploadResponse } from '@utmmsc/shared';
import { bytesToHex, randomBytes } from '../../../domain/crypto/encoding';
import { sniffJpeg } from '../../../domain/media/image-sniff';
import { stripJpegMetadata } from '../../../domain/media/jpeg-strip';
import { readWallMediaToken, type WallMediaAccess } from '../../../domain/wall/media-token';
import { effectiveWallMute } from '../../../domain/wall/moderation';
import { isMissingSchemaError } from '../../../infrastructure/d1/channels';
import { findMemberById, viewedRole } from '../../../infrastructure/d1/members';
import { canSeeWallMedia, countWallUploadsSince, insertWallUpload, WALL_DAILY_UPLOADS, type WallMediaGrant } from '../../../infrastructure/d1/wall-media';
import { loadWallViewerFacts } from '../../../infrastructure/d1/wall-posts';
import { mediaObjectResponse, putObject } from '../../../infrastructure/r2/objects';
import { requireBucket } from '../../bindings';
import type { AppEnv } from '../../context';
import { notFound } from '../../errors';
import { memberRateLimit } from '../../middleware/rate-limit';
import { MINUTE, dayAgo, wallMediaInvalid, wallMuted, wallUploadLimit, wallUploadTooLarge, wallUploadType } from './common';

/**
 * Wall images. POST /wall/media stores one JPEG (a photo or its preview) for a post not written yet; GET
 * /wall/media/:name serves it, mounted in app.ts before the session-protected /wall routes, because image tags cannot
 * send the session header and present a wall media token instead: the member's (published posts), a moderator's
 * (any post they may review) or one the author got with their own image (that image only).
 * 表白墙图片。POST /wall/media 为尚未发布的帖子保存一张 JPEG（照片或其预览图）；GET /wall/media/:name 提供图片，在 app.ts 中挂载在
 * 需要登录的 /wall 接口之前，因为图片标签无法附带会话头，改为出示表白墙媒体令牌：成员的（已发布的帖子）、管理员的（可以审核的任何帖子），
 * 或作者随自己的图片拿到的（仅限那一张）。
 */
export const mediaRoutes = new Hono<AppEnv>();

/** How long a browser may keep a wall image: an hour, so a hidden post's images stop showing soon after. */
/** 浏览器可以缓存表白墙图片的时长：一小时，因此被隐藏的帖子的图片很快就不再显示。 */
export const WALL_MEDIA_CACHE = 'private, max-age=3600';

/** The URL name of a wall image: 32 lower-case hex digits and .jpg (wallMediaName of a WALL_MEDIA_KEY_PATTERN key). */
/** 表白墙图片在网址中的名称：32 位小写十六进制数字加 .jpg（WALL_MEDIA_KEY_PATTERN 键的 wallMediaName）。 */
const WALL_MEDIA_NAME = /^[0-9a-f]{32}\.jpg$/;

/**
 * One JPEG, sent as the raw body with Content-Type image/jpeg, at most WALL_IMAGE_MAX_BYTES and
 * WALL_IMAGE_DIMENSION_MAX on each side. Its metadata segments are stripped (EXIF with GPS, XMP, IPTC, comments)
 * before it is stored under a random key that carries no member id. The upload row is written before the object, so a
 * file no post ever uses is always found and deleted by the cron. Muted members cannot upload; limited per member,
 * since a campus network shares one address, and to WALL_DAILY_UPLOADS in 24 hours (429 wall_upload_limit), counted
 * in D1 so it holds across isolates and is checked again by the insert itself.
 * 一张 JPEG，以原始请求体发送，Content-Type 为 image/jpeg，最多 WALL_IMAGE_MAX_BYTES，每边最多 WALL_IMAGE_DIMENSION_MAX。
 * 保存前先去掉元数据标记段（带 GPS 的 EXIF、XMP、IPTC、注释），保存在不含成员 id 的随机键下。上传记录先于对象写入，
 * 因此没有帖子使用的文件总能被定时任务找到并删除。被禁言的成员不能上传；按成员限制频率，因为校园网共用一个地址；24 小时内最多
 * WALL_DAILY_UPLOADS 次（429 wall_upload_limit），在 D1 中计数，因此跨实例也有效，写入语句本身还会再核对一次。
 */
mediaRoutes.post('/media', memberRateLimit('wall:upload', 30, MINUTE), async (c) => {
  const contentType = (c.req.header('content-type') ?? '').split(';')[0]?.trim().toLowerCase();
  if (contentType !== 'image/jpeg') throw wallUploadType();
  const declared = Number(c.req.header('content-length') ?? '0');
  if (declared > WALL_IMAGE_MAX_BYTES) throw wallUploadTooLarge();
  const db = c.env.DB;
  const member = c.get('member');
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const since = dayAgo(now);
  const [facts, uploads] = await Promise.all([loadWallViewerFacts(db, member.id, nowIso, since), countWallUploadsSince(db, member.id, since)]);
  if (effectiveWallMute(facts.mutes, nowIso)) throw wallMuted();
  if (uploads >= WALL_DAILY_UPLOADS) throw wallUploadLimit();
  const bytes = new Uint8Array(await c.req.arrayBuffer());
  if (bytes.byteLength > WALL_IMAGE_MAX_BYTES) throw wallUploadTooLarge();
  const image = bytes.byteLength > 0 ? sniffJpeg(bytes) : null;
  if (!image || image.width > WALL_IMAGE_DIMENSION_MAX || image.height > WALL_IMAGE_DIMENSION_MAX) throw wallMediaInvalid();
  let clean: Uint8Array;
  try {
    clean = stripJpegMetadata(bytes);
  } catch {
    throw wallMediaInvalid();
  }
  const bucket = requireBucket(c.env);
  const key = `wall/${bytesToHex(randomBytes(16))}.jpg`;
  const recorded = await insertWallUpload(db, { key, memberId: member.id, width: image.width, height: image.height, bytes: clean.byteLength, now: nowIso, since });
  if (!recorded) throw wallUploadLimit();
  await putObject(bucket, key, clean, 'image/jpeg');
  const response: WallUploadResponse = { key, width: image.width, height: image.height };
  return c.json(response, 201);
});

/**
 * What a valid token opens, or null when it opens nothing. A member or moderator token needs its member still active;
 * a moderator token opens every post only while the member's viewed role still holds wall.moderate, and after that
 * only what a member token opens. An own token names one image and needs no member.
 * 有效令牌可以打开的范围；什么也打不开时为 null。成员令牌和管理员令牌要求其成员仍然在用；管理员令牌只在成员当前查看的身份仍持有
 * wall.moderate 时能打开所有帖子，之后只能打开成员令牌能打开的内容。本人令牌指明一张图片，不需要核对成员。
 */
async function grantOf(db: D1Database, access: WallMediaAccess): Promise<WallMediaGrant | null> {
  if (access.kind === 'own') return { scope: 'own', key: access.key };
  const member = await findMemberById(db, access.memberId);
  if (!member || member.status !== 'active') return null;
  return access.kind === 'moderator' && canModerateWall(viewedRole(member)) ? { scope: 'any' } : { scope: 'published' };
}

/**
 * GET /wall/media/:name?t=<token>. The token is one of three kinds (domain/wall/media-token.ts): a member's
 * WallViewer.mediaToken opens the images of published posts every member may see; a moderator's opens those of every
 * post that is not deleted; an own token (WallMedia.token, on the author's posts that are not published) opens one
 * image and its preview. So no token ever answers whether its holder wrote a post that is not on the wall. Never a
 * deleted post, and never an upload no post uses. A bad or expired token, an unknown name, a disabled member and
 * every image the token does not open all answer the same 404, so the route never tells which keys exist. Cached
 * privately for an hour.
 * GET /wall/media/:name?t=<令牌>。令牌有三种（domain/wall/media-token.ts）：成员的 WallViewer.mediaToken 能打开所有成员都能看到的
 * 已发布帖子的图片；管理员的能打开所有未删除帖子的图片；本人令牌（WallMedia.token，只在作者尚未发布的帖子上）只能打开一张图片及其预览图。
 * 因此任何令牌都无法回答其持有者是否写了某条不在墙上的帖子。已删除的帖子一律不行，尚未被帖子使用的上传也不行。令牌错误或过期、名称未知、
 * 成员已停用，以及令牌打不开的任何图片，都返回同样的 404，因此接口从不透露哪些键存在。浏览器私有缓存一小时。
 */
export async function serveWallMedia(c: Context<AppEnv>): Promise<Response> {
  const gone = () => notFound('图片不存在');
  const name = c.req.param('name') ?? '';
  if (!WALL_MEDIA_NAME.test(name)) throw gone();
  const access = await readWallMediaToken(c.env.SESSION_SECRET, c.req.query('t') ?? '');
  if (!access) throw gone();
  const key = `wall/${name}`;
  let allowed = false;
  try {
    const grant = await grantOf(c.env.DB, access);
    allowed = grant !== null && (await canSeeWallMedia(c.env.DB, key, grant));
  } catch (err) {
    // Before migration 0021 there is no image to serve.
    // 迁移 0021 之前没有任何图片可提供。
    if (isMissingSchemaError(err)) throw gone();
    throw err;
  }
  if (!allowed || !c.env.FILES) throw gone();
  const response = await mediaObjectResponse(c.env.FILES, key, c.req.raw, { cacheControl: WALL_MEDIA_CACHE });
  if (!response) throw gone();
  return response;
}
