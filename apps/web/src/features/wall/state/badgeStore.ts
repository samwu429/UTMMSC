import type { WallBadgeResponse } from '@utmmsc/shared';
import { useEffect } from 'react';
import { create } from 'zustand';
import { isOnScreen, onScreenChange } from '../../../shared/native/onScreen';
import { useSessionStore } from '../../../shared/session/store';
import { wallApi } from '../api';
import { bindWallRulesToSession } from '../rulesConsent';

export interface WallBadgeState {
  /** Unread wall notices: the red count of the 表白墙 row, the 消息 bell, and part of the 发现 tab badge. */
  /** 未读的表白墙消息：「表白墙」一行、「消息」铃铛上的红色数字，也计入「发现」标签的角标。 */
  unread: number;
  /** True once GET /wall/badge answered for this sign-in. */
  /** 本次登录中 GET /wall/badge 已返回过时为 true。 */
  loaded: boolean;
  /**
   * GET /wall/badge, at most once every few seconds unless forced. Failures keep the last value. Callers: AppShell
   * mount, focus, coming back on screen, online, every /discover mount, the wall pages, and every wall push.
   * GET /wall/badge，除非 force，否则几秒内最多一次。失败时保留上次的值。调用方：AppShell 挂载、获得焦点、回到屏幕上、恢复联网、
   * 每次打开 /discover、表白墙各页面，以及每条表白墙推送。
   */
  refresh(options?: { force?: boolean }): Promise<void>;
  /** 消息 marked the notices read; the count shows at once and wins over a GET that left before. */
  /** 「消息」已把消息标为已读；数字立即生效，并覆盖在此之前发出的 GET 的结果。 */
  setUnread(unread: number): void;
  /** Sign-out. */
  /** 退出登录。 */
  reset(): void;
}

/** Calls the badge needs; tests pass a fake. */
/** 角标需要的接口调用；测试时传入替身。 */
export interface WallBadgeApi {
  badge(): Promise<WallBadgeResponse>;
}

/** Unforced refreshes closer together than this share the last answer. */
/** 间隔短于此的非强制刷新沿用上一次的结果。 */
export const WALL_BADGE_MIN_GAP_MS = 5_000;

/**
 * The wall's unread count. A count set here (notices read) wins over any GET that started before it, so a slow
 * answer never brings an old count back; every async answer is ignored after a sign-out.
 * 表白墙的未读数。在这里设置的数字（消息已读）覆盖在它之前开始的 GET 的结果，慢一步的回复不会把旧的数字带回来；退出登录后所有异步
 * 返回都会被忽略。
 */
export function createWallBadgeStore(api: WallBadgeApi, now: () => number = Date.now) {
  let generation = 0;
  let seq = 0;
  let inflight: Promise<void> | null = null;
  let again = false;
  let lastStartedAt: number | null = null;
  let mark: { seq: number; unread: number } | null = null;

  return create<WallBadgeState>()((set, get) => {
    function load(): Promise<void> {
      const startGeneration = generation;
      const startSeq = seq;
      lastStartedAt = now();
      return api
        .badge()
        .then((res) => {
          if (startGeneration !== generation) return;
          let unread = Math.max(0, Math.floor(res.unread));
          if (mark && startSeq < mark.seq) unread = Math.min(unread, mark.unread);
          if (!get().loaded || get().unread !== unread) set({ unread, loaded: true });
        })
        .catch(() => {
          // The badge keeps its last value; the next trigger tries again.
          // 角标保留上次的值；下一次触发时再试。
        })
        .finally(() => {
          if (startGeneration !== generation) return;
          inflight = null;
          if (again) {
            again = false;
            inflight = load();
          }
        });
    }

    function refresh(options: { force?: boolean } = {}): Promise<void> {
      if (!useSessionStore.getState().token) return Promise.resolve();
      if (inflight) {
        // A forced refresh follows something the request in flight may predate, such as a push, so it runs again.
        // 强制刷新针对的变化（例如一条推送）可能晚于正在进行的请求，所以之后再请求一次。
        if (options.force) again = true;
        return inflight;
      }
      if (!options.force && lastStartedAt !== null && get().loaded && now() - lastStartedAt < WALL_BADGE_MIN_GAP_MS) return Promise.resolve();
      inflight = load();
      return inflight;
    }

    return {
      unread: 0,
      loaded: false,
      refresh,
      setUnread: (unread) => {
        const value = Math.max(0, Math.floor(unread));
        seq += 1;
        mark = { seq, unread: value };
        if (get().unread !== value) set({ unread: value });
      },
      reset: () => {
        generation += 1;
        inflight = null;
        again = false;
        lastStartedAt = null;
        mark = null;
        set({ unread: 0, loaded: false });
      },
    };
  });
}

export type WallBadgeStore = ReturnType<typeof createWallBadgeStore>;

/** Empties the badge when the member signs out or another member signs in. Returns the unsubscribe function. */
/** 成员退出或换了一个成员登录时清空角标。返回取消订阅的函数。 */
export function bindWallBadgeToSession(store: WallBadgeStore): () => void {
  return useSessionStore.subscribe((state, prev) => {
    const signedOut = prev.token !== null && state.token === null;
    const switched = prev.member !== null && state.member !== null && prev.member.id !== state.member.id;
    if (signedOut || switched) store.getState().reset();
  });
}

export const useWallBadge = createWallBadgeStore(wallApi);
bindWallBadgeToSession(useWallBadge);
// The badge is the one wall module the app shell always loads, so the rules flags are bound to the session here:
// they must be forgotten on a sign-out even when no wall page was opened since the app started.
// 角标是应用外壳始终加载的唯一表白墙模块，所以公约标记在这里与会话绑定：即使应用启动后没有打开过表白墙页面，退出登录时也必须清除它们。
bindWallRulesToSession();

/**
 * Keeps the wall badge fresh while mounted: on mount, when the page comes back on screen or is focused, and when
 * the network returns. Pushes are handled once, app-wide, by NotificationBridge. AppShell mounts it once.
 * 挂载期间保持表白墙角标最新：挂载时、页面回到屏幕上或获得焦点时，以及网络恢复时。推送由 NotificationBridge 在全应用范围内统一处理。
 * 由 AppShell 挂载一次。
 */
export function useWallBadgeSync(): void {
  useEffect(() => {
    const refresh = (force = false) => void useWallBadge.getState().refresh(force ? { force: true } : undefined);
    refresh();
    const stopScreen = onScreenChange((onScreen) => {
      if (onScreen) refresh();
    });
    const onFocus = () => {
      if (isOnScreen()) refresh();
    };
    const onOnline = () => refresh(true);
    window.addEventListener('focus', onFocus);
    window.addEventListener('online', onOnline);
    return () => {
      stopScreen();
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('online', onOnline);
    };
  }, []);
}
