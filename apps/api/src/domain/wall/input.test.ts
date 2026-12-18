import { describe, expect, it } from 'vitest';
import { WALL_COMMENT_MAX, WALL_MODERATION_REASON_MAX, WALL_POST_MAX, WALL_REPORT_NOTE_MAX, WALL_TO_MAX } from '@utmmsc/shared';
import {
  readCreateWallComment,
  readCreateWallPost,
  readWallLike,
  readWallModeration,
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

describe('readCreateWallPost', () => {
  it('normalizes the body and the 致 line, and leaves an empty 致 as null', () => {
    const input = readCreateWallPost({ clientId: CLIENT_ID, body: '  你好\r\n\n\n\n世界  ', to: '  给   三楼的你 ', theme: 'sage' });
    expect(input).toMatchObject({ clientId: CLIENT_ID, to: '给 三楼的你', theme: 'sage', hasContact: false });
    expect(input.body.startsWith('你好')).toBe(true);
    expect(readCreateWallPost({ clientId: CLIENT_ID, body: '你好', to: '   ', theme: 'plum' }).to).toBeNull();
    expect(readCreateWallPost({ clientId: CLIENT_ID, body: '你好', theme: 'plum' }).to).toBeNull();
  });

  it('flags contact details in the body or the 致 line instead of refusing them', () => {
    expect(readCreateWallPost({ clientId: CLIENT_ID, body: '加我微信 abc_12345', theme: 'plum' }).hasContact).toBe(true);
    expect(readCreateWallPost({ clientId: CLIENT_ID, body: '你好', to: '13812345678', theme: 'plum' }).hasContact).toBe(true);
  });

  it('refuses an empty or long body, a long 致 line, an unknown theme and a bad clientId', () => {
    expect(refusal(() => readCreateWallPost({ clientId: CLIENT_ID, body: '   ', theme: 'plum' }))).toBe('wall_text_empty');
    expect(refusal(() => readCreateWallPost({ clientId: CLIENT_ID, theme: 'plum' }))).toBe('wall_text_empty');
    expect(refusal(() => readCreateWallPost({ clientId: CLIENT_ID, body: '字'.repeat(WALL_POST_MAX + 1), theme: 'plum' }))).toBe('wall_text_too_long');
    expect(readCreateWallPost({ clientId: CLIENT_ID, body: '字'.repeat(WALL_POST_MAX), theme: 'plum' }).body).toHaveLength(WALL_POST_MAX);
    expect(refusal(() => readCreateWallPost({ clientId: CLIENT_ID, body: '你好', to: '人'.repeat(WALL_TO_MAX + 1), theme: 'plum' }))).toBe('wall_to_too_long');
    expect(refusal(() => readCreateWallPost({ clientId: CLIENT_ID, body: '你好', theme: 'gold' }))).toBe('wall_theme_invalid');
    expect(refusal(() => readCreateWallPost({ clientId: CLIENT_ID, body: '你好' }))).toBe('wall_theme_invalid');
    expect(refusal(() => readCreateWallPost({ clientId: 'short', body: '你好', theme: 'plum' }))).toBe('wall_invalid_body');
    expect(refusal(() => readCreateWallPost({ clientId: CLIENT_ID, body: 42, theme: 'plum' }))).toBe('wall_invalid_body');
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
