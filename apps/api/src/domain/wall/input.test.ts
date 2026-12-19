import { describe, expect, it } from 'vitest';
import {
  WALL_COMMENT_MAX,
  WALL_MODERATION_REASON_MAX,
  WALL_POST_MAX,
  WALL_REPORT_NOTE_MAX,
  WALL_SEARCH_MAX,
  WALL_TITLE_MAX,
  WALL_TO_MAX,
} from '@utmmsc/shared';
import {
  readCreateWallComment,
  readCreateWallPost,
  readWallClientId,
  readWallResolve,
  readWallSearchQuery,
  readWallLike,
  readWallModeration,
  readWallMove,
  readWallMute,
  readWallReport,
  readWallReveal,
  readWallSettings,
  readWallTarget,
  WALL_INPUT_MESSAGES,
  WallInputError,
  wallInputCode,
  type WallInputErrorCode,
} from './input';

const CLIENT_ID = 'cid_0123456789';

/** Runs `read` and returns the code it refused with, failing the test when it accepted the input. */
/** 执行 `read` 并返回拒绝时的错误码；若输入被接受则让测试失败。 */
function refusal(read: () => unknown): WallInputErrorCode {
  try {
    read();
  } catch (error) {
    if (error instanceof WallInputError) return error.code;
    throw error;
  }
  throw new Error('expected the input to be refused');
}

describe('WallInputError', () => {
  it('carries the Chinese text of its code, and a long comment answers with the post code', () => {
    const error = new WallInputError('wall_comment_too_long');
    expect(error.message).toBe(`评论最多 ${WALL_COMMENT_MAX} 字`);
    expect(wallInputCode(error.code)).toBe('wall_text_too_long');
    expect(wallInputCode('wall_theme_invalid')).toBe('wall_theme_invalid');
    expect(WALL_INPUT_MESSAGES.wall_text_empty).toBe('写点什么吧');
  });
});

/** A Friday in Toronto; dates in details are checked against it. */
/** 多伦多当地的一个星期五；字段中的日期按它检查。 */
const NOW = new Date('2026-10-23T16:00:00.000Z');
const KEY = (n: number) => `wall/${n.toString(16).padStart(32, '0')}.jpg`;
const crush = (extra: Record<string, unknown> = {}) => ({ clientId: CLIENT_ID, category: 'crush', kind: 'confess', anonymous: true, body: '你好', theme: 'plum', ...extra });
const market = (extra: Record<string, unknown> = {}) => ({
  clientId: CLIENT_ID,
  category: 'market',
  kind: 'sell',
  anonymous: false,
  title: '宜家台灯',
  body: '',
  details: { price: 15, area: 'utm' },
  ...extra,
});

function details(read: () => unknown): { code: WallInputErrorCode; message: string; field: string | undefined } {
  try {
    read();
  } catch (error) {
    if (error instanceof WallInputError) return { code: error.code, message: error.message, field: error.extra?.field };
    throw error;
  }
  throw new Error('expected the input to be refused');
}

describe('readCreateWallPost', () => {
  it('normalizes the body and the 致 line of a 表白, and leaves an empty 致 as null', () => {
    const input = readCreateWallPost(crush({ body: '  你好\r\n\n\n\n世界  ', to: '  给   三楼的你 ', theme: 'sage' }), NOW);
    expect(input).toMatchObject({ clientId: CLIENT_ID, category: 'crush', kind: 'confess', anonymous: true, title: null, to: '给 三楼的你', theme: 'sage', details: {}, media: [] });
    expect(input.body.startsWith('你好')).toBe(true);
    expect(readCreateWallPost(crush({ to: '   ' }), NOW).to).toBeNull();
    expect(readCreateWallPost(crush({ to: undefined }), NOW).to).toBeNull();
  });

  it('never refuses contact details or links: wallPostHolds holds the post instead', () => {
    expect(readCreateWallPost(crush({ body: '加我微信 abc_12345' }), NOW).body).toBe('加我微信 abc_12345');
    expect(readCreateWallPost(crush({ to: '13812345678' }), NOW).to).toBe('13812345678');
  });

  it('refuses an unknown category, a kind of another category and a non-boolean identity', () => {
    expect(refusal(() => readCreateWallPost(crush({ category: 'gossip' }), NOW))).toBe('wall_category_invalid');
    expect(refusal(() => readCreateWallPost(crush({ category: undefined }), NOW))).toBe('wall_category_invalid');
    expect(refusal(() => readCreateWallPost(crush({ kind: 'sell' }), NOW))).toBe('wall_kind_invalid');
    expect(refusal(() => readCreateWallPost(crush({ kind: undefined }), NOW))).toBe('wall_kind_invalid');
    expect(refusal(() => readCreateWallPost(crush({ anonymous: 'yes' }), NOW))).toBe('wall_invalid_body');
    expect(refusal(() => readCreateWallPost(crush({ anonymous: undefined }), NOW))).toBe('wall_invalid_body');
  });

  it('follows each category\'s identity rule', () => {
    expect(readCreateWallPost(crush({ anonymous: false }), NOW).anonymous).toBe(false);
    expect(readCreateWallPost({ ...market(), category: 'lost', kind: 'lost', anonymous: true, details: { place: 'DV', date: '2026-10-22' } }, NOW).anonymous).toBe(true);
    for (const [category, kind] of [
      ['market', 'sell'],
      ['buddy', 'meal'],
      ['housing', 'sublet'],
      ['events', 'event'],
    ]) {
      const error = details(() => readCreateWallPost({ ...market(), category, kind, anonymous: true }, NOW));
      expect(error.code, category).toBe('wall_signed_only');
    }
    expect(details(() => readCreateWallPost(market({ anonymous: true }), NOW)).message).toContain('二手');
  });

  it('reads a title only where the category has one, as one line of at most WALL_TITLE_MAX', () => {
    expect(readCreateWallPost(market({ title: '  宜家\n台灯 ' }), NOW).title).toBe('宜家 台灯');
    expect(refusal(() => readCreateWallPost(market({ title: '   ' }), NOW))).toBe('wall_title_required');
    expect(refusal(() => readCreateWallPost(market({ title: undefined }), NOW))).toBe('wall_title_required');
    expect(refusal(() => readCreateWallPost(market({ title: '灯'.repeat(WALL_TITLE_MAX + 1) }), NOW))).toBe('wall_title_too_long');
    expect(readCreateWallPost(market({ title: '灯'.repeat(WALL_TITLE_MAX) }), NOW).title).toHaveLength(WALL_TITLE_MAX);
    expect(readCreateWallPost(crush({ title: '不该有' }), NOW).title).toBeNull();
  });

  it('allows an empty body only where there is a title, and drops 致 outside 表白', () => {
    expect(readCreateWallPost(market(), NOW).body).toBe('');
    expect(refusal(() => readCreateWallPost(crush({ body: '   ' }), NOW))).toBe('wall_text_empty');
    expect(refusal(() => readCreateWallPost(crush({ body: undefined }), NOW))).toBe('wall_text_empty');
    expect(refusal(() => readCreateWallPost(crush({ body: '字'.repeat(WALL_POST_MAX + 1) }), NOW))).toBe('wall_text_too_long');
    expect(readCreateWallPost(crush({ body: '字'.repeat(WALL_POST_MAX) }), NOW).body).toHaveLength(WALL_POST_MAX);
    expect(refusal(() => readCreateWallPost(crush({ to: '人'.repeat(WALL_TO_MAX + 1) }), NOW))).toBe('wall_to_too_long');
    expect(readCreateWallPost(market({ to: '某人' }), NOW).to).toBeNull();
    expect(readCreateWallPost({ ...crush(), category: 'vent', kind: 'vent', to: '某人' }, NOW).to).toBeNull();
  });

  it('keeps the details the category takes, and names the field that failed', () => {
    expect(readCreateWallPost(market({ details: { price: 15, area: 'utm', course: 'MAT135' } }), NOW).details).toEqual({ price: 15, area: 'utm' });
    const missing = details(() => readCreateWallPost(market({ details: { area: 'utm' } }), NOW));
    expect(missing).toEqual({ code: 'wall_details_invalid', message: '请填写价格', field: 'price' });
    const bad = details(() => readCreateWallPost(market({ details: { price: -3, area: 'utm' } }), NOW));
    expect(bad).toEqual({ code: 'wall_details_invalid', message: '价格填写不正确', field: 'price' });
    expect(details(() => readCreateWallPost(market({ details: 'cheap' }), NOW))).toEqual({ code: 'wall_details_invalid', message: '帖子信息填写不正确', field: 'details' });
  });

  it('names a refused field as the composer labels its row for the category and kind', () => {
    const housing = (kind: string, fields: Record<string, unknown>) => ({ ...market(), category: 'housing', kind, details: { area: 'utm', start: '2026-11-01', ...fields } });
    const cases: [Record<string, unknown>, string, string][] = [
      [market({ kind: 'buy', details: { area: 'utm', price: 0 } }), '预算填写不正确', 'price'],
      [market({ details: { area: 'utm', price: 2_000_000 } }), '价格填写不正确', 'price'],
      [housing('seek', { rent: 0 }), '每月预算填写不正确', 'rent'],
      [housing('sublet', { end: '2027-04-30' }), '请填写月租', 'rent'],
      [housing('roommate', { rent: -5 }), '月租填写不正确', 'rent'],
      [housing('seek', { start: undefined }), '请填写起租日期', 'start'],
      [{ ...market(), category: 'lost', kind: 'lost', anonymous: true, details: { place: 'DV' } }, '请填写丢失日期', 'date'],
      [{ ...market(), category: 'lost', kind: 'found', anonymous: true, details: { place: 'DV', date: '2026-11-30' } }, '捡到日期填写不正确', 'date'],
      [{ ...market(), category: 'lost', kind: 'found', anonymous: true, details: { date: '2026-10-22' } }, '请填写捡到地点', 'place'],
      [{ ...market(), category: 'buddy', kind: 'ride', body: '去机场', details: { place: 'x'.repeat(200) } }, '路线填写不正确', 'place'],
      [{ ...market(), category: 'buddy', kind: 'meal', body: '约饭', details: { spots: 99 } }, '还差几人填写不正确', 'spots'],
      [{ ...market(), category: 'lost', kind: 'found', anonymous: true, details: { place: 'DV', date: '2026-10-22', handedTo: 'x'.repeat(200) } }, '已交到填写不正确', 'handedTo'],
      [{ ...market(), category: 'ask', kind: 'question', anonymous: true, body: '求助', details: { course: '???' } }, '课程代码填写不正确', 'course'],
    ];
    for (const [body, message, field] of cases) {
      expect(details(() => readCreateWallPost(body, NOW)), message).toEqual({ code: 'wall_details_invalid', message, field });
    }
  });

  it('says an end date must come after the start date, and keeps the plain wording for an end date out of range', () => {
    const sublet = (start: unknown, end: unknown) => ({ ...market(), category: 'housing', kind: 'sublet', details: { area: 'utm', rent: 800, start, end } });
    for (const end of ['2026-11-01', '2026-10-25']) {
      expect(details(() => readCreateWallPost(sublet('2026-11-01', end), NOW))).toEqual({ code: 'wall_details_invalid', message: '结束日期要晚于起租日期', field: 'end' });
    }
    expect(readCreateWallPost(sublet('2026-11-01', '2026-11-02'), NOW).details).toMatchObject({ start: '2026-11-01', end: '2026-11-02' });
    expect(details(() => readCreateWallPost(sublet('2026-11-01', '2026-02-30'), NOW)).message).toBe('结束日期填写不正确');
    expect(details(() => readCreateWallPost(sublet('2026-11-01', '2040-01-01'), NOW)).message).toBe('结束日期填写不正确');
    expect(details(() => readCreateWallPost(sublet('2026-11-01', undefined), NOW)).message).toBe('请填写结束日期');
  });

  it('stores the pick in 表白 and 树洞 (plum when absent), and the category\'s own colour elsewhere', () => {
    expect(readCreateWallPost(crush({ theme: undefined }), NOW).theme).toBe('plum');
    expect(readCreateWallPost({ ...crush(), category: 'vent', kind: 'vent', theme: 'mist' }, NOW).theme).toBe('mist');
    expect(refusal(() => readCreateWallPost(crush({ theme: 'gold' }), NOW))).toBe('wall_theme_invalid');
    expect(readCreateWallPost(market({ theme: 'plum' }), NOW).theme).toBe('sand');
    expect(readCreateWallPost(market({ theme: 'gold' }), NOW).theme).toBe('sand');
  });

  it('reads at most the category\'s images, each with two distinct keys the API issued', () => {
    const two = [
      { key: KEY(1), previewKey: KEY(2), width: 9, height: 9 },
      { key: KEY(3), previewKey: KEY(4) },
    ];
    expect(readCreateWallPost(market({ media: two }), NOW).media).toEqual([
      { key: KEY(1), previewKey: KEY(2) },
      { key: KEY(3), previewKey: KEY(4) },
    ]);
    expect(readCreateWallPost(market({ media: null }), NOW).media).toEqual([]);
    const ten = Array.from({ length: 10 }, (_, i) => ({ key: KEY(2 * i + 1), previewKey: KEY(2 * i + 2) }));
    expect(refusal(() => readCreateWallPost(market({ media: ten }), NOW))).toBe('wall_media_too_many');
    expect(refusal(() => readCreateWallPost(crush({ media: [two[0]] }), NOW))).toBe('wall_media_too_many');
    expect(details(() => readCreateWallPost(crush({ media: [two[0]] }), NOW)).message).toBe('表白帖不能带图片');
    for (const media of [
      'x',
      [{ key: KEY(1) }],
      [{ key: KEY(1), previewKey: KEY(1) }],
      [two[0], { key: KEY(2), previewKey: KEY(5) }],
      [{ key: 'wall/../secret.jpg', previewKey: KEY(2) }],
      [{ key: KEY(1).toUpperCase(), previewKey: KEY(2) }],
      [{ key: 'moments/abc.jpg', previewKey: KEY(2) }],
      [null],
    ]) {
      expect(refusal(() => readCreateWallPost(market({ media }), NOW)), JSON.stringify(media)).toBe('wall_media_invalid');
    }
  });

  it('reads the clientId on its own, so a retry can be looked up before anything else is checked', () => {
    expect(readWallClientId(crush({ details: 'anything', category: 'gossip' }))).toBe(CLIENT_ID);
    expect(refusal(() => readWallClientId(crush({ clientId: 'short' })))).toBe('wall_invalid_body');
    expect(refusal(() => readWallClientId({}))).toBe('wall_invalid_body');
  });

  it('refuses a bad clientId and a body of the wrong type', () => {
    expect(refusal(() => readCreateWallPost(crush({ clientId: 'short' }), NOW))).toBe('wall_invalid_body');
    expect(refusal(() => readCreateWallPost(crush({ body: 42 }), NOW))).toBe('wall_invalid_body');
    expect(refusal(() => readCreateWallPost(market({ title: 42 }), NOW))).toBe('wall_invalid_body');
  });
});

describe('readWallResolve and readWallSearchQuery', () => {
  it('reads the resolved state as a boolean', () => {
    expect(readWallResolve({ resolved: true })).toBe(true);
    expect(readWallResolve({ resolved: false })).toBe(false);
    expect(refusal(() => readWallResolve({ resolved: 'yes' }))).toBe('wall_invalid_body');
    expect(refusal(() => readWallResolve({}))).toBe('wall_invalid_body');
  });

  it('folds the query to one line of WALL_SEARCH_MIN..WALL_SEARCH_MAX code points', () => {
    expect(readWallSearchQuery('  MAT\n135 ')).toBe('MAT 135');
    expect(readWallSearchQuery('台灯')).toBe('台灯');
    expect(readWallSearchQuery('字'.repeat(WALL_SEARCH_MAX))).toHaveLength(WALL_SEARCH_MAX);
    for (const q of [undefined, '', ' 灯 ', '字'.repeat(WALL_SEARCH_MAX + 1)]) expect(refusal(() => readWallSearchQuery(q))).toBe('wall_search_query');
  });
});

describe('readCreateWallComment', () => {
  it('reads an anonymous or signed comment and an optional reply', () => {
    expect(readCreateWallComment({ clientId: CLIENT_ID, body: ' 好甜 ', anonymous: true })).toEqual({ clientId: CLIENT_ID, body: '好甜', anonymous: true, replyToCommentId: null });
    expect(readCreateWallComment({ clientId: CLIENT_ID, body: '好甜', anonymous: false, replyToCommentId: 'wcm_1' })).toMatchObject({ anonymous: false, replyToCommentId: 'wcm_1' });
  });

  it('refuses contact details, an empty or long text, a missing choice and a bad reply id', () => {
    expect(refusal(() => readCreateWallComment({ clientId: CLIENT_ID, body: 'vx: abc_12345', anonymous: true }))).toBe('wall_comment_contact');
    expect(refusal(() => readCreateWallComment({ clientId: CLIENT_ID, body: '', anonymous: true }))).toBe('wall_text_empty');
    expect(refusal(() => readCreateWallComment({ clientId: CLIENT_ID, body: '字'.repeat(WALL_COMMENT_MAX + 1), anonymous: true }))).toBe('wall_comment_too_long');
    expect(refusal(() => readCreateWallComment({ clientId: CLIENT_ID, body: '好', anonymous: 'yes' }))).toBe('wall_invalid_body');
    expect(refusal(() => readCreateWallComment({ clientId: CLIENT_ID, body: '好', anonymous: true, replyToCommentId: '' }))).toBe('wall_invalid_body');
    expect(refusal(() => readCreateWallComment({ clientId: CLIENT_ID, body: '好', anonymous: true, replyToCommentId: 'x'.repeat(101) }))).toBe('wall_invalid_body');
  });
});

describe('the other bodies', () => {
  it('reads a like as the wanted state', () => {
    expect(readWallLike({ liked: true })).toBe(true);
    expect(readWallLike({ liked: false })).toBe(false);
    expect(refusal(() => readWallLike({ liked: 1 }))).toBe('wall_invalid_body');
  });

  it('reads a report with a reason and an optional note', () => {
    expect(readWallReport({ targetType: 'post', targetId: 'wps_1', reason: 'privacy' })).toEqual({ targetType: 'post', targetId: 'wps_1', reason: 'privacy', note: null });
    expect(readWallReport({ targetType: 'comment', targetId: 'wcm_1', reason: 'other', note: ' 说明 ' }).note).toBe('说明');
    expect(refusal(() => readWallReport({ targetType: 'post', targetId: 'wps_1', reason: 'boring' }))).toBe('wall_report_reason');
    expect(refusal(() => readWallReport({ targetType: 'post', targetId: 'wps_1', reason: 'spam', note: '字'.repeat(WALL_REPORT_NOTE_MAX + 1) }))).toBe('wall_note_too_long');
    expect(refusal(() => readWallReport({ targetType: 'member', targetId: 'm1', reason: 'spam' }))).toBe('wall_invalid_body');
  });

  it('reads an optional moderation reason on one line', () => {
    expect(readWallModeration({})).toBeNull();
    expect(readWallModeration({ reason: '  不友善\n的内容 ' })).toBe('不友善 的内容');
    expect(refusal(() => readWallModeration({ reason: '字'.repeat(WALL_MODERATION_REASON_MAX + 1) }))).toBe('wall_reason_too_long');
  });

  it('reads a move to a category and one of its kinds, with an optional reason', () => {
    expect(readWallMove({ category: 'market', kind: 'buy' })).toEqual({ category: 'market', kind: 'buy', reason: null });
    expect(readWallMove({ category: 'lost', kind: 'found', reason: ' 发错分类\n了 ' })).toEqual({ category: 'lost', kind: 'found', reason: '发错分类 了' });
    expect(readWallMove({ category: 'vent', kind: 'vent', reason: '   ' }).reason).toBeNull();
    expect(refusal(() => readWallMove({ category: 'gossip', kind: 'vent' }))).toBe('wall_category_invalid');
    expect(refusal(() => readWallMove({ kind: 'sell' }))).toBe('wall_category_invalid');
    expect(refusal(() => readWallMove({ category: 'market', kind: 'lost' }))).toBe('wall_kind_invalid');
    expect(refusal(() => readWallMove({ category: 'market' }))).toBe('wall_kind_invalid');
    expect(refusal(() => readWallMove({ category: 'market', kind: 'sell', reason: '字'.repeat(WALL_MODERATION_REASON_MAX + 1) }))).toBe('wall_reason_too_long');
    expect(WALL_INPUT_MESSAGES.wall_move_identity).toBe('匿名帖不能移到需要实名的分类');
    expect(WALL_INPUT_MESSAGES.wall_move_media).toBe('这条帖子的图片太多，不能移到这个分类');
  });

  it('reads a mute with a listed length and a required reason', () => {
    expect(readWallMute({ targetType: 'post', targetId: 'wps_1', days: 7, reason: '骚扰' })).toEqual({ targetType: 'post', targetId: 'wps_1', days: 7, reason: '骚扰' });
    expect(readWallMute({ targetType: 'comment', targetId: 'wcm_1', days: null, reason: '骚扰' }).days).toBeNull();
    expect(refusal(() => readWallMute({ targetType: 'post', targetId: 'wps_1', days: 3, reason: '骚扰' }))).toBe('wall_mute_days_invalid');
    expect(refusal(() => readWallMute({ targetType: 'post', targetId: 'wps_1', reason: '骚扰' }))).toBe('wall_mute_days_invalid');
    expect(refusal(() => readWallMute({ targetType: 'post', targetId: 'wps_1', days: 1, reason: '  ' }))).toBe('wall_reason_required');
  });

  it('asks a reveal for a reason of at least four characters', () => {
    expect(readWallReveal({ targetType: 'post', targetId: 'wps_1', reason: '多次骚扰' }).reason).toBe('多次骚扰');
    expect(refusal(() => readWallReveal({ targetType: 'post', targetId: 'wps_1', reason: '骚扰' }))).toBe('wall_reveal_reason');
    expect(refusal(() => readWallReveal({ targetType: 'post', targetId: 'wps_1' }))).toBe('wall_reveal_reason');
  });

  it('reads a target and the review switch', () => {
    expect(readWallTarget({ targetType: 'comment', targetId: 'wcm_1' })).toEqual({ targetType: 'comment', targetId: 'wcm_1' });
    expect(refusal(() => readWallTarget({ targetType: 'post' }))).toBe('wall_invalid_body');
    expect(readWallSettings({ reviewMode: 'all' })).toBe('all');
    expect(refusal(() => readWallSettings({ reviewMode: 'some' }))).toBe('wall_review_mode_invalid');
  });
});
