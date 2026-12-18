import { ROLES, canManageWall, canModerateWall, canReadWallLog, canRevealWall, type Role } from '@utmmsc/shared';

/**
 * Who sees which part of the 表白墙 section, decided from the viewed role (member.role, the test identity while a
 * system admin tests another role) with the shared wall helpers. The server checks every request again; this only
 * keeps the screens from offering what the role may not do. Pure, so it is tested without a browser.
 * 表白墙板块中谁能看到哪一部分，按当前视角的身份（member.role；系统管理员测试其他身份时就是测试身份）和共享的表白墙规则判断。
 * 服务器会再次检查每个请求；这里只是让界面不提供该身份不能做的事。纯函数，无需浏览器即可测试。
 */

/** The section's tabs in their order: the three queues, mutes, the action log and the settings. */
/** 板块的各个标签，按顺序：三个队列、禁言、操作记录和设置。 */
export const WALL_TABS = ['pending', 'reports', 'hidden', 'mutes', 'log', 'settings'] as const;
export type WallTab = (typeof WALL_TABS)[number];

export interface WallAbilities {
  /** Work the queue: approve, reject, hide, restore, dismiss reports, pin, mute. */
  /** 处理队列：通过、拒绝、隐藏、恢复、驳回投诉、置顶、禁言。 */
  moderate: boolean;
  /** 查看作者, with a written reason that goes into 操作记录. */
  /** 「查看作者」，需填写理由并写入操作记录。 */
  reveal: boolean;
  /** Read 操作记录. */
  /** 查看「操作记录」。 */
  readLog: boolean;
  /** Switch 发布前审核; everyone else who sees 设置 sees it read only. */
  /** 切换「发布前审核」；其他能看到「设置」的人只能查看。 */
  manage: boolean;
}

export function wallAbilities(role: Role): WallAbilities {
  return { moderate: canModerateWall(role), reveal: canRevealWall(role), readLog: canReadWallLog(role), manage: canManageWall(role) };
}

/**
 * The tabs a role sees, in order. Moderators get the queues, mutes and the log, and 设置 (read only unless they
 * hold wall.manage). The audit vice president reads the log and nothing else, so the section opens straight on it.
 * Every other role gets none, and the section itself is hidden (admin/sections.ts).
 * 某身份能看到的标签，按顺序。管理员能看到各个队列、禁言和操作记录，以及「设置」（除非持有 wall.manage，否则只读）。
 * 监督审计副主席只查看操作记录，因此板块直接打开操作记录。其他身份一个也没有，板块本身也不显示（admin/sections.ts）。
 */
export function wallTabsFor(role: Role): WallTab[] {
  const can = wallAbilities(role);
  const tabs: WallTab[] = [];
  if (can.moderate) tabs.push('pending', 'reports', 'hidden', 'mutes');
  if (can.readLog) tabs.push('log');
  // GET /wall/moderation/settings answers moderators (to read) and wall.manage (to change).
  // GET /wall/moderation/settings 对管理员（查看）和持有 wall.manage 的人（修改）开放。
  if (can.moderate || can.manage) tabs.push('settings');
  return tabs;
}

/** The tab in ?tab=, or the first the role sees when it is missing or not allowed; null when it sees none. */
/** ?tab= 中的标签；缺失或不允许时取该身份能看到的第一个；一个也看不到时为 null。 */
export function readWallTab(raw: string | null, allowed: readonly WallTab[]): WallTab | null {
  return allowed.find((tab) => tab === raw) ?? allowed[0] ?? null;
}

/**
 * Everyone who reads 操作记录, so the 查看作者 sheet can say exactly who will see the reveal. Taken from the same
 * helper the server uses, so a new grant shows up here without a second edit.
 * 所有能查看「操作记录」的身份，「查看作者」的弹出层因此能准确说明谁会看到这次查看。取自服务器使用的同一个规则，新增授权时这里无需另改。
 */
export function wallLogReaders(): Role[] {
  return ROLES.filter((role) => canReadWallLog(role));
}

/** Everyone who may switch 发布前审核, for the read-only note under it. */
/** 所有可以切换「发布前审核」的身份，用于其下方的只读说明。 */
export function wallManagers(): Role[] {
  return ROLES.filter((role) => canManageWall(role));
}

/** Everyone who may use 查看作者, for the note about anonymity. */
/** 所有可以使用「查看作者」的身份，用于关于匿名的说明。 */
export function wallRevealers(): Role[] {
  return ROLES.filter((role) => canRevealWall(role));
}
