import { describe, expect, it } from 'vitest';
import type { WallComment } from '@utmmsc/shared';
import { wallCommentActions } from './commentActions';

type Flags = Pick<WallComment, 'hidden' | 'canReport' | 'canDelete' | 'canModerate'>;

const plain: Flags = { canReport: false, canDelete: false, canModerate: false };
const HIDDEN = { at: '2026-12-01T13:00:00.000Z', reason: null };

describe('the ··· menu of a wall comment', () => {
  it('offers 回复, 投诉 and 删除 as allowed, in menu order', () => {
    expect(wallCommentActions({ ...plain, canReport: true }, true)).toEqual(['reply', 'report']);
    expect(wallCommentActions({ ...plain, canDelete: true }, true)).toEqual(['reply', 'delete']);
    expect(wallCommentActions({ ...plain, canReport: true, canDelete: true, canModerate: true }, true)).toEqual(['reply', 'report', 'delete', 'hide', 'mute']);
  });

  it('gives a moderator 恢复 in place of 隐藏 on a hidden comment, and nobody 回复 or 投诉 there', () => {
    expect(wallCommentActions({ ...plain, canReport: true, canModerate: true, hidden: HIDDEN }, true)).toEqual(['restore', 'mute']);
    expect(wallCommentActions({ ...plain, canReport: true, canDelete: true, hidden: HIDDEN }, true)).toEqual(['delete']);
  });

  it('is empty when nothing is allowed, so the row draws no ···', () => {
    // Muted, or on a post that is not on the wall, with nothing the server allows on the comment itself.
    // 被禁言，或帖子不在墙上，而服务器对这条评论本身也不允许任何操作。
    expect(wallCommentActions(plain, false)).toEqual([]);
    // A hidden comment the viewer may only have replied to or reported.
    // 一条被隐藏的评论，查看者原本只能回复或投诉。
    expect(wallCommentActions({ ...plain, canReport: true, hidden: HIDDEN }, true)).toEqual([]);
    // The control: being able to reply is enough for a menu.
    // 对照：能回复就足以有菜单。
    expect(wallCommentActions(plain, true)).toEqual(['reply']);
  });
});
