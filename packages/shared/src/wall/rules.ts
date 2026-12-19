/**
 * Rules of 表白墙 that the API enforces and the screens preview: who may moderate, reveal and audit, what text is
 * accepted, how anonymous commenters are named, and what counts as contact details.
 * 表白墙的规则，由接口执行，页面据此提前提示：谁能管理、查看作者和查看记录，接受什么样的文字，匿名评论者如何称呼，以及什么算联系方式。
 */
import { hasPermission, roleTier, type Role } from '../identity/roles';
import type { WallMuteDays } from './types';

/** Hide, restore, approve, reject, pin, mute and dismiss reports. */
/** 隐藏、恢复、通过、拒绝、置顶、禁言和驳回投诉。 */
export function canModerateWall(role: Role): boolean {
  return hasPermission(role, 'wall.moderate');
}

/** See who wrote one anonymous post or comment, with a written reason that every wall officer can read afterwards. */
/** 查看某条匿名帖子或评论的作者；必须写明理由，之后所有表白墙管理人员都能看到这条记录。 */
export function canRevealWall(role: Role): boolean {
  return hasPermission(role, 'wall.reveal');
}

/**
 * Read 操作记录. Every moderator reads it too, so a reveal or a hide is never done out of sight of the others.
 * 查看「操作记录」。所有管理员也都能查看，因此任何一次查看作者或隐藏都不会瞒着其他人。
 */
export function canReadWallLog(role: Role): boolean {
  return hasPermission(role, 'wall.audit') || hasPermission(role, 'wall.moderate');
}

/** Change 发布前审核. */
/** 修改「发布前审核」。 */
export function canManageWall(role: Role): boolean {
  return hasPermission(role, 'wall.manage');
}

export type WallModerationDecision = 'ok' | 'no_permission' | 'own' | 'outranked';

/**
 * Whether a member may act on a post or comment (hide, restore, reject, move, mute its author). Anonymous content
 * has no rank, so any moderator may act on it and the answer never hints at who wrote it. A signed post or comment
 * follows the club's usual rule: its author must sit in a lower tier, and only the system admin acts on anyone. A
 * moderator's own content is refused neutrally, so nobody moderates themself. `signedAuthorRole` is undefined for
 * anonymous content and null when a signed author's account no longer exists.
 * 成员能否处理一条帖子或评论（隐藏、恢复、拒绝、移动、禁言作者）。匿名内容没有职位高低，任何管理员都可以处理，返回结果也不会暗示作者是谁。
 * 实名帖子和实名评论沿用社团的一贯规则：作者的档位必须低于操作者，只有系统管理员可以处理任何人。管理员自己的内容一律以中性理由拒绝，
 * 因此没有人能处理自己的内容。匿名内容的 `signedAuthorRole` 为 undefined；实名作者账号已不存在时为 null。
 */
export function decideWallModeration(input: { actorRole: Role; own: boolean; signedAuthorRole?: Role | null }): WallModerationDecision {
  if (!canModerateWall(input.actorRole)) return 'no_permission';
  if (input.own) return 'own';
  if (input.signedAuthorRole === undefined || input.signedAuthorRole === null) return 'ok';
  if (input.actorRole === 'superadmin') return 'ok';
  return roleTier(input.signedAuthorRole) < roleTier(input.actorRole) ? 'ok' : 'outranked';
}

/**
 * Names of anonymous commenters, one per post: the first anonymous commenter on a post is 橘子, the next 青柠, and so
 * on, and the same member keeps the same name for every comment on that post. Alias 0 is the post's author.
 * 匿名评论者的称呼，每个帖子单独编号：帖子下第一位匿名评论者叫「橘子」，下一位叫「青柠」，依此类推；同一成员在同一帖子下始终用同一个称呼。
 * 编号 0 是帖子作者。
 */
export const WALL_ALIAS_NAMES: readonly { zh: string; en: string }[] = [
  { zh: '橘子', en: 'Tangerine' },
  { zh: '青柠', en: 'Lime' },
  { zh: '海盐', en: 'Sea Salt' },
  { zh: '松果', en: 'Pinecone' },
  { zh: '云朵', en: 'Cloud' },
  { zh: '薄荷', en: 'Mint' },
  { zh: '月亮', en: 'Moon' },
  { zh: '枫叶', en: 'Maple' },
  { zh: '白桃', en: 'Peach' },
  { zh: '山茶', en: 'Camellia' },
  { zh: '晚风', en: 'Breeze' },
  { zh: '蓝莓', en: 'Blueberry' },
  { zh: '麦穗', en: 'Wheat' },
  { zh: '星河', en: 'Galaxy' },
  { zh: '可可', en: 'Cocoa' },
  { zh: '雪梨', en: 'Pear' },
  { zh: '柚子', en: 'Pomelo' },
  { zh: '鲸鱼', en: 'Whale' },
  { zh: '纸鹤', en: 'Paper Crane' },
  { zh: '芝士', en: 'Cheese' },
  { zh: '雨滴', en: 'Raindrop' },
  { zh: '橡果', en: 'Acorn' },
  { zh: '烤栗', en: 'Chestnut' },
  { zh: '流萤', en: 'Firefly' },
];

/** 楼主 for alias 0; after the list runs out the names repeat with a number, e.g. 橘子 2. */
/** 编号 0 为「楼主」；名单用完后重复使用并加上数字，例如「橘子 2」。 */
export function wallAliasName(alias: number): { zh: string; en: string } {
  if (alias <= 0) return { zh: '楼主', en: 'OP' };
  const index = (alias - 1) % WALL_ALIAS_NAMES.length;
  const round = Math.floor((alias - 1) / WALL_ALIAS_NAMES.length);
  const base = WALL_ALIAS_NAMES[index] as { zh: string; en: string };
  return round === 0 ? base : { zh: `${base.zh} ${round + 1}`, en: `${base.en} ${round + 1}` };
}

/** Code points, so an emoji or a Chinese character counts once. */
/** 按码点计数，因此一个表情或一个汉字都只算一个字。 */
export function wallTextLength(text: string): number {
  return [...text].length;
}

/**
 * Trims, drops control and zero-width characters (keeping line breaks) and folds runs of blank lines into one, so a
 * post cannot be stretched into an empty wall of space.
 * 去掉首尾空白、控制字符和零宽字符（保留换行），并把连续的空行合并为一行，避免用大量空白占满墙面。
 */
export function normalizeWallText(text: string): string {
  let out = '';
  for (const ch of text.replace(/\r\n?/g, '\n')) {
    const code = ch.codePointAt(0) ?? 0;
    if (ch === '\n') out += ch;
    else if (code < 0x20 || (code >= 0x7f && code < 0xa0)) continue;
    else if (code === 0x200b || code === 0x200c || code === 0x200d || code === 0x2060 || code === 0xfeff) continue;
    else out += ch;
  }
  return out
    .split('\n')
    .map((line) => line.replace(/\s+$/u, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** The first line, cut to `max` code points with an ellipsis, for notices, the queue and the action log. */
/** 第一行，超过 `max` 个码点时截断并加省略号，用于消息、审核队列和操作记录。 */
export function wallExcerpt(text: string, max = 40): string {
  const line = (text.split('\n').find((part) => part.trim() !== '') ?? '').trim();
  const chars = [...line];
  return chars.length > max ? `${chars.slice(0, max).join('')}…` : line;
}

export type WallContactKind = 'phone' | 'email' | 'wechat' | 'qq' | 'social' | 'link';

// Chinese keywords are rarely followed by an ordinary Latin word, so the handle may follow directly, also after 号, 是
// or 为 (我的微信是 abc123, 微信号为abc123). vx and wx are not English words, so they work the same way when no letter
// comes right before them. English keywords are everyday words too ("line", "snap"), so they need a colon, "id",
// 号 or "is" before the handle.
// 中文关键词后面很少紧跟普通英文单词，因此账号可以直接跟在后面，也可以隔着「号」「是」「为」（我的微信是 abc123、微信号为abc123）。
// vx 和 wx 不是英文单词，只要前面不紧挨字母，也按同样方式处理。英文关键词本身也是常用词（如 line、snap），所以账号前必须有冒号、id、「号」或 is。
const CONTACT_PATTERNS: readonly [WallContactKind, RegExp][] = [
  ['email', /[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}/],
  ['link', /(?:https?:\/\/|www\.)\S+|\b[a-z0-9-]{2,}\.(?:com|cn|ca|net|org|io|me|xyz|top|cc|co|app|link)\b/],
  ['qq', /(?:\bqq|扣扣|企鹅)\s*号?\s*[:：]?\s*\d{5,}/],
  [
    'wechat',
    /(?:(?:微信|薇信|威信|徽信|v信|加v|(?:^|[^a-z])(?:vx|wx))\s*(?:号|id)?\s*(?:是|为)?\s*[:：]?)\s*[a-z][-_a-z0-9]{5,19}|\b(?:weixin|wechat)\b\s*(?:(?:id|号)\s*(?:is\s*)?[:：]?|[:：]|is)\s*[a-z][-_a-z0-9]{5,19}/,
  ],
  [
    'social',
    /(?:小红书|抖音)\s*号?\s*[:：]?\s*@?[a-z0-9._]{3,}|\b(?:ins|ig|instagram|snapchat|snap|discord|telegram|whatsapp|tg|line)\b\s*(?:(?:id|号)\s*[:：]?|[:：@])\s*@?[a-z0-9._]{3,}|(?:^|[^a-z0-9._])@[a-z0-9._]{3,30}/,
  ],
];

/**
 * Contact details in a text: phone and ID numbers (nine digits or more, spaces, dots, dashes or brackets allowed
 * between them), email addresses, links, and WeChat, QQ or social handles. Full-width characters count as their
 * ASCII forms. Whether a post that contains any waits for a moderator depends on its category and identity (see
 * wallPostHolds); a comment that contains any is refused. Each kind is listed once, in a fixed order.
 * 文字中的联系方式：电话或证件号码（九位及以上数字，中间可以有空格、点、横线或括号）、邮箱、链接，以及微信、QQ 或社交账号。
 * 全角字符按对应的半角字符处理。含有联系方式的帖子是否需要审核取决于分类和身份（见 wallPostHolds）；含有联系方式的评论会被拒绝。
 * 每种类型只列一次，顺序固定。
 */
export function findWallContacts(text: string): WallContactKind[] {
  const plain = text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\u200b-\u200d\u2060\ufeff]/g, '');
  const found = new Set<WallContactKind>();
  for (const run of plain.match(/\d(?:[ \-.()]{0,2}\d)+/g) ?? []) {
    if (run.replace(/\D/g, '').length >= 9) found.add('phone');
  }
  for (const [kind, pattern] of CONTACT_PATTERNS) if (pattern.test(plain)) found.add(kind);
  const order: WallContactKind[] = ['phone', 'email', 'wechat', 'qq', 'social', 'link'];
  return order.filter((kind) => found.has(kind));
}

/** When a mute of `days` placed at `now` ends; 'forever' for a mute until lifted. */
/** 在 `now` 施加、时长为 `days` 天的禁言何时结束；直到解除的禁言为 'forever'。 */
export function wallMuteUntil(days: WallMuteDays, now: Date): string | 'forever' {
  if (days === null) return 'forever';
  return new Date(now.getTime() + days * 24 * 60 * 60 * 1000).toISOString();
}
