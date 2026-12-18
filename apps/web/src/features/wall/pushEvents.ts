/**
 * A wall push arrived, in the browser (the service worker's utmmsc:wall message) or in the Android app (a
 * foreground push). NotificationBridge, which is always mounted, tells this module; an open wall page listens and
 * catches up. Kept apart from the wall store, so the bridge in the main bundle does not load the wall's pages.
 * 收到了一条表白墙推送：浏览器中是 Service Worker 发来的 utmmsc:wall 消息，安卓 App 中是前台推送。始终挂载的 NotificationBridge
 * 通知这个模块；已打开的表白墙页面监听它并及时更新。与表白墙 store 分开，主包里的 NotificationBridge 因此不会加载表白墙页面。
 */

type Listener = (postId: string | null) => void;

const listeners = new Set<Listener>();

/** Tells every open wall page; postId is the post the push is about, when it names one. */
/** 通知所有已打开的表白墙页面；postId 是推送所涉及的帖子（如果有）。 */
export function emitWallPush(postId: string | null): void {
  for (const listener of listeners) listener(postId);
}

/** Listens until the returned function is called. */
/** 开始监听，直到调用返回的函数为止。 */
export function onWallPush(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
