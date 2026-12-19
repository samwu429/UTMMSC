import type { WallCategory, WallLabel } from '@utmmsc/shared';

/**
 * The 树洞 support sheet: when a vent post speaks of ending one's life, it still goes up as usual, and the poster is
 * then shown where to talk to someone right now. Client side only; nothing is reported, logged or sent anywhere.
 * Every number below was checked on the service's own site before it was written here (December 2026): 911,
 * 988.ca, good2talk.ca, studentlife.utoronto.ca and utsc.utoronto.ca for TELUS Health Student Support, and
 * utm.utoronto.ca/health for the Health & Counselling Centre.
 * 树洞的求助面板：树洞帖提到轻生时，帖子照常发出，然后告诉发帖人此刻可以找谁聊聊。只在本设备上处理；不会举报、记录或发送到任何地方。
 * 下面每个号码在写进这里之前都在该服务自己的网站上核对过（2026 年 12 月）：911、988.ca、good2talk.ca，TELUS Health Student
 * Support 见 studentlife.utoronto.ca 和 utsc.utoronto.ca，健康与心理咨询中心见 utm.utoronto.ca/health。
 */

/**
 * The words that open the sheet: 自杀, 不想活, 想死, 轻生, suicide, kill myself, end my life. Chinese is matched with
 * spaces taken out (想 死); English as words, so "friend my life" is not "end my life" and suicidal counts.
 * 会打开求助面板的词：自杀、不想活、想死、轻生、suicide、kill myself、end my life。中文去掉空格后匹配（「想 死」）；
 * 英文按单词匹配，因此「friend my life」不算「end my life」，而 suicidal 算。
 */
const CHINESE_WORDS: readonly string[] = ['自杀', '不想活', '想死', '轻生'];
const ENGLISH_WORDS: readonly RegExp[] = [/\bsuicid/, /\bkill\s*myself\b/, /\bend\s+my\s+life\b/];

/** Whether the text speaks of ending one's life (full-width letters and zero-width characters do not hide it). */
/** 文字是否提到轻生（全角字母和零宽字符都不会让它漏掉）。 */
export function hasWallCrisisWords(text: string): boolean {
  const plain = text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\u200b-\u200d\u2060\ufeff]/g, '');
  const joined = plain.replace(/\s+/g, '');
  if (CHINESE_WORDS.some((word) => joined.includes(word))) return true;
  const spaced = plain.replace(/\s+/g, ' ');
  return ENGLISH_WORDS.some((pattern) => pattern.test(spaced));
}

/** The sheet follows a 树洞 post with those words, never a post in another category. */
/** 只有带这些词的树洞帖才会弹出面板，其他分类的帖子不会。 */
export function wallNeedsSupport(category: WallCategory, text: string): boolean {
  return category === 'vent' && hasWallCrisisWords(text);
}

export interface WallSupportLine {
  label: WallLabel;
  /** The number as written in the line; wallTelHref makes the link. */
  /** 这一行中写出的号码；由 wallTelHref 生成链接。 */
  tel: string;
}

export const WALL_SUPPORT_TITLE: WallLabel = { zh: '你不是一个人', en: "You're not alone" };
export const WALL_SUPPORT_BODY: WallLabel = {
  zh: '如果你正在经历很难熬的时刻，可以随时找人聊聊：',
  en: 'If things feel really hard right now, you can talk to someone any time:',
};

/** The number written as it is dialled: three-digit lines as they are, ten-digit North American ones with +1. */
/** 按拨号方式写出的号码：三位数的热线保持原样，北美十位数号码加上 +1。 */
export function wallTelHref(number: string): string {
  const digits = number.replace(/\D/g, '');
  if (digits.length === 10) return `tel:+1${digits}`;
  if (digits.length === 11 && digits.startsWith('1')) return `tel:+${digits}`;
  return `tel:${digits}`;
}

/**
 * The lines of the sheet. The TELUS line says "many languages" where the plan said "Mandarin and Cantonese": U of T
 * states up to 146 languages and counselling in your own language, but no U of T page names those two.
 * 面板中的各条热线。TELUS 一条写「可用多种语言」，而不是原计划的「可用中文」：多大的页面写明最多 146 种语言、可以用母语咨询，
 * 但没有任何多大页面点名这两种语言。
 */
export const WALL_SUPPORT_LINES: readonly WallSupportLine[] = [
  { label: { zh: '紧急情况请拨打 911', en: 'In an emergency, call 911' }, tel: '911' },
  { label: { zh: '9-8-8 自杀危机热线：电话或短信 988，24 小时', en: '9-8-8 Suicide Crisis Helpline: call or text 988, 24/7' }, tel: '988' },
  {
    label: { zh: 'Good2Talk（安省大专院校学生）：1-866-925-5454', en: 'Good2Talk (Ontario post-secondary students): 1-866-925-5454' },
    tel: '1-866-925-5454',
  },
  {
    label: {
      zh: '多大学生支持热线 TELUS Health Student Support：1-844-451-9700，24 小时，可用多种语言',
      en: 'U of T TELUS Health Student Support: 1-844-451-9700, 24/7, in many languages',
    },
    tel: '1-844-451-9700',
  },
  { label: { zh: 'UTM 健康与心理咨询中心：905-828-5255', en: 'UTM Health & Counselling Centre: 905-828-5255' }, tel: '905-828-5255' },
];
