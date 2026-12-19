import { describe, expect, it, vi } from 'vitest';
import type { WallPost } from '@utmmsc/shared';
import { wallPostMenu, type WallPostMenuHandlers } from './postMenu';

const NOW = Date.parse('2026-12-18T12:00:00Z');
const zh = (text: string) => text;

function post(extra: Partial<WallPost> = {}): WallPost {
  return {
    id: 'w1',
    category: 'market',
    kind: 'sell',
    anonymous: false,
    author: null,
    title: '台灯',
    body: '',
    to: null,
    details: { price: 40, area: 'utm' },
    media: [],
    theme: 'sand',
    createdAt: '2026-12-10T12:00:00Z',
    bumpedAt: null,
    state: 'open',
    resolvedAt: null,
    expiresAt: null,
    pinned: false,
    likeCount: 0,
    likedByMe: false,
    commentCount: 0,
    isMine: false,
    canDelete: false,
    canReport: true,
    canInteract: true,
    canLike: false,
    canModerate: false,
    canResolve: false,
    canBump: false,
    ...extra,
  };
}

function handlers(): WallPostMenuHandlers {
  return { resolve: vi.fn(), bump: vi.fn(), report: vi.fn(), remove: vi.fn(), pin: vi.fn(), hide: vi.fn(), mute: vi.fn() };
}

const labels = (menu: ReturnType<typeof wallPostMenu>) => menu.options.map((option) => option.label);

describe('wall post menu', () => {
  it('offers the author the category’s own mark, 擦亮 and 删除', () => {
    const h = handlers();
    const menu = wallPostMenu(post({ isMine: true, canDelete: true, canReport: false, canResolve: true, canBump: true }), zh, NOW, h);
    expect(labels(menu)).toEqual(['标记为已出', '擦亮', '删除']);
    expect(menu.title).toBeUndefined();
    menu.options[0]?.onSelect();
    expect(h.resolve).toHaveBeenCalledWith(expect.objectContaining({ id: 'w1' }), true);
    menu.options[1]?.onSelect();
    expect(h.bump).toHaveBeenCalledTimes(1);
  });

  it('offers 重新开放 on a resolved post, and the 擦亮 countdown as the title while it waits', () => {
    const h = handlers();
    const menu = wallPostMenu(
      post({ isMine: true, canDelete: true, canReport: false, canResolve: true, state: 'resolved', bumpAvailableAt: '2026-12-21T12:00:00Z' }),
      zh,
      NOW,
      h,
    );
    expect(labels(menu)).toEqual(['重新开放', '删除']);
    expect(menu.title).toBe('3 天后可以擦亮');
    menu.options[0]?.onSelect();
    expect(h.resolve).toHaveBeenCalledWith(expect.objectContaining({ id: 'w1' }), false);
  });

  it('shows someone else only 投诉, and a moderator 置顶, 隐藏 and 禁言 too', () => {
    expect(labels(wallPostMenu(post(), zh, NOW, handlers()))).toEqual(['投诉']);
    const h = handlers();
    const menu = wallPostMenu(post({ canModerate: true, pinned: true, bumpAvailableAt: '2026-12-21T12:00:00Z' }), zh, NOW, h);
    expect(labels(menu)).toEqual(['投诉', '取消置顶', '隐藏（管理员）', '禁言作者']);
    expect(menu.title).toBeUndefined();
    menu.options[1]?.onSelect();
    expect(h.pin).toHaveBeenCalledWith(expect.objectContaining({ id: 'w1' }), false);
    menu.options[0]?.onSelect();
    expect(h.report).toHaveBeenCalledWith({ targetType: 'post', targetId: 'w1', postId: 'w1' });
  });

  it('offers nothing to mark in a category with nothing to mark, and is empty when nothing is allowed', () => {
    expect(labels(wallPostMenu(post({ category: 'crush', kind: 'confess', isMine: true, canResolve: true, canReport: false }), zh, NOW, handlers()))).toEqual([]);
    expect(labels(wallPostMenu(post({ canReport: false }), zh, NOW, handlers()))).toEqual([]);
  });
});
