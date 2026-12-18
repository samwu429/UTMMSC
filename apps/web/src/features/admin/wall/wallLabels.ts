import type { Role, WallActionKind, WallContactKind, WallMuteDays, WallPerson, WallReportReason } from '@utmmsc/shared';
import type { WallTab } from './wallAccess';

/**
 * Words of the 表白墙 section in both languages, one pair per value; screens pick one with tr(...pair). Kept apart
 * from the screens so the tables are checked in Node, and typed by Record so a new value cannot go unlabelled.
 * 表白墙板块用到的中英文词语，每个取值一对；界面用 tr(...pair) 选择其一。与界面分开存放，表格因此可以在 Node 中检查；
 * 用 Record 定义类型，新增的取值不会缺少文字。
 */

export type Pair = [string, string];

export const WALL_TAB_LABELS: Record<WallTab, Pair> = {
  pending: ['待审核', 'Pending'],
  reports: ['投诉', 'Reports'],
  hidden: ['已隐藏', 'Hidden'],
  mutes: ['禁言', 'Mutes'],
  log: ['操作记录', 'Log'],
  settings: ['设置', 'Settings'],
};

/** The reasons members pick in the report sheet, worded as they see them. */
/** 成员在投诉弹出层中选择的原因，用词与他们看到的一致。 */
export const WALL_REASON_LABELS: Record<WallReportReason, Pair> = {
  harassment: ['骚扰或人身攻击', 'Harassment'],
  privacy: ['泄露隐私', 'Privacy'],
  sexual: ['色情低俗', 'Sexual content'],
  spam: ['广告刷屏', 'Spam'],
  other: ['其他', 'Other'],
};

/** One line of 操作记录: what the officer did. Never who wrote the content. */
/** 「操作记录」中的一行：管理人员做了什么。从不包括内容的作者。 */
export const WALL_ACTION_LABELS: Record<WallActionKind, Pair> = {
  approve_post: ['通过了表白', 'Approved a confession'],
  reject_post: ['拒绝了表白', 'Rejected a confession'],
  hide_post: ['隐藏了表白', 'Hid a confession'],
  restore_post: ['恢复了表白', 'Restored a confession'],
  hide_comment: ['隐藏了评论', 'Hid a comment'],
  restore_comment: ['恢复了评论', 'Restored a comment'],
  auto_hide: ['因多人投诉自动隐藏', 'Hidden automatically after reports'],
  dismiss_reports: ['驳回了投诉', 'Dismissed the reports'],
  pin_post: ['置顶了表白', 'Pinned a confession'],
  unpin_post: ['取消了置顶', 'Unpinned a confession'],
  mute: ['禁言了作者', 'Muted the author'],
  unmute: ['解除了禁言', 'Lifted a mute'],
  reveal_author: ['查看了作者', 'Revealed the author'],
  set_review_mode: ['修改了发布前审核', 'Changed review before posting'],
};

/** What findWallContacts found, for the 含有联系方式 note on a held post. */
/** findWallContacts 找到的内容，用于待审核帖子上的「含有联系方式」说明。 */
export const WALL_CONTACT_LABELS: Record<WallContactKind, Pair> = {
  phone: ['电话或证件号码', 'a phone or ID number'],
  email: ['邮箱', 'an email address'],
  wechat: ['微信号', 'a WeChat ID'],
  qq: ['QQ 号', 'a QQ number'],
  social: ['社交账号', 'a social media handle'],
  link: ['链接', 'a link'],
};

/**
 * The title beside a member who is named (a signed commenter, an officer in 操作记录, a revealed author), in the
 * reader's language: the label of their role, given by `roleLabel` (useLabels().role), when the server gave them a
 * title at all (officers and honorary roles); none for ordinary members. The server's title, always Chinese, is the
 * fallback only when no role came with it.
 * 显示在具名成员（实名评论者、「操作记录」中的管理人员、被查看的作者）旁边的头衔，使用读者的语言：服务器给出了头衔时（干部和荣誉身份），
 * 显示 `roleLabel`（useLabels().role）给出的身份名称；普通成员不显示。服务器给出的头衔总是中文，只在没有附带身份时作为后备。
 */
export function personTitle(person: Pick<WallPerson, 'role' | 'title'>, roleLabel: (role: Role) => string): string | null {
  if (!person.title) return null;
  return (person.role ? roleLabel(person.role) : '') || person.title;
}

/** 1 天, 7 天, 30 天 or 直到解除. */
/** 「1 天」「7 天」「30 天」或「直到解除」。 */
export function muteDaysLabel(days: WallMuteDays): Pair {
  if (days === null) return ['直到解除', 'Until lifted'];
  return [`${days} 天`, days === 1 ? '1 day' : `${days} days`];
}
