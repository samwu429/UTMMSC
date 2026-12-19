import { afterEach, describe, expect, it } from 'vitest';
import type { MemberSelf } from '@utmmsc/shared';
import { useSessionStore } from '../../../shared/session/store';
import { forgetWorkingMedia, remember, workingMediaSrc } from './MediaGrid';

/**
 * The grid remembers the first address that loaded for each object, token included. Those addresses belong to the
 * member and role they were signed for, so they go when either changes (PRIV-2).
 * 宫格会记住每个对象第一个加载成功的地址（包括令牌）。这些地址属于签发它们时的成员和身份，因此两者任何一个改变时都会清除（PRIV-2）。
 */

function member(id: string, role: MemberSelf['role'] = 'student'): MemberSelf {
  return { id, displayName: id, avatarKey: null, role } as MemberSelf;
}

const KEY = 'wall/aaaa.jpg';
const SRC = 'https://api.test/wall/media/aaaa.jpg?t=tok_a';

afterEach(() => {
  forgetWorkingMedia();
  useSessionStore.setState({ token: null, member: null, mediaToken: null });
});

describe('remembered media addresses', () => {
  it('are forgotten when the member signs out', () => {
    useSessionStore.setState({ token: 'tok', member: member('mem_a'), mediaToken: null });
    remember(KEY, SRC);
    expect(workingMediaSrc(KEY)).toBe(SRC);
    useSessionStore.setState({ token: null, member: null, mediaToken: null });
    expect(workingMediaSrc(KEY)).toBeNull();
  });

  it('are forgotten when another member signs in without a reload', () => {
    useSessionStore.setState({ token: 'tok_a', member: member('mem_a'), mediaToken: null });
    remember(KEY, SRC);
    useSessionStore.setState({ token: 'tok_b', member: member('mem_b'), mediaToken: null });
    expect(workingMediaSrc(KEY)).toBeNull();
  });

  it('are forgotten when the role changes, since a moderator’s token opens more', () => {
    useSessionStore.setState({ token: 'tok', member: member('mem_a', 'president'), mediaToken: null });
    remember(KEY, SRC);
    useSessionStore.setState({ member: member('mem_a', 'student') });
    expect(workingMediaSrc(KEY)).toBeNull();
  });

  it('stay while the same member and role carry on', () => {
    useSessionStore.setState({ token: 'tok', member: member('mem_a'), mediaToken: null });
    remember(KEY, SRC);
    useSessionStore.setState({ mediaToken: 'tok_media_2' });
    useSessionStore.setState({ member: { ...member('mem_a'), displayName: '新名字' } });
    expect(workingMediaSrc(KEY)).toBe(SRC);
  });
});
