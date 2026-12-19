import { Hono } from 'hono';
import { isMissingSchemaError } from '../../../infrastructure/d1/channels';
import type { AppEnv } from '../../context';
import { errorResponse } from '../../errors';
import { requireSession } from '../../middleware/session';
import { WallFieldError, wallUnavailable } from './common';
import { interactionRoutes } from './interactions';
import { mediaRoutes } from './media';
import { moderationRoutes } from './moderation';
import { noticeRoutes } from './notices';
import { postRoutes } from './posts';

/**
 * 表白墙, mounted at /wall. Every route needs a session, acts as the member's viewed role and has its own per-member
 * limit. No path has a bare /:id at the root, and there is no PUT, which CORS does not allow.
 * 表白墙，挂载在 /wall。每个接口都需要登录，按成员当前查看的身份执行，并有各自按成员计算的频率限制。
 * 根路径下没有单独的 /:id，也没有 CORS 不允许的 PUT。
 */
export const wallRoutes = new Hono<AppEnv>();

// Before migration 0020 every wall table is missing; answer that the wall is unavailable instead of 500. A refusal
// about one field also names it, which the shared error response has no room for.
// 迁移 0020 之前表白墙的表都不存在；此时回答表白墙暂时不可用，而不是 500。针对某个字段的拒绝还会写明字段，通用错误响应没有这个位置。
wallRoutes.onError((err, c) => {
  if (err instanceof WallFieldError) return c.json({ error: { code: err.code, message: err.message, field: err.field } }, err.status);
  return errorResponse(isMissingSchemaError(err) ? wallUnavailable() : err, c);
});

wallRoutes.use('*', requireSession);
wallRoutes.route('/', postRoutes);
wallRoutes.route('/', mediaRoutes);
wallRoutes.route('/', interactionRoutes);
wallRoutes.route('/', noticeRoutes);
wallRoutes.route('/', moderationRoutes);
