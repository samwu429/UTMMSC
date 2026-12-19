import { useCallback, useEffect, useMemo, useState } from 'react';
import type { MomentMedia, WallMedia } from '@utmmsc/shared';
import { mediaRefreshDelay } from '../../../shared/media/mediaToken';
import { ImageViewer, type ViewerImage } from '../../chat/room/ImageViewer';
import { MediaGrid } from '../../moments/components/MediaGrid';
import { findMediaCell } from '../../moments/model';
import { wallImageToken, wallImageUrl, wallMediaUrl } from '../mediaUrl';
import { useWallStore } from '../state/wallStore';

/**
 * The photos of a wall post: the WeChat grid of 好友动态 over the previews, and the chat viewer over the originals.
 * Both load through GET /wall/media with the image's own token on the viewer's post that is not on the wall, else
 * the latest wall media token (WallState.mediaToken); the API checks the post on every image, so a photo shows only
 * while its post may be seen. A photo that fails to load renews the tokens once (renewMediaToken), and the cells
 * load again with the new ones.
 * 表白墙帖子的照片：用好友动态的微信式宫格显示预览图，用聊天的查看器显示原图。两者都通过 GET /wall/media 加载：查看者自己尚未上墙的
 * 帖子使用图片自己的令牌，其他使用最新的表白墙媒体令牌（WallState.mediaToken）；接口每次返回图片都会核对所属帖子，因此只有帖子可见时
 * 照片才会显示。照片加载失败时更新一次令牌（renewMediaToken），格子随后用新令牌重新加载。
 */

/** The grid's cell ids, kept apart from 好友动态's so a cell is never mistaken for a moment's. */
/** 宫格格子的 id，与好友动态的分开，格子因此不会被误认为是动态的。 */
function cellPostId(postId: string): string {
  return `wall:${postId}`;
}

/** WallMedia as the moments grid takes it: every wall image is a JPEG with a preview. */
/** 转换为好友动态宫格使用的格式：表白墙的每张图片都是带预览图的 JPEG。 */
export function wallGridMedia(media: readonly WallMedia[]): MomentMedia[] {
  return media.map((item) => ({ key: item.key, previewKey: item.previewKey, contentType: 'image/jpeg', kind: 'image', width: item.width, height: item.height, durationMs: null }));
}

/**
 * The address of a post's stored image (a photo or its preview, by key) with the token it loads with, or null while
 * there is none yet.
 * 帖子中已保存图片（照片或其预览图，按 key）的地址，带上它加载时使用的令牌；还没有令牌时为 null。
 */
function useWallUrlFor(media: readonly WallMedia[]): (key: string) => string | null {
  const token = useWallStore((s) => s.mediaToken);
  return useCallback(
    (key: string) => {
      const item = media.find((each) => each.key === key || each.previewKey === key);
      const use = item ? wallImageToken(item, token) : token;
      return use ? wallMediaUrl(key, use) : null;
    },
    [media, token],
  );
}

/** A photo failed to load: renew the tokens, at most once a minute (the store keeps to that). */
/** 照片加载失败：更新令牌，每分钟最多一次（由 store 控制）。 */
function renewAfterError() {
  void useWallStore.getState().renewMediaToken({ force: true });
}

/**
 * Keeps the wall's image links fresh while a wall page is shown: when it opens, when the app comes back to the
 * front, and shortly before the token's own expiry. The store asks only when the token is about to run out.
 * 表白墙页面显示期间保持图片链接有效：页面打开时、应用回到前台时，以及令牌自身过期之前不久。store 只在令牌即将过期时才请求。
 */
export function useWallMediaRenewal(): void {
  const token = useWallStore((s) => s.mediaToken);
  useEffect(() => {
    const renew = () => void useWallStore.getState().renewMediaToken();
    renew();
    const onVisible = () => {
      if (document.visibilityState === 'visible') renew();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('pageshow', renew);
    // Once more shortly before the token runs out, for a page left open on screen that long.
    // 令牌即将过期前再检查一次，用于一直开在屏幕上的页面。
    const timer = token ? setTimeout(renew, mediaRefreshDelay(token, Date.now())) : null;
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('pageshow', renew);
      if (timer !== null) clearTimeout(timer);
    };
  }, [token]);
}

/** Viewer ids from the keys, so a saved photo is named after its own key; the same scheme as 好友动态. */
/** 由 key 生成查看器 id，保存的照片按自己的 key 命名；与好友动态的做法相同。 */
function viewerId(key: string, index: number, taken: Set<number>): number {
  let hash = 0;
  for (let at = 0; at < key.length; at += 1) hash = (Math.imul(hash, 31) + key.charCodeAt(at)) >>> 0;
  let id = key ? hash % 2_000_000_000 : index;
  while (taken.has(id)) id += 1;
  taken.add(id);
  return id;
}

export interface WallPhotosProps {
  postId: string;
  media: readonly WallMedia[];
  /** Content width in px; measured from the parent when omitted. */
  /** 内容宽度（像素）；省略时按父元素测量。 */
  width?: number;
}

/**
 * The grid of a post's photos; a tap opens the viewer on that photo, which zooms out of its cell and back into it.
 * 帖子照片的宫格；点击某张照片在查看器中打开它，从格子中放大，关闭时缩回格子。
 */
export function WallPhotos({ postId, media, width }: WallPhotosProps) {
  const token = useWallStore((s) => s.mediaToken);
  const urlFor = useWallUrlFor(media);
  const gridMedia = useMemo(() => wallGridMedia(media), [media]);
  const [open, setOpen] = useState<{ index: number; rect: DOMRect | null } | null>(null);
  const close = useCallback(() => setOpen(null), []);
  if (media.length === 0) return null;
  return (
    <>
      <MediaGrid
        postId={cellPostId(postId)}
        media={gridMedia}
        mediaToken={token}
        urlFor={urlFor}
        width={width}
        onOpen={(index, rect) => setOpen({ index, rect })}
        onLoadError={renewAfterError}
      />
      {open ? <WallImageViewer postId={postId} media={media} startIndex={open.index} startRect={open.rect} onClose={close} /> : null}
    </>
  );
}

export interface WallImageViewerProps {
  postId: string;
  media: readonly WallMedia[];
  startIndex: number;
  startRect: DOMRect | null;
  onClose(): void;
}

/**
 * The post's photos in the chat viewer: the preview the grid already shows at once, then the original; swipe between
 * them; long press for 保存图片. A visible close button and which photo this is (2 / 4) sit along the top, since a
 * single tap closing it is not obvious, least of all on a desktop.
 * 用聊天查看器显示帖子的照片：先显示宫格已加载的预览图，再换成原图；左右滑动切换；长按可「保存图片」。顶部显示关闭按钮和当前是第几张
 * （2 / 4），因为单击即可关闭并不明显，在桌面端尤其如此。
 */
export function WallImageViewer({ postId, media, startIndex, startRect, onClose }: WallImageViewerProps) {
  const token = useWallStore((s) => s.mediaToken);
  const photos = useMemo(() => {
    const taken = new Set<number>();
    return media.map((item, index) => ({ index, item, image: { id: viewerId(item.key, index, taken), imageKey: item.key, width: item.width, height: item.height } as ViewerImage }));
  }, [media]);
  const byId = useMemo(() => new Map(photos.map((photo) => [photo.image.id, photo])), [photos]);
  const images = useMemo(() => photos.map((photo) => photo.image), [photos]);
  const start = photos[startIndex] ?? photos[0];

  const srcFor = useCallback(
    (image: ViewerImage, mediaToken: string | null) => {
      const photo = byId.get(image.id);
      return photo ? wallImageUrl(photo.item, mediaToken) : null;
    },
    [byId],
  );

  const placeholderFor = useCallback(
    (image: ViewerImage) => {
      const photo = byId.get(image.id);
      return photo ? wallImageUrl(photo.item, token, true) : null;
    },
    [byId, token],
  );

  // Closing shrinks into the cell where it is now; a cell scrolled out of sight fades instead.
  // 关闭时缩回格子当前的位置；格子已滚出屏幕时改为淡出。
  const thumbRect = useCallback(
    (id: number) => {
      const photo = byId.get(id);
      const rect = photo ? (findMediaCell(cellPostId(postId), photo.index)?.getBoundingClientRect() ?? null) : null;
      if (!rect || rect.bottom <= 0 || rect.top >= window.innerHeight || rect.width === 0) return null;
      return rect;
    },
    [byId, postId],
  );

  // The page behind scrolls the document, which a wheel over the fixed viewer would otherwise move.
  // 后面的页面滚动的是文档，滚轮在固定的查看器上滚动时本会带动它。
  useEffect(() => {
    const stop = (event: WheelEvent) => event.preventDefault();
    window.addEventListener('wheel', stop, { passive: false });
    return () => window.removeEventListener('wheel', stop);
  }, []);

  useEffect(() => {
    if (!start) onClose();
  }, [start, onClose]);

  if (!start) return null;
  return (
    <ImageViewer
      images={images}
      startId={start.image.id}
      startRect={startRect}
      mediaToken={token}
      thumbRect={thumbRect}
      onClose={onClose}
      srcFor={srcFor}
      placeholderFor={placeholderFor}
      controls
    />
  );
}
