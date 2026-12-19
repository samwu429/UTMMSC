import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import type { WallAction, WallMute } from '@utmmsc/shared';
import { useLocaleStore } from '../../../shared/i18n/locale';
import { LogRow, MuteRow } from './WallPanels';

/**
 * The rows of the 禁言 tab, checked on the server render: 解除 only where the server allows it, and nothing else that
 * differs between a row that can be lifted and one that cannot.
 * 「禁言」标签中的行，检查服务端渲染结果：只在服务器允许时显示「解除」，可解除与不可解除的行除此之外没有任何不同。
 */

function mute(extra: Partial<WallMute> = {}): WallMute {
  return {
    id: 'wm_1',
    targetType: 'comment',
    excerpt: '我也想认识',
    postId: 'wp_1',
    until: 'forever',
    reason: '骚扰',
    createdAt: '2026-12-01T10:00:00.000Z',
    createdBy: { id: 'mem_officer', displayName: '李四', avatarKey: null, role: 'head_publicity', title: '宣传部部长' },
    canLift: true,
    ...extra,
  };
}

const render = (row: WallMute) => renderToStaticMarkup(createElement(MuteRow, { mute: row, busy: false, onLift: () => undefined }));
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/\s+/g, ' ').trim();

/**
 * English for the rest of a test. A server render reads a store's initial state, so that object says English too
 * until afterEach puts Chinese back.
 * 本测试余下部分使用英文。服务端渲染读取 store 的初始状态，所以这个对象也改为英文，直到 afterEach 恢复中文。
 */
function inEnglish() {
  useLocaleStore.setState({ locale: 'en' });
  useLocaleStore.getInitialState().locale = 'en';
}

afterEach(() => {
  useLocaleStore.getInitialState().locale = 'zh';
  useLocaleStore.setState({ locale: 'zh' });
});

describe('a row of 禁言', () => {
  it('offers 解除 when the server says this viewer may lift the mute', () => {
    const html = render(mute({ canLift: true }));
    expect(html).toMatch(/<button[^>]*>\s*解除\s*<\/button>/);
    expect(text(html)).not.toContain('你不能解除这条禁言');
  });

  it('shows a read-only note and no button when the viewer may not lift it', () => {
    const html = render(mute({ canLift: false }));
    expect(html).not.toContain('<button');
    expect(text(html)).toContain('你不能解除这条禁言');
    inEnglish();
    const english = render(mute({ canLift: false }));
    expect(english).not.toContain('<button');
    expect(text(english)).toContain("You can't lift this mute");
  });

  it('shows a mute placed on the viewer like any other they cannot lift', () => {
    // The server lists it for everyone, with canLift false for the muted moderator only; the row must not say why.
    // 服务器把它列给每一位管理员，只对被禁言的管理员本人发送 canLift 为 false；这一行不能说明原因。
    const own = text(render(mute({ canLift: false, createdBy: { id: 'mem_other', displayName: '王五', avatarKey: null, role: 'president', title: '主席' } })));
    expect(own).toContain('你不能解除这条禁言');
    expect(own).not.toMatch(/你自己|你本人|your own/i);
  });

  it('tells nothing more about the mute when it cannot be lifted: the rest of the row is the same', () => {
    // The note gives no reason, so a row never hints at who is muted or whether the comment was signed.
    // 说明不写原因，因此任何一行都不会暗示被禁言的是谁，或评论是否实名。
    for (const targetType of ['post', 'comment'] as const) {
      const liftable = text(render(mute({ targetType, canLift: true }))).replace(/解除$/, '').trim();
      const fixed = text(render(mute({ targetType, canLift: false }))).replace(/你不能解除这条禁言$/, '').trim();
      expect(fixed).toBe(liftable);
      expect(fixed).not.toMatch(/实名|职位|自己/);
    }
  });
});

describe('a line of 操作记录', () => {
  function action(extra: Partial<WallAction> = {}): WallAction {
    return {
      id: 'wa_1',
      action: 'move_post',
      actor: { id: 'mem_officer', displayName: '李四', avatarKey: null, role: 'head_publicity', title: '宣传部部长' },
      targetType: 'post',
      targetId: 'wp_1',
      postId: 'wp_1',
      excerpt: '宜家书桌',
      reason: null,
      move: { from: { category: 'market', kind: 'sell' }, to: { category: 'lost', kind: 'found' } },
      createdAt: '2026-12-01T10:00:00.000Z',
      ...extra,
    };
  }
  const line = (row: WallAction) => text(renderToStaticMarkup(createElement(LogRow, { action: row })));

  it('says what a move did and where the post went, even with no reason given', () => {
    const zh = line(action());
    expect(zh).toContain('移动了帖子分类');
    expect(zh).toContain('二手 · 出 → 失物 · 捡到');
    expect(zh).toContain('「宜家书桌」');
    inEnglish();
    const en = line(action());
    expect(en).toContain('Moved a post');
    expect(en).toContain('Market · Selling → Lost · Found');
  });

  it('shows no from and to on any other line', () => {
    expect(line(action({ action: 'hide_post', move: null }))).not.toContain('→');
  });
});
