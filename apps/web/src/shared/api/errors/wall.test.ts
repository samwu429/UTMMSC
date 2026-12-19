import { afterEach, describe, expect, it } from 'vitest';
import { useLocaleStore } from '../../i18n/locale';
import { ApiClientError, errorMessage, localizedMessage } from '../errors';
import { wallErrorMessage } from '../../../features/wall/errors';
import { WALL_CATEGORIES, WALL_KINDS, wallFieldLabel, wallFieldsFor, type WallKind } from '@utmmsc/shared';
import {
  ENGLISH,
  ENGLISH_PATTERNS,
  WALL_END_BEFORE_START_TEXT,
  WALL_ERROR_CODES,
  WALL_ERROR_TEXT,
  WALL_FIELD_NAMES,
  wallEnglishFor,
  wallFieldErrorText,
  type WallErrorCode,
} from './wall';

afterEach(() => {
  useLocaleStore.setState({ locale: 'zh' });
});

/** Codes build spec section 6 lists; every one must have English. */
/** 构建说明第 6 节列出的代码；每一个都必须有英文。 */
const SPEC_CODES = [
  'wall_unavailable',
  'wall_muted',
  'wall_daily_limit',
  'wall_text_empty',
  'wall_text_too_long',
  'wall_to_too_long',
  'wall_theme_invalid',
  'wall_comment_contact',
  'wall_post_not_found',
  'wall_comment_not_found',
  'wall_not_published',
  'wall_report_own',
  'wall_report_limit',
  'wall_moderation_own',
  'wall_moderation_outranked',
  'wall_pin_limit',
  'wall_reveal_reason',
  'wall_reveal_limit',
  'wall_forbidden',
  'wall_reply_invalid',
  'wall_category_invalid',
  'wall_kind_invalid',
  'wall_signed_only',
  'wall_title_required',
  'wall_title_too_long',
  'wall_details_invalid',
  'wall_media_too_many',
  'wall_media_invalid',
  'wall_upload_type',
  'wall_upload_too_large',
  'wall_listing_limit',
  'wall_duplicate',
  'wall_not_resolvable',
  'wall_not_bumpable',
  'wall_bump_early',
  'wall_not_likeable',
  'wall_comment_rate',
  'wall_search_query',
  'wall_move_identity',
  'wall_move_media',
];

/**
 * Every code and Chinese text the wall routes can send, copied from apps/api/src/http/routes/wall/common.ts and
 * WALL_INPUT_MESSAGES of apps/api/src/domain/wall/input.ts with the limits filled in, so a new or reworded server
 * message shows up here. wall_comment_too_long goes out as wall_text_too_long with this text. Texts that carry a
 * category, a cap or a time (wall_listing_limit, wall_bump_early, and the move refusals planWallMove words with the
 * target's chip) are in SERVER_SENTENCES instead; here wall_move_identity and wall_move_media have their plain text.
 * 表白墙接口可能发送的每个代码和中文，复制自 apps/api/src/http/routes/wall/common.ts 和 apps/api/src/domain/wall/input.ts
 * 的 WALL_INPUT_MESSAGES（已代入上限），服务器新增或改写提示时这里会发现。wall_comment_too_long 以 wall_text_too_long 和这段文字发出。
 * 带有分类、上限或时间的文字（wall_listing_limit、wall_bump_early，以及 planWallMove 带上目标分类名的移动拒绝）放在 SERVER_SENTENCES 中；
 * 这里列出的是 wall_move_identity 和 wall_move_media 的通用文字。
 */
const API_TEXT: Readonly<Record<string, string>> = {
  wall_unavailable: '表白墙暂时不可用',
  wall_muted: '你已被禁言，暂时不能发帖、评论或心动',
  wall_daily_limit: '24 小时内最多发 5 条帖子',
  wall_post_not_found: '这条帖子不存在或已被隐藏',
  wall_comment_not_found: '这条评论不存在或已被隐藏',
  wall_mute_not_found: '这条禁言不存在',
  wall_not_published: '这条帖子还没上墙',
  wall_already_handled: '这条帖子已经处理过了，请刷新',
  wall_client_id_conflict: '这条内容已经发过了',
  wall_report_own: '不能投诉自己的内容',
  wall_report_limit: '24 小时内最多投诉 20 次',
  wall_moderation_own: '不能处理自己的内容',
  wall_moderation_outranked: '不能处理职位不低于你的成员的内容',
  wall_pin_limit: '最多置顶 3 条',
  wall_reveal_limit: '24 小时内最多查看 10 次作者',
  wall_reveal_signed: '实名内容无需查看作者',
  wall_forbidden: '没有权限执行此操作',
  wall_reply_invalid: '无法回复这条评论',
  wall_invalid_cursor: '分页参数无效',
  wall_invalid_query: '请求参数无效',
  wall_invalid_body: '请求格式错误',
  wall_text_empty: '写点什么吧',
  wall_text_too_long: '帖子最多 1000 字',
  wall_comment_too_long: '评论最多 300 字',
  wall_to_too_long: '「致」最多 24 字',
  wall_theme_invalid: '请选择卡片颜色',
  wall_comment_contact: '评论里不能留联系方式。实名帖可以点作者名字加好友。',
  wall_report_reason: '请选择投诉原因',
  wall_note_too_long: '补充说明最多 200 字',
  wall_reason_required: '请填写原因',
  wall_reason_too_long: '原因最多 200 字',
  wall_mute_days_invalid: '请选择禁言时长',
  wall_reveal_reason: '请写明查看作者的理由，至少 4 个字',
  wall_review_mode_invalid: '请选择是否开启发布前审核',
  wall_category_invalid: '请选择分类',
  wall_kind_invalid: '请选择帖子类型',
  wall_signed_only: '这个分类需要实名发布',
  wall_title_required: '请填写标题',
  wall_title_too_long: '标题最多 30 字',
  wall_details_invalid: '帖子信息填写不正确',
  wall_media_too_many: '图片太多了',
  wall_media_invalid: '图片无效，请重新上传',
  wall_search_query: '搜索词需要 2 到 40 个字',
  wall_upload_type: '只能上传 JPEG 图片',
  wall_upload_too_large: '图片不能超过 3MB',
  wall_upload_limit: '今天上传的图片太多了，明天再试吧',
  wall_duplicate: '7 天内已经发过一样的内容了',
  wall_not_resolvable: '这条帖子不能标记',
  wall_not_bumpable: '这条帖子不能擦亮',
  wall_not_likeable: '这类帖子没有心动',
  wall_comment_rate: '一小时内最多评论 30 条，休息一下吧',
  wall_listing_limit: '进行中的帖子太多了，先把已经结束的标记一下或删掉吧',
  wall_bump_early: '每 7 天只能擦亮一次',
  wall_move_identity: '匿名帖不能移到需要实名的分类',
  wall_move_media: '这条帖子的图片太多，不能移到这个分类',
};

/**
 * Server sentences built from a category, a field, a cap or a time, as the API writes them, with their English.
 * 接口根据分类、字段、上限或时间拼出的句子（与接口写法一致），以及对应的英文。
 */
const SERVER_SENTENCES: Readonly<Record<string, string>> = {
  '二手帖最多同时进行 5 条，先把已经结束的标记一下或删掉吧': 'Market posts: up to 5 can be open at once. Mark or delete the ones that are over first.',
  '每 7 天只能擦亮一次，12月25日 14:30 之后可以再擦亮': 'You can bump a post once every 7 days. Bump it again after Dec 25, 14:30.',
  '每 7 天只能擦亮一次，3月4日 09:05 之后可以再擦亮': 'You can bump a post once every 7 days. Bump it again after Mar 4, 09:05.',
  '二手帖需要实名发布，方便大家联系你': 'Market posts must be signed so people can reach you.',
  '树洞帖不能带图片': "Vent posts can't have photos.",
  '失物帖最多 4 张图片': 'Lost posts can have at most 4 photos.',
  '价格填写不正确': 'Check the price.',
  '请填写价格': 'Fill in the price.',
  '请填写起租日期': 'Fill in the move-in date.',
  '人数填写不正确': 'Check the number of people.',
  '课程代码填写不正确': 'Check the course code.',
  '请填写月租': 'Fill in the monthly rent.',
  '预算填写不正确': 'Check the budget.',
  '每月预算填写不正确': 'Check the monthly budget.',
  '丢失地点填写不正确': 'Check where you lost it.',
  '请填写捡到地点': 'Fill in where you found it.',
  '已交到填写不正确': 'Check where you handed it in.',
  '还差几人填写不正确': 'Check how many people you need.',
  '路线填写不正确': 'Check the route.',
  '请填写丢失日期': 'Fill in the date lost.',
  '结束日期要晚于起租日期': 'The end date must be after the move-in date.',
  '二手帖需要实名，匿名帖不能移过去': "Market posts must be signed, so an anonymous post can't move there.",
  '搭子帖不能带图片，这条帖子不能移过去': "Buddy posts can't have photos, so this post can't move there.",
  '求助帖最多 4 张图片，这条帖子不能移过去': "Ask posts can have at most 4 photos, so this post can't move there.",
};

/**
 * Server texts that are also in the core map of shared/api/errors.ts, with the core's English: the wall map is
 * merged last, so it must say exactly the same and leave the other features' English alone.
 * 同样出现在 shared/api/errors.ts 核心对照中的服务器文字，以及核心对照的英文：表白墙对照最后合并，必须完全一致，不能改变其他功能的英文。
 */
const CORE_SHARED: Readonly<Record<string, string>> = {
  '没有权限执行此操作': 'You do not have permission to do that.',
  '无法回复这条评论': "You can't reply to this comment.",
  '分页参数无效': 'The page link is not valid.',
  '这条内容已经发过了': 'This was already sent.',
  '请求格式错误': 'The request was not valid.',
};

describe('wall message English', () => {
  it('covers every code of the spec, member and moderation alike', () => {
    for (const code of SPEC_CODES) expect(WALL_ERROR_CODES, code).toContain(code);
    for (const code of WALL_ERROR_CODES) expect(wallEnglishFor(code), code).toBeTruthy();
    expect(wallEnglishFor('moment_not_found')).toBeNull();
  });

  it('lists every code the API can send, with the server’s Chinese word for word', () => {
    expect([...WALL_ERROR_CODES].sort()).toEqual(Object.keys(API_TEXT).sort());
    for (const [code, zh] of Object.entries(API_TEXT)) expect(WALL_ERROR_TEXT[code as WallErrorCode].zh, code).toBe(zh);
  });

  it('gives every server text English through errorMessage, by text alone', () => {
    useLocaleStore.setState({ locale: 'en' });
    for (const [code, zh] of Object.entries(API_TEXT)) {
      const english = errorMessage(new ApiClientError(400, code === 'wall_comment_too_long' ? 'wall_text_too_long' : code, zh));
      expect(english, code).toBe(WALL_ERROR_TEXT[code as WallErrorCode].en);
      expect(english, code).not.toMatch(/[\u3400-\u9fff]/);
    }
  });

  it('keeps the core English for the texts the core map already has', () => {
    useLocaleStore.setState({ locale: 'en' });
    for (const [zh, en] of Object.entries(CORE_SHARED)) {
      expect(ENGLISH[zh], zh).toBe(en);
      expect(localizedMessage(zh), zh).toBe(en);
    }
  });

  it('gives English to the sentences the server builds from a category, field, cap or time', () => {
    useLocaleStore.setState({ locale: 'en' });
    for (const [zh, en] of Object.entries(SERVER_SENTENCES)) {
      expect(localizedMessage(zh), zh).toBe(en);
      expect(en, zh).not.toMatch(/[\u3400-\u9fff]/);
    }
    // A sentence about another feature that happens to end the same way is left alone.
    // 恰好以同样方式结尾的其他功能的句子保持原样。
    expect(localizedMessage('邮箱填写不正确')).toBe('邮箱填写不正确');
    expect(localizedMessage('请填写姓名')).toBe('请填写姓名');
  });

  it('still gives English to what v1 of the server said', () => {
    useLocaleStore.setState({ locale: 'en' });
    expect(localizedMessage('你已被禁言，暂时不能发表白、评论或心动')).toBe(WALL_ERROR_TEXT.wall_muted.en);
    expect(localizedMessage('这条表白不存在或已被隐藏')).toBe(WALL_ERROR_TEXT.wall_post_not_found.en);
    expect(localizedMessage('评论里不能留联系方式，可以直接私信对方')).toBe(WALL_ERROR_TEXT.wall_comment_contact.en);
    expect(localizedMessage('24 小时内最多发 5 条表白')).toBe('You can post up to 5 times in 24 hours.');
    expect(localizedMessage('表白最多 500 字')).toBe('Posts can be 500 characters at most.');
  });

  it('names the field of a refusal the way the composer labels it', () => {
    expect(wallFieldErrorText('price')).toEqual({ zh: '价格填写不正确', en: 'Check the price.' });
    expect(wallFieldErrorText('price', true)).toEqual({ zh: '请填写价格', en: 'Fill in the price.' });
    expect(wallFieldErrorText('details', true)).toEqual({ zh: '帖子信息填写不正确', en: 'Check the post details.' });
    expect(wallFieldErrorText('details').zh).toBe(WALL_ERROR_TEXT.wall_details_invalid.zh);
    // With the post's category and kind, by the row's own label, as the API names it.
    // 提供帖子的分类和小类时，按那一行自己的标签称呼，与接口一致。
    expect(wallFieldErrorText('price', true, { category: 'market', kind: 'buy' })).toEqual({ zh: '请填写预算', en: 'Fill in the budget.' });
    expect(wallFieldErrorText('rent', false, { category: 'housing', kind: 'sublet' })).toEqual({ zh: '月租填写不正确', en: 'Check the monthly rent.' });
    expect(wallFieldErrorText('place', true, { category: 'lost', kind: 'found' })).toEqual({ zh: '请填写捡到地点', en: 'Fill in where you found it.' });
  });

  it('says an end date must come after the move-in date, as the API does', () => {
    const at = { category: 'housing', kind: 'sublet' } as const;
    expect(wallFieldErrorText('end', false, { ...at, details: { start: '2027-05-01', end: '2027-05-01' } })).toBe(WALL_END_BEFORE_START_TEXT);
    expect(wallFieldErrorText('end', false, { ...at, details: { start: '2027-05-01', end: '2027-04-01' } })).toEqual({ zh: '结束日期要晚于起租日期', en: 'The end date must be after the move-in date.' });
    // A date out of range, or not a date at all, is still just wrong.
    // 超出范围或根本不是日期时，仍然只是填写不正确。
    expect(wallFieldErrorText('end', false, { ...at, details: { start: '2027-05-01', end: '2031-05-01' } }).zh).toBe('结束日期填写不正确');
    expect(wallFieldErrorText('end', false, { ...at, details: { start: '2027-05-01', end: '2027-02-30' } }).zh).toBe('结束日期填写不正确');
  });

  it('gives English to 请填写X and X填写不正确 for every field label of every category and kind', () => {
    useLocaleStore.setState({ locale: 'en' });
    for (const category of WALL_CATEGORIES) {
      for (const kind of WALL_KINDS[category] as readonly WallKind[]) {
        for (const { field } of wallFieldsFor(category, kind)) {
          const label = wallFieldLabel(category, kind, field);
          expect(WALL_FIELD_NAMES.map((name) => name.zh), label.zh).toContain(label.zh);
          for (const missing of [false, true]) {
            const text = wallFieldErrorText(field, missing, { category, kind });
            expect(localizedMessage(text.zh), text.zh).toBe(text.en);
            expect(text.en, text.zh).not.toMatch(/[\u3400-\u9fff]/);
            expect(text.en, text.zh).not.toMatch(/the (where|handed|people)/i);
          }
        }
      }
    }
  });

  it('uses the exact Chinese the spec gives', () => {
    expect(WALL_ERROR_TEXT.wall_unavailable.zh).toBe('表白墙暂时不可用');
    expect(WALL_ERROR_TEXT.wall_muted.zh).toBe('你已被禁言，暂时不能发帖、评论或心动');
    expect(WALL_ERROR_TEXT.wall_daily_limit.zh).toBe('24 小时内最多发 5 条帖子');
    expect(WALL_ERROR_TEXT.wall_text_empty.zh).toBe('写点什么吧');
    expect(WALL_ERROR_TEXT.wall_comment_contact.zh).toBe('评论里不能留联系方式。实名帖可以点作者名字加好友。');
    expect(WALL_ERROR_TEXT.wall_post_not_found.zh).toBe('这条帖子不存在或已被隐藏');
    expect(WALL_ERROR_TEXT.wall_not_published.zh).toBe('这条帖子还没上墙');
    expect(WALL_ERROR_TEXT.wall_moderation_own.zh).toBe('不能处理自己的内容');
    expect(WALL_ERROR_TEXT.wall_pin_limit.zh).toBe('最多置顶 3 条');
    expect(WALL_ERROR_TEXT.wall_forbidden.zh).toBe('没有权限执行此操作');
    expect(WALL_ERROR_TEXT.wall_reply_invalid.zh).toBe('无法回复这条评论');
  });

  it('reaches every message through the merged map, in plain English with the same numbers', () => {
    useLocaleStore.setState({ locale: 'en' });
    for (const code of WALL_ERROR_CODES) {
      const { zh, en } = WALL_ERROR_TEXT[code];
      expect(ENGLISH[zh], code).toBe(en);
      expect(localizedMessage(zh), code).toBe(en);
      expect(en, code).not.toMatch(/[\u3400-\u9fff]/);
      expect([...(en.match(/\d+/g) ?? [])].sort(), code).toEqual([...(zh.match(/\d+/g) ?? [])].sort());
    }
  });

  it('explains in English that signed content needs no reveal', () => {
    // The reveal route refuses a signed post or comment: its author is already on screen, so there is nothing to reveal or log.
    // 查看作者接口拒绝实名帖子和实名评论：作者已经显示在页面上，没有可查看、也没有需要记录的内容。
    expect(WALL_ERROR_TEXT.wall_reveal_signed).toEqual({ zh: '实名内容无需查看作者', en: 'This is signed, so its author is already shown.' });
    expect(wallErrorMessage(new ApiClientError(400, 'wall_reveal_signed', '实名内容无需查看作者'))).toBe('实名内容无需查看作者');
    useLocaleStore.setState({ locale: 'en' });
    expect(errorMessage(new ApiClientError(400, 'wall_reveal_signed', '实名内容无需查看作者'))).toBe('This is signed, so its author is already shown.');
    // What v1 said for a signed comment still gets the same English.
    // v1 对实名评论的说法仍然得到同样的英文。
    expect(errorMessage(new ApiClientError(400, 'wall_reveal_signed', '实名评论无需查看作者'))).toBe('This is signed, so its author is already shown.');
    expect(wallErrorMessage(new ApiClientError(409, 'wall_reveal_signed', '这条评论是实名的'))).toBe('This is signed, so its author is already shown.');
  });

  it('catches the same sentences with another number or wording', () => {
    useLocaleStore.setState({ locale: 'en' });
    expect(localizedMessage('24 小时内最多发 3 条帖子')).toBe('You can post up to 3 times in 24 hours.');
    expect(localizedMessage('帖子不能超过 800 字')).toBe('Posts can be 800 characters at most.');
    expect(localizedMessage('标题最多 20 字')).toBe('Titles can be 20 characters at most.');
    expect(localizedMessage('一小时内最多评论 10 条，休息一下吧')).toBe('You can comment up to 10 times an hour. Take a short break.');
    expect(localizedMessage('图片不能超过 5 MB')).toBe('Images can be 5 MB at most.');
    expect(localizedMessage('搜索词需要 3 到 30 个字')).toBe('Search for 3 to 30 characters.');
    expect(localizedMessage('3 天内已经发过一样的内容了')).toBe('You already posted the same thing in the last 3 days.');
    expect(localizedMessage('评论最多 200 字')).toBe('Comments can be 200 characters at most.');
    expect(localizedMessage('致最多 30 字')).toBe('The "To" line can be 30 characters at most.');
    expect(localizedMessage('最多置顶 5 条')).toBe('You can pin up to 5 posts.');
    expect(localizedMessage('请写明理由，至少 6 个字')).toBe('Write why you need to see the author, in at least 6 characters.');
    expect(localizedMessage('原因最多 100 字')).toBe('The reason can be 100 characters at most.');
    for (const [pattern] of ENGLISH_PATTERNS) expect(pattern.source.startsWith('^')).toBe(true);
  });

  it('translates errors by text, and by code when the text was reworded', () => {
    useLocaleStore.setState({ locale: 'en' });
    expect(errorMessage(new ApiClientError(403, 'wall_muted', WALL_ERROR_TEXT.wall_muted.zh))).toBe(WALL_ERROR_TEXT.wall_muted.en);
    // A comment over the limit comes as wall_text_too_long with the comment's own text, which wins over the code.
    // 超长评论以 wall_text_too_long 返回，但带有评论自己的文字，文字优先于代码。
    expect(wallErrorMessage(new ApiClientError(400, 'wall_text_too_long', '评论最多 300 字'))).toBe('Comments can be 300 characters at most.');
    expect(wallErrorMessage(new ApiClientError(409, 'wall_pin_limit', '置顶已满'))).toBe('You can pin up to 3 posts.');
    expect(wallErrorMessage(new ApiClientError(429, 'wall_bump_early', '还不能擦亮'))).toBe('You can bump a post once every 7 days.');
    expect(wallErrorMessage(new ApiClientError(500, 'internal', '未知错误'))).toBe('未知错误');
    // Two moderators deciding the same post: the second gets English, on the member pages and the admin ones alike.
    // 两位管理员处理同一条帖子：后处理的一方在成员页面和管理页面都看到英文。
    const handled = new ApiClientError(409, 'wall_already_handled', '这条帖子已经处理过了，请刷新');
    expect(errorMessage(handled)).toBe('Someone already handled this post. Refresh to see the latest.');
    expect(wallErrorMessage(handled)).toBe('Someone already handled this post. Refresh to see the latest.');
  });

  it('keeps Chinese in Chinese', () => {
    expect(localizedMessage(WALL_ERROR_TEXT.wall_daily_limit.zh)).toBe('24 小时内最多发 5 条帖子');
    expect(localizedMessage('二手帖最多同时进行 5 条，先把已经结束的标记一下或删掉吧')).toBe('二手帖最多同时进行 5 条，先把已经结束的标记一下或删掉吧');
    expect(wallErrorMessage(new ApiClientError(409, 'wall_pin_limit', '置顶已满'))).toBe('置顶已满');
  });
});
