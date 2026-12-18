import { afterEach, describe, expect, it } from 'vitest';
import { useLocaleStore } from '../../i18n/locale';
import { ApiClientError, errorMessage, localizedMessage } from '../errors';
import { wallErrorMessage } from '../../../features/wall/errors';
import { ENGLISH, ENGLISH_PATTERNS, WALL_ERROR_CODES, WALL_ERROR_TEXT, wallEnglishFor, type WallErrorCode } from './wall';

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
];

/**
 * Every code and Chinese text the wall routes can send, copied from apps/api/src/http/routes/wall/common.ts and
 * WALL_INPUT_MESSAGES of apps/api/src/domain/wall/input.ts with the limits filled in, so a new or reworded server
 * message shows up here. wall_comment_too_long goes out as wall_text_too_long with this text.
 * 表白墙接口可能发送的每个代码和中文，复制自 apps/api/src/http/routes/wall/common.ts 和 apps/api/src/domain/wall/input.ts
 * 的 WALL_INPUT_MESSAGES（已代入上限），服务器新增或改写提示时这里会发现。wall_comment_too_long 以 wall_text_too_long 和这段文字发出。
 */
const API_TEXT: Readonly<Record<string, string>> = {
  wall_unavailable: '表白墙暂时不可用',
  wall_muted: '你已被禁言，暂时不能发表白、评论或心动',
  wall_daily_limit: '24 小时内最多发 5 条表白',
  wall_post_not_found: '这条表白不存在或已被隐藏',
  wall_comment_not_found: '这条评论不存在或已被隐藏',
  wall_mute_not_found: '这条禁言不存在',
  wall_not_published: '这条表白还没上墙',
  wall_already_handled: '这条表白已经处理过了，请刷新',
  wall_client_id_conflict: '这条内容已经发过了',
  wall_report_own: '不能投诉自己的内容',
  wall_report_limit: '24 小时内最多投诉 20 次',
  wall_moderation_own: '不能处理自己的内容',
  wall_moderation_outranked: '不能处理职位不低于你的成员的内容',
  wall_pin_limit: '最多置顶 3 条',
  wall_reveal_limit: '24 小时内最多查看 10 次作者',
  wall_reveal_signed: '实名评论无需查看作者',
  wall_forbidden: '没有权限执行此操作',
  wall_reply_invalid: '无法回复这条评论',
  wall_invalid_cursor: '分页参数无效',
  wall_invalid_query: '请求参数无效',
  wall_invalid_body: '请求格式错误',
  wall_text_empty: '写点什么吧',
  wall_text_too_long: '表白最多 500 字',
  wall_comment_too_long: '评论最多 300 字',
  wall_to_too_long: '「致」最多 24 字',
  wall_theme_invalid: '请选择卡片颜色',
  wall_comment_contact: '评论里不能留联系方式，可以直接私信对方',
  wall_report_reason: '请选择投诉原因',
  wall_note_too_long: '补充说明最多 200 字',
  wall_reason_required: '请填写原因',
  wall_reason_too_long: '原因最多 200 字',
  wall_mute_days_invalid: '请选择禁言时长',
  wall_reveal_reason: '请写明查看作者的理由，至少 4 个字',
  wall_review_mode_invalid: '请选择是否开启发布前审核',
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

  it('uses the exact Chinese the spec gives', () => {
    expect(WALL_ERROR_TEXT.wall_unavailable.zh).toBe('表白墙暂时不可用');
    expect(WALL_ERROR_TEXT.wall_muted.zh).toBe('你已被禁言，暂时不能发表白、评论或心动');
    expect(WALL_ERROR_TEXT.wall_daily_limit.zh).toBe('24 小时内最多发 5 条表白');
    expect(WALL_ERROR_TEXT.wall_text_empty.zh).toBe('写点什么吧');
    expect(WALL_ERROR_TEXT.wall_comment_contact.zh).toBe('评论里不能留联系方式，可以直接私信对方');
    expect(WALL_ERROR_TEXT.wall_post_not_found.zh).toBe('这条表白不存在或已被隐藏');
    expect(WALL_ERROR_TEXT.wall_not_published.zh).toBe('这条表白还没上墙');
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

  it('explains in English that a signed comment needs no reveal', () => {
    // The reveal route refuses a signed comment: its author is already on screen, so there is nothing to reveal or log.
    // 查看作者接口拒绝实名评论：作者已经显示在页面上，没有可查看、也没有需要记录的内容。
    expect(WALL_ERROR_TEXT.wall_reveal_signed).toEqual({ zh: '实名评论无需查看作者', en: 'This comment is signed, so its author is already shown.' });
    expect(wallErrorMessage(new ApiClientError(400, 'wall_reveal_signed', '实名评论无需查看作者'))).toBe('实名评论无需查看作者');
    useLocaleStore.setState({ locale: 'en' });
    expect(errorMessage(new ApiClientError(400, 'wall_reveal_signed', '实名评论无需查看作者'))).toBe('This comment is signed, so its author is already shown.');
    expect(wallErrorMessage(new ApiClientError(409, 'wall_reveal_signed', '这条评论是实名的'))).toBe('This comment is signed, so its author is already shown.');
  });

  it('catches the same sentences with another number or wording', () => {
    useLocaleStore.setState({ locale: 'en' });
    expect(localizedMessage('24 小时内最多发 3 条表白')).toBe('You can post up to 3 confessions in 24 hours.');
    expect(localizedMessage('表白不能超过 800 字')).toBe('Confessions can be 800 characters at most.');
    expect(localizedMessage('评论最多 200 字')).toBe('Comments can be 200 characters at most.');
    expect(localizedMessage('致最多 30 字')).toBe('The "To" line can be 30 characters at most.');
    expect(localizedMessage('最多置顶 5 条')).toBe('You can pin up to 5 confessions.');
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
    expect(wallErrorMessage(new ApiClientError(409, 'wall_pin_limit', '置顶已满'))).toBe('You can pin up to 3 confessions.');
    expect(wallErrorMessage(new ApiClientError(500, 'internal', '未知错误'))).toBe('未知错误');
    // Two moderators deciding the same post: the second gets English, on the member pages and the admin ones alike.
    // 两位管理员处理同一条帖子：后处理的一方在成员页面和管理页面都看到英文。
    const handled = new ApiClientError(409, 'wall_already_handled', '这条表白已经处理过了，请刷新');
    expect(errorMessage(handled)).toBe('Someone already handled this confession. Refresh to see the latest.');
    expect(wallErrorMessage(handled)).toBe('Someone already handled this confession. Refresh to see the latest.');
  });

  it('keeps Chinese in Chinese', () => {
    expect(localizedMessage(WALL_ERROR_TEXT.wall_daily_limit.zh)).toBe('24 小时内最多发 5 条表白');
    expect(wallErrorMessage(new ApiClientError(409, 'wall_pin_limit', '置顶已满'))).toBe('置顶已满');
  });
});
