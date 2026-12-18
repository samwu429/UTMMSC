import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MemberSelf } from '@utmmsc/shared';
import { useSessionStore } from '../../shared/session/store';
import { bindWallRulesToSession, markWallRulesSeen, setWallRulesAgreed, wallRulesAgreed, wallRulesSeen } from './rulesConsent';

/** A localStorage for Node, so the flags can be read back. */
/** 供 Node 使用的 localStorage，以便读回这些标记。 */
function memoryStorage() {
  const items = new Map<string, string>();
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
    keys: () => [...items.keys()],
  };
}

function member(id: string): MemberSelf {
  return { id, displayName: id, role: 'student', realRole: 'student', actingRole: null, avatarKey: null } as unknown as MemberSelf;
}

describe('表白墙公约 on a shared device', () => {
  let storage: ReturnType<typeof memoryStorage>;
  let stop: () => void;

  beforeEach(() => {
    storage = memoryStorage();
    vi.stubGlobal('localStorage', storage);
    useSessionStore.setState({ token: 'tok', member: member('mem_a'), mediaToken: null });
    stop = bindWallRulesToSession();
  });

  afterEach(() => {
    stop();
    useSessionStore.setState({ token: null, member: null, mediaToken: null });
    vi.unstubAllGlobals();
  });

  it('records agreement when the box is ticked, not when a post goes up, and forgets it when unticked', () => {
    expect(wallRulesAgreed()).toBe(false);
    setWallRulesAgreed(true);
    expect(wallRulesAgreed()).toBe(true);
    expect(wallRulesSeen()).toBe(true);
    setWallRulesAgreed(false);
    expect(wallRulesAgreed()).toBe(false);
  });

  it('forgets both flags when the member signs out, so the next person learns nothing from them', () => {
    markWallRulesSeen();
    setWallRulesAgreed(true);
    useSessionStore.getState().clear();
    expect(wallRulesSeen()).toBe(false);
    expect(wallRulesAgreed()).toBe(false);
    expect(storage.keys().filter((key) => key.startsWith('utmmsc.wall.'))).toEqual([]);
  });

  it('forgets them when another member signs in, and on any fresh sign-in', () => {
    setWallRulesAgreed(true);
    useSessionStore.getState().setMember(member('mem_b'));
    expect(wallRulesAgreed()).toBe(false);

    useSessionStore.setState({ token: null, member: null, mediaToken: null });
    setWallRulesAgreed(true);
    useSessionStore.getState().setSession('tok2', member('mem_c'));
    expect(wallRulesAgreed()).toBe(false);
    expect(wallRulesSeen()).toBe(false);
  });

  it('keeps them for the same member, and never keys them by member', () => {
    setWallRulesAgreed(true);
    useSessionStore.getState().setMember({ ...member('mem_a'), role: 'president' });
    expect(wallRulesAgreed()).toBe(true);
    expect(storage.keys().some((key) => key.includes('mem_a'))).toBe(false);
  });
});
