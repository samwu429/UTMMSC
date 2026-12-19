import { WALL_AUTO_HIDE_REPORTS, type WallCategory, type WallLabel, type WallReportReason } from '@utmmsc/shared';

/**
 * The fixed copy of 表白墙 v2 (build spec section 6), word for word in Chinese and English: the rules and their
 * intro, the safety banners of 二手 and 租房, each category's rule line, the photo rules and the report reasons. The
 * pages and sheets read it from here, so a wording is changed in one place.
 * 表白墙 v2 的固定文案（构建说明第 6 节），中英文逐字一致：公约及其开头的一句话、二手和租房的安全提示、各分类的规则说明、照片规则和投诉原因。
 * 页面和面板都从这里读取，修改措辞只需改一处。
 */

/** The line above the rules: who sees the wall, and which posts and comments may be anonymous. */
/** 公约上方的一句话：谁能看到表白墙，以及哪些帖子和评论可以匿名。 */
export const WALL_RULES_INTRO: WallLabel = {
  zh: '表白墙只有社团成员能看到。每条帖子先选分类：表白、树洞、求助和失物可以匿名；二手、搭子、租房和活动需要实名，方便大家联系你。评论可以匿名，也可以实名。',
  en: 'Only club members can see the wall. Every post starts with a category. Crushes, vents, questions and lost-and-found can be anonymous; buy & sell, buddies, housing and events are signed so people can reach you. Comments can be anonymous or signed.',
};

/** 表白墙公约: the seven rules, shown on the first visit and linked from the composer. */
/** 表白墙公约：七条，第一次进入时显示，发帖页中也有链接。 */
export const WALL_RULES: readonly WallLabel[] = [
  {
    zh: '不挂人，不开盒，不偷拍。不发别人的全名、照片、联系方式、门牌号、学号、课表或车牌；捞人只写特征，不放照片。',
    en: "No call-outs, doxxing or candid photos. Don't post anyone else's full name, photo, contact details, unit number, student number, timetable or licence plate. Looking for someone? Describe them; no photos.",
  },
  {
    zh: '表白可以，纠缠不行。对方不想回应，就到此为止。',
    en: "Confess, don't pursue. If they don't want to answer, let it go.",
  },
  {
    zh: '吐槽说事，不对人。服务、店铺和规定都可以吐槽，但不点名、不暗示具体某个人。',
    en: 'Complain about things, not people. Services, shops and rules are fair game; naming or hinting at a person is not.',
  },
  {
    zh: '代写、代考、代课、卖题卖答案、私人换汇、招嫖或「包养」内容一律删除，并直接禁言。',
    en: 'Essay or exam services, taking courses for others, selling questions or answers, private currency exchange, and sexual services or "sugar" offers are removed and the author is muted.',
  },
  {
    zh: '不发商业广告。个人闲置可以发；商家推广、代购、微商、中介和补习机构不行。外部链接要先审核。',
    en: 'No commercial ads. Your own used things are fine; shops, resellers, agents and tutoring companies are not. Outside links wait for review.',
  },
  {
    zh: '买卖和租房：当面验货，先看房；签好租约前不付任何定金，不点别人发来的付款链接。',
    en: 'Buying, selling and renting: check the item in person and view the place; pay no deposit before a signed lease, and never pay through a link someone sends you.',
  },
  {
    zh: '匿名不是免责。管理员只在安全或法律需要时按规定查看作者，每次查看都有记录。帖子写的是你？投诉时选「这是关于我」，我们会先撤下再处理。',
    en: `Anonymous isn't unaccountable. Officers look up an author only for safety or legal reasons, under written rules, and every lookup is logged. Is a post about you? Report it as "This is about me" and we'll take it down first.`,
  },
];

/** The safety banner above the 二手 and 租房 feeds, and in their composer. */
/** 二手和租房信息流上方的安全提示，发帖页中也会显示。 */
export const WALL_BANNERS: Readonly<Partial<Record<WallCategory, WallLabel>>> = {
  market: {
    zh: '当面交易，先验货再付款；不要为「留货」先转定金。想找安全的交易点，可以去 Peel 警方 11 分局的交易区（3030 Erin Mills Pkwy）。',
    en: 'Meet in person and check before you pay; never send a deposit to "hold" an item. For a safe spot, use the exchange zone at Peel Police 11 Division, 3030 Erin Mills Pkwy.',
  },
  housing: {
    zh: '先看房，签好安省标准租约再付款。安省房东只能收最后一个月房租和可退的钥匙押金，申请费、留房费都不合法。看过房也不代表对方有权出租。不要电汇，也不要用加密货币或礼品卡付款。租房帖都会先审核。',
    en: "View the place and sign an Ontario Standard Lease before paying anything. A landlord in Ontario may only collect last month's rent and a refundable key deposit; application and holding fees are illegal. A viewing doesn't prove the person can rent it out. Never pay by wire, crypto or gift card. Housing posts are reviewed first.",
  },
};

/** The rule line of the other categories, for the composer. */
/** 其他分类的规则说明，供发帖页使用。 */
export const WALL_CATEGORY_RULES: Readonly<Partial<Record<WallCategory, WallLabel>>> = {
  ask: {
    zh: '课程问题随便问；代写、代考、卖题和「有偿写作业」会被删除。',
    en: 'Ask anything about courses; paid homework, essays, exam help and selling questions are removed.',
  },
  lost: {
    zh: '证件和卡片请遮住姓名、学号和照片；归还前请对方说出物品特征。',
    en: 'Cover the name, number and photo on any card or ID; ask the owner to describe the item before you hand it back.',
  },
  crush: {
    zh: '不写对方全名和联系方式；对方要求删除，我们直接删除。捞人帖会先审核。',
    en: 'No full names or contact details of the person; if they ask us to remove it, we will. Posts looking for someone are reviewed first.',
  },
  vent: {
    zh: '吐槽事情，不点名个人；避雷帖会先审核。',
    en: 'Complain about things, not named people. Warning posts are reviewed first.',
  },
  buddy: {
    zh: '第一次见面约在公共场所。拼车不收车费：无牌收费载客违规，还可能让车险失效。',
    en: "Meet somewhere public the first time. No paid rides: carrying passengers for money without a licence breaks bylaws and can void the driver's insurance.",
  },
  events: {
    zh: '活动、提醒和内推都会先审核。内推不收任何费用；商业推广请联系干事。',
    en: 'Events, notices and referrals are reviewed first. Referrals never charge a fee; for sponsorships, contact an officer.',
  },
};

/**
 * The photo rules at the image picker. The last sentence says which photo posts wait for review: every anonymous one,
 * whoever wrote it, so the review never hints at who the author is.
 * 选择图片处显示的照片规则。最后一句说明哪些带图帖子要等审核：所有匿名帖，不论作者是谁，审核因此不会透露作者的任何信息。
 */
export const WALL_PHOTO_RULES: WallLabel = {
  zh: '不拍别人的脸，不在教室、洗手间、健身房和宿舍里拍别人；聊天截图请遮住名字和头像，证件请遮住信息。匿名帖带图片都会先审核。',
  en: "No photos of other people's faces, and none taken of others in classrooms, washrooms, gyms or residences; cover names and avatars in chat screenshots and the details on any card or ID. Anonymous posts with photos are always reviewed first.",
};

/** The ten report reasons, in WALL_REPORT_REASONS order (the urgent ones first). */
/** 十个投诉原因，按 WALL_REPORT_REASONS 的顺序（紧急的在前）。 */
export const WALL_REPORT_REASON_LABELS: Readonly<Record<WallReportReason, WallLabel>> = {
  about_me: { zh: '这是关于我，请删除', en: 'This is about me' },
  privacy: { zh: '泄露个人信息、开盒或偷拍', en: 'Personal info, doxxing or candid photo' },
  sexual: { zh: '色情、私密照或招嫖', en: 'Sexual content, intimate image or solicitation' },
  threat: { zh: '威胁或人身安全', en: 'Threat or safety concern' },
  harassment: { zh: '骚扰、辱骂或挂人', en: 'Harassment or call-out' },
  scam: { zh: '诈骗（租房、二手、换汇、冒充）', en: 'Scam (rent, trade, currency, impersonation)' },
  cheating: { zh: '代写代考、卖题或假证', en: 'Cheating service or fake documents' },
  spam: { zh: '广告或刷屏', en: 'Ads or spam' },
  rumour: { zh: '不实信息或谣言', en: 'False information or rumour' },
  other: { zh: '其他', en: 'Other' },
};

/**
 * The note under an urgent reason: it is handled first, and usually comes down before a moderator looks. Not promised,
 * since a new member's report or one past the day's cap does not take anything down by itself.
 * 紧急原因下方的说明：会优先处理，通常会先撤下再由管理员处理。这里不作保证，因为新成员的投诉或超过当日上限的投诉本身不会撤下内容。
 */
export const WALL_URGENT_REPORT_NOTE: WallLabel = { zh: '优先处理，通常会先撤下', en: 'Handled first, usually taken down right away' };

/**
 * The line at the foot of the report sheet: an urgent reason usually takes the content down first, other reasons
 * hide it once WALL_AUTO_HIDE_REPORTS members reported it, and the reporter stays unnamed.
 * 投诉面板底部的说明：紧急原因的投诉通常会先撤下内容，其他原因满 WALL_AUTO_HIDE_REPORTS 位同学投诉后自动隐藏，投诉人不会被透露。
 */
export const WALL_REPORT_SHEET_NOTE: WallLabel = {
  zh: `紧急原因的投诉通常会先撤下内容；其他原因满 ${WALL_AUTO_HIDE_REPORTS} 位同学投诉后自动隐藏。之后都由管理员处理，对方不会知道是谁投诉的。`,
  en: `Urgent reports usually take the content down right away. For other reasons, it's hidden once ${WALL_AUTO_HIDE_REPORTS} members report it. A moderator then reviews it, and no one is told who reported it.`,
};

/**
 * What the author sees on a post or comment that reports hid by themselves. One urgent report can do it, so it never
 * says how many people reported, and never that a moderator acted.
 * 作者在被投诉自动隐藏的帖子或评论上看到的说明。一次紧急投诉就可能触发，因此从不说有多少人投诉，也从不说成是管理员的操作。
 */
export const WALL_AUTO_HIDDEN_NOTE: WallLabel = { zh: '被投诉后已自动隐藏，等待管理员处理', en: 'Hidden automatically after being reported, waiting for a moderator' };
