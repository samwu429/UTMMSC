import type { Role, WallActionKind, WallContactKind, WallHoldReason, WallMuteDays, WallPerson, WallReportReason } from '@utmmsc/shared';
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

/** The reasons members pick in the report sheet, worded as they see them, in the sheet's order (urgent first). */
/** 成员在投诉弹出层中选择的原因，用词与他们看到的一致，按弹出层中的顺序排列（紧急原因在前）。 */
export const WALL_REASON_LABELS: Record<WallReportReason, Pair> = {
  about_me: ['这是关于我，请删除', 'This is about me'],
  privacy: ['泄露个人信息、开盒或偷拍', 'Personal info, doxxing or candid photo'],
  sexual: ['色情、私密照或招嫖', 'Sexual content, intimate image or solicitation'],
  threat: ['威胁或人身安全', 'Threat or safety concern'],
  harassment: ['骚扰、辱骂或挂人', 'Harassment or call-out'],
  scam: ['诈骗（租房、二手、换汇、冒充）', 'Scam (rent, trade, currency, impersonation)'],
  cheating: ['代写代考、卖题或假证', 'Cheating service or fake documents'],
  spam: ['广告或刷屏', 'Ads or spam'],
  rumour: ['不实信息或谣言', 'False information or rumour'],
  other: ['其他', 'Other'],
};

/** One line of 操作记录: what the officer did. Never who wrote the content. */
/** 「操作记录」中的一行：管理人员做了什么。从不包括内容的作者。 */
export const WALL_ACTION_LABELS: Record<WallActionKind, Pair> = {
  approve_post: ['通过了帖子', 'Approved a post'],
  reject_post: ['拒绝了帖子', 'Rejected a post'],
  hide_post: ['隐藏了帖子', 'Hid a post'],
  restore_post: ['恢复了帖子', 'Restored a post'],
  hide_comment: ['隐藏了评论', 'Hid a comment'],
  restore_comment: ['恢复了评论', 'Restored a comment'],
  auto_hide: ['因投诉自动隐藏', 'Hidden automatically after reports'],
  dismiss_reports: ['驳回了投诉', 'Dismissed the reports'],
  pin_post: ['置顶了帖子', 'Pinned a post'],
  unpin_post: ['取消了置顶', 'Unpinned a post'],
  mute: ['禁言了作者', 'Muted the author'],
  unmute: ['解除了禁言', 'Lifted a mute'],
  reveal_author: ['查看了作者', 'Revealed the author'],
  set_review_mode: ['修改了发布前审核', 'Changed review before posting'],
  move_post: ['移动了帖子分类', 'Moved a post'],
};

/**
 * Why a post waits for review, as a short chip on its row and card. The category chip names the rule, not the
 * category: a moderator may have moved the post since it was held.
 * 帖子等待审核的原因，作为简短标签显示在行和卡片上。分类一项只说明规则，不说是哪个分类：帖子被扣下之后可能已被管理员移动过。
 */
export const WALL_HOLD_LABELS: Record<WallHoldReason, Pair> = {
  contact: ['含联系方式', 'Contact details'],
  link: ['含链接', 'Link'],
  keyword: ['含敏感词', 'Flagged words'],
  image: ['图片待审核', 'Images'],
  category: ['按分类审核', 'Category review'],
  review: ['全部审核', 'Review mode'],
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
 * The title beside a member who is named (a signed author or commenter, an officer in 操作记录, a revealed author),
 * in the reader's language: the label of their role, given by `roleLabel` (useLabels().role), when the server gave
 * them a title at all (officers and honorary roles); none for ordinary members. The server's title, always Chinese, is
 * the fallback only when no role came with it.
 * 显示在具名成员（实名作者或评论者、「操作记录」中的管理人员、被查看的作者）旁边的头衔，使用读者的语言：服务器给出了头衔时（干部和荣誉身份），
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
