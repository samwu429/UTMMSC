import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useNavigationType, type Location } from 'react-router-dom';

/** True when there is an in-app page to return to, rather than a page opened straight from a link or a push. */
/** 存在可返回的站内页面时为 true，而不是直接从链接或推送打开的页面。 */
function canGoBack(location: Location): boolean {
  if (location.key === 'default') return false;
  const index = (window.history.state as { idx?: unknown } | null)?.idx;
  return typeof index !== 'number' || index > 0;
}

/**
 * Back for a wall page: the previous page when there is one, so the wall underneath comes back at the same place,
 * otherwise `fallback` in place of this page.
 * 表白墙页面的返回：有上一页时回到上一页，下面的表白墙回到原来的位置；否则用 `fallback` 替换当前页面。
 */
export function useWallBack(fallback: string): () => void {
  const navigate = useNavigate();
  const location = useLocation();
  return useCallback(() => {
    if (canGoBack(location)) navigate(-1);
    else navigate(fallback, { replace: true });
  }, [fallback, location, navigate]);
}

/**
 * Leaves the page once the sheet that was just closed has taken its own history entry off. Going back in the same
 * task would only remove that entry and the page would stay, so this waits for its popstate; a sheet whose entry
 * was never pushed pops nothing, which the timer covers.
 * 等刚关闭的菜单撤掉它自己的历史记录之后再离开页面。在同一任务中返回只会撤掉那条记录，页面仍会留下，因此这里等待它的 popstate；
 * 从未压入记录的菜单不会触发返回，由定时器兜底。
 */
export function backAfterSheet(goBack: () => void): void {
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    window.removeEventListener('popstate', onPop);
    clearTimeout(timer);
    goBack();
  };
  // The overlay history handles the same popstate first, so the next step waits one task.
  // 浮层历史记录先处理同一个 popstate，因此下一步等待一个任务。
  const onPop = () => {
    setTimeout(finish, 0);
  };
  window.addEventListener('popstate', onPop);
  const timer = setTimeout(finish, 600);
}

/** The reader's place per wall page, for this session. */
/** 本次会话中每个表白墙页面的阅读位置。 */
const places = new Map<string, number>();

/**
 * Keeps the reader's place on a document-scrolled wall page: coming back (Back) to it restores where they were once
 * the list is ready; arriving afresh opens at the top. The browser's own restoration is off while mounted.
 * 在按文档滚动的表白墙页面上保持阅读位置：通过返回回到页面时，列表就绪后恢复到原来的位置；重新进入时从顶部打开。
 * 挂载期间关闭浏览器自带的滚动恢复。
 */
export function useWallScroll(key: string, ready: boolean): void {
  const navigationType = useNavigationType();
  const [restore] = useState(() => navigationType === 'POP');
  const lastY = useRef<number | null>(null);

  useLayoutEffect(() => {
    const history = window.history;
    history.scrollRestoration = 'manual';
    return () => {
      history.scrollRestoration = 'auto';
      if (lastY.current !== null) places.set(key, lastY.current);
      window.scrollTo(0, 0);
    };
  }, [key]);

  useLayoutEffect(() => {
    if (!ready) return;
    const saved = restore ? (places.get(key) ?? 0) : 0;
    window.scrollTo(0, saved);
    lastY.current = saved;
    const remember = () => {
      lastY.current = Math.max(0, window.scrollY);
    };
    window.addEventListener('scroll', remember, { passive: true });
    return () => window.removeEventListener('scroll', remember);
  }, [key, ready, restore]);
}
