import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { MemberSelf, WallBadgeResponse } from '@utmmsc/shared';
import { useSessionStore } from '../../../shared/session/store';
import { WALL_BADGE_MIN_GAP_MS, bindWallBadgeToSession, createWallBadgeStore, type WallBadgeApi } from './badgeStore';

interface Deferred<T> {
  promise: Promise<T>;
  resolve(value: T): void;
  reject(error: unknown): void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function fakeApi() {
  const gets: Deferred<WallBadgeResponse>[] = [];
  const api: WallBadgeApi = {
    badge: () => {
      const reply = deferred<WallBadgeResponse>();
      gets.push(reply);
      return reply.promise;
    },
  };
  return { api, gets };
}

function signIn(id = 'mem_me') {
  useSessionStore.setState({ token: `tok_${id}`, member: { id, displayName: '我', avatarKey: null } as MemberSelf, mediaToken: null });
}

describe('wall badge store', () => {
  let clock = 0;
  const now = () => clock;

  beforeEach(() => {
    clock = 1_000_000;
    signIn();
  });

  afterEach(() => {
    useSessionStore.setState({ token: null, member: null, mediaToken: null });
  });

  it('loads the count and shares the answer for a few seconds unless forced', async () => {
    const { api, gets } = fakeApi();
    const store = createWallBadgeStore(api, now);
    void store.getState().refresh();
    gets[0]?.resolve({ unread: 3 });
    await flush();
    expect(store.getState()).toMatchObject({ unread: 3, loaded: true });
    void store.getState().refresh();
    expect(gets).toHaveLength(1);
    void store.getState().refresh({ force: true });
    expect(gets).toHaveLength(2);
    gets[1]?.resolve({ unread: 4 });
    await flush();
    clock += WALL_BADGE_MIN_GAP_MS;
    void store.getState().refresh();
    expect(gets).toHaveLength(3);
  });

  it('runs once more after a request in flight when a push forces a refresh meanwhile', async () => {
    const { api, gets } = fakeApi();
    const store = createWallBadgeStore(api, now);
    void store.getState().refresh();
    void store.getState().refresh({ force: true });
    expect(gets).toHaveLength(1);
    gets[0]?.resolve({ unread: 1 });
    await flush();
    expect(gets).toHaveLength(2);
    gets[1]?.resolve({ unread: 2 });
    await flush();
    expect(store.getState().unread).toBe(2);
  });

  it('keeps the count from 消息 over a poll that left before it', async () => {
    const { api, gets } = fakeApi();
    const store = createWallBadgeStore(api, now);
    void store.getState().refresh();
    store.getState().setUnread(0);
    gets[0]?.resolve({ unread: 5 });
    await flush();
    expect(store.getState().unread).toBe(0);
  });

  it('keeps the last value on failure and does nothing while signed out', async () => {
    const { api, gets } = fakeApi();
    const store = createWallBadgeStore(api, now);
    void store.getState().refresh();
    gets[0]?.resolve({ unread: 2 });
    await flush();
    void store.getState().refresh({ force: true });
    gets[1]?.reject(new TypeError('offline'));
    await flush();
    expect(store.getState().unread).toBe(2);
    useSessionStore.setState({ token: null, member: null });
    await store.getState().refresh({ force: true });
    expect(gets).toHaveLength(2);
  });

  it('empties on sign-out and ignores answers that arrive after it', async () => {
    const { api, gets } = fakeApi();
    const store = createWallBadgeStore(api, now);
    const unbind = bindWallBadgeToSession(store);
    void store.getState().refresh();
    gets[0]?.resolve({ unread: 2 });
    await flush();
    void store.getState().refresh({ force: true });
    useSessionStore.setState({ token: null, member: null });
    expect(store.getState()).toMatchObject({ unread: 0, loaded: false });
    gets[1]?.resolve({ unread: 7 });
    await flush();
    expect(store.getState().unread).toBe(0);
    unbind();
  });
});
