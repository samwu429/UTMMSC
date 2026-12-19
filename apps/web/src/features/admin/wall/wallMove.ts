import {
  WALL_CATEGORIES,
  WALL_CATEGORY_SPECS,
  isWallKindOf,
  wallExpiresAt,
  wallFieldsFor,
  wallResolvedLabel,
  wallStateOf,
  wallThemeFor,
  type WallCategory,
  type WallDetailField,
  type WallDetails,
  type WallKind,
  type WallPost,
} from '@utmmsc/shared';
import type { Pair } from './wallLabels';

/**
 * 移到其他分类 without the screens: which categories a post may go to, what it loses there, and the post as the
 * server leaves it after the move (POST /wall/moderation/posts/:id/move). The server decides with the same rules
 * and refuses the rest (wall_move_identity, wall_move_media); this only keeps the sheet from offering them. Pure, so
 * it is tested in Node.
 * 不含界面的「移到其他分类」：帖子可以移到哪些分类，移过去会失去什么，以及移动之后服务器上帖子的样子（POST /wall/moderation/posts/:id/move）。
 * 服务器按同样的规则决定，并拒绝其余的移动（wall_move_identity、wall_move_media）；这里只是让弹出层不提供这些选项。纯函数，可以在 Node 中测试。
 */

export interface WallMoveTarget {
  category: WallCategory;
  kind: WallKind;
}

/**
 * Why a post cannot go to a category: signed_only, an anonymous post into a category that is signed only (it would
 * suddenly need an author nobody may show); media, more images than the category takes.
 * 帖子不能移到某个分类的原因：signed_only，匿名帖不能移到只能实名的分类（那里需要显示作者，而匿名帖的作者谁也不能显示）；
 * media，图片数超过该分类的上限。
 */
export type WallMoveBlock = 'signed_only' | 'media';

export function wallMoveBlock(post: Pick<WallPost, 'anonymous' | 'media'>, category: WallCategory): WallMoveBlock | null {
  const spec = WALL_CATEGORY_SPECS[category];
  if (post.anonymous && spec.identity === 'signed_only') return 'signed_only';
  if (post.media.length > spec.maxImages) return 'media';
  return null;
}

/** Every category in chip order, with why the post cannot go there (null when it can). */
/** 按分类标签顺序列出每个分类，以及帖子不能移过去的原因（可以移动时为 null）。 */
export function wallMoveChoices(post: Pick<WallPost, 'anonymous' | 'media'>): { category: WallCategory; block: WallMoveBlock | null }[] {
  return WALL_CATEGORIES.map((category) => ({ category, block: wallMoveBlock(post, category) }));
}

/** A move the server would take: a kind of that category, somewhere the post may go, and not where it already is. */
/** 服务器会接受的移动：该分类下的小类、帖子可以去的分类，并且不是它现在所在的位置。 */
export function canMoveTo(post: Pick<WallPost, 'category' | 'kind' | 'anonymous' | 'media'>, target: WallMoveTarget): boolean {
  if (!isWallKindOf(target.category, target.kind)) return false;
  if (target.category === post.category && target.kind === post.kind) return false;
  return wallMoveBlock(post, target.category) === null;
}

/** The fields of the post the target does not take, which the move drops. */
/** 帖子中目标分类不接受的字段，移动时会被丢弃。 */
export function wallMoveDroppedFields(post: Pick<WallPost, 'details'>, target: WallMoveTarget): WallDetailField[] {
  const kept = new Set(wallFieldsFor(target.category, target.kind).map((rule) => rule.field));
  return (Object.keys(post.details) as WallDetailField[]).filter((field) => post.details[field] !== undefined && !kept.has(field));
}

/** Why a category is not offered, in both languages. */
/** 某个分类不可选的原因，中英文各一。 */
export function wallMoveBlockLabel(block: WallMoveBlock, category: WallCategory, imageCount: number): Pair {
  if (block === 'signed_only') return ['只能实名，匿名帖不能移过去', 'Signed only; an anonymous post cannot go here'];
  const max = WALL_CATEGORY_SPECS[category].maxImages;
  if (max === 0) return [`不能带图片，这条有 ${imageCount} 张`, `Takes no images; this post has ${imageCount}`];
  return [`最多 ${max} 张图片，这条有 ${imageCount} 张`, `Takes ${max} images at most; this post has ${imageCount}`];
}

/**
 * Whether a post has been on the wall, so a move counts its expiry again: published, or hidden (a hidden post was
 * always published first). The server counts again whenever the post has a feed time, which is the same set; a
 * pending or rejected post keeps the expiry it has.
 * 帖子是否上过墙，移动时因此要重新计算过期时间：已发布，或已隐藏（被隐藏的帖子一定先发布过）。服务器只要帖子有上墙时间就重新计算，范围相同；
 * 待审核或未通过的帖子保留原来的过期时间。
 */
function wasOnWall(post: Pick<WallPost, 'status'>): boolean {
  return post.status === 'published' || post.status === 'hidden';
}

/**
 * The post as the server leaves it after a move: the new category and kind, its fields cut to what they take, the
 * colour the new category shows, the 已出 mark kept only where the new kind has that wording, and for a post that
 * has been on the wall (published or hidden) the expiry counted again from when it reached the wall or was last
 * bumped. Title, 致 line, text, images and author stay. Holds stay here too, but the server may work them out again
 * for the new category, so the lists load again after a move (wallData) rather than trust these. The server keeps
 * the poster's own colour choice, which a card does not carry; a post moved into 表白 or 树洞 keeps the colour it
 * showed until the list loads again.
 * 移动之后服务器上帖子的样子：新的分类和小类，字段裁剪为新分类接受的部分，新分类显示的颜色，只有新小类也有「已出」这类说法时才保留已解决标记；
 * 上过墙的帖子（已发布或已隐藏）从上墙或最近一次擦亮的时间重新计算过期时间。标题、「致」一行、正文、图片和作者都保持不变。审核原因在这里也不变，
 * 但服务器可能按新分类重新判断，因此移动之后列表会重新加载（wallData），而不是沿用这里的审核原因。服务器保存的是发帖人自己选的颜色，卡片上
 * 没有这个信息；移到「表白」或「树洞」的帖子在列表重新加载之前沿用原来显示的颜色。
 */
export function movedPost(post: WallPost, target: WallMoveTarget, now: Date): WallPost {
  const spec = WALL_CATEGORY_SPECS[target.category];
  const dropped = new Set(wallMoveDroppedFields(post, target));
  const details: WallDetails = {};
  for (const [field, value] of Object.entries(post.details)) {
    if (value !== undefined && !dropped.has(field as WallDetailField)) (details as Record<string, unknown>)[field] = value;
  }
  const resolvable = wallResolvedLabel(target.category, target.kind) !== null;
  const resolvedAt = resolvable ? post.resolvedAt : null;
  const expiresAt = wasOnWall(post) ? wallExpiresAt(target.category, details, new Date(post.bumpedAt ?? post.createdAt)) : post.expiresAt;
  return {
    ...post,
    category: target.category,
    kind: target.kind,
    details,
    theme: wallThemeFor(target.category, post.theme),
    resolvedAt,
    expiresAt,
    state: wallStateOf({ resolvedAt, expiresAt }, now),
    canLike: post.canInteract && !spec.listing,
    canResolve: post.canResolve && resolvable,
    canBump: post.canBump && spec.bumpable,
  };
}
