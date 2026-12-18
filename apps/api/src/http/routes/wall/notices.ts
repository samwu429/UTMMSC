import { Hono } from 'hono';
import { canModerateWall, type WallBadgeResponse, type WallNoticesResponse } from '@utmmsc/shared';
import { toWallNotice } from '../../../domain/wall/shape';
import { viewedRole } from '../../../infrastructure/d1/members';
import { countUnreadWallNotices, listWallNotices, markWallNoticesRead } from '../../../infrastructure/d1/wall-notices';
import type { AppEnv } from '../../context';
import { memberRateLimit } from '../../middleware/rate-limit';
import { MINUTE, cursorOut, readCursor } from './common';

/** 表白墙消息: the list, marking all read, and the unread count. */
/** 表白墙消息：列表、全部标为已读和未读数。 */
export const noticeRoutes = new Hono<AppEnv>();

noticeRoutes.get('/notices', memberRateLimit('wall:notices', 120, MINUTE), async (c) => {
  const cursor = readCursor(c.req.query('cursor'));
  const member = c.get('member');
  const page = await listWallNotices(c.env.DB, member.id, canModerateWall(viewedRole(member)), cursor);
  const response: WallNoticesResponse = { notices: page.notices.map(toWallNotice), nextCursor: cursorOut(page.nextCursor) };
  return c.json(response);
});

noticeRoutes.post('/notices/read', memberRateLimit('wall:notices-read', 60, MINUTE), async (c) => {
  await markWallNoticesRead(c.env.DB, c.get('member').id, new Date().toISOString());
  return c.json({ ok: true });
});

noticeRoutes.get('/badge', memberRateLimit('wall:badge', 120, MINUTE), async (c) => {
  const response: WallBadgeResponse = { unread: await countUnreadWallNotices(c.env.DB, c.get('member').id) };
  return c.json(response);
});
