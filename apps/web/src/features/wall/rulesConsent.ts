import { safeLocalStorage } from '../chat/state/safeStorage';
import { useSessionStore } from '../../shared/session/store';

/**
 * 表白墙公约 on this device: whether the rules were shown, and whether the member ticked 我已阅读并遵守. Both are plain
 * device flags, never keyed by member, and both go whenever the signed-in member changes (sign-in, sign-out,
 * another member), so a flag never tells the next person on a shared phone what the last one did on the wall.
 * Agreeing is recorded when the box is ticked, not when a post goes up, so the flag never means "posted".
 * 本设备上的表白墙公约：公约是否已显示过，成员是否已勾选「我已阅读并遵守」。两者都是普通的设备标记，从不按成员区分，并且在登录成员改变时
 * （登录、退出、换成其他成员）一并清除，因此在共用的手机上，标记不会让下一个人知道上一个人在表白墙做过什么。
 * 同意在勾选时记录，而不是在帖子发出后记录，因此这个标记从不表示「发过帖子」。
 */

const RULES_SEEN = 'utmmsc.wall.rulesSeen';
const RULES_AGREED = 'utmmsc.wall.rulesAgreed';
/**
 * The version of 表白墙公约 a flag records. v2 (the wall for every category) changed the rules, so a flag from v1 no
 * longer counts and everyone sees the new rules once.
 * 标记所对应的公约版本。v2（涵盖所有分类的表白墙）修改了公约，因此 v1 的标记不再有效，每个人都会再看一次新公约。
 */
const RULES_VERSION = '2';

/** The rules were shown on this device since the member signed in; the first visit shows them. */
/** 成员登录后本设备上已经显示过公约；第一次进入时会显示。 */
export function wallRulesSeen(): boolean {
  return safeLocalStorage.getItem(RULES_SEEN) === RULES_VERSION;
}

export function markWallRulesSeen(): void {
  safeLocalStorage.setItem(RULES_SEEN, RULES_VERSION);
}

/** The member ticked 我已阅读并遵守 in the composer, so later posts skip the box until the member changes. */
/** 成员已在发帖页面勾选「我已阅读并遵守」，在登录成员改变之前，之后发帖时不再需要勾选。 */
export function wallRulesAgreed(): boolean {
  return safeLocalStorage.getItem(RULES_AGREED) === RULES_VERSION;
}

/** The box was ticked (true) or cleared again (false). Ticking it also counts as having seen the rules. */
/** 勾选（true）或取消勾选（false）。勾选也视为已经看过公约。 */
export function setWallRulesAgreed(agreed: boolean): void {
  if (!agreed) {
    safeLocalStorage.removeItem(RULES_AGREED);
    return;
  }
  safeLocalStorage.setItem(RULES_AGREED, RULES_VERSION);
  markWallRulesSeen();
}

/** Drops both flags, so the next member sees the rules and the box afresh. */
/** 清除两个标记，下一位成员会重新看到公约和勾选框。 */
export function forgetWallRules(): void {
  safeLocalStorage.removeItem(RULES_SEEN);
  safeLocalStorage.removeItem(RULES_AGREED);
}

/**
 * Forgets the flags whenever the signed-in member changes: a sign-in, a sign-out (or an expired session) and another
 * member signing in. A test identity of the same member keeps them. Returns the unsubscribe function.
 * 登录成员改变时清除这些标记：登录、退出（或会话过期），以及换成其他成员登录。同一成员切换测试身份时保留。返回取消订阅的函数。
 */
export function bindWallRulesToSession(): () => void {
  return useSessionStore.subscribe((state, prev) => {
    const signedIn = prev.token === null && state.token !== null;
    const signedOut = prev.token !== null && state.token === null;
    const switched = prev.member !== null && state.member !== null && prev.member.id !== state.member.id;
    if (signedIn || signedOut || switched) forgetWallRules();
  });
}
