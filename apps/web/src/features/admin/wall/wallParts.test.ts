import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WallComment, WallPerson, WallPost, WallQueueItem } from '@utmmsc/shared';
import { useSessionStore } from '../../../shared/session/store';
import { RevealedMember } from './WallSheets';
import { OutrankedNote, WallItemCard, WallQueueRow } from './wallParts';

/**
 * Anonymity on the moderator's screens: what a row and a card render for anonymous content, checked on the server
 * render. A media token is set, so any avatar drawn from a real member would show up as an image.
 * 管理员界面上的匿名：检查服务端渲染出的行和卡片对匿名内容显示了什么。设置了媒体令牌，因此任何取自真实成员的头像都会显示为图片。
 */

function post(extra: Partial<WallPost> = {}): WallPost {
  return {
    id: 'wp_1',
    body: '图书馆三楼靠窗的你，今天也很好看',
    to: '图书馆三楼的你',
    theme: 'sage',
    createdAt: '2026-12-01T10:00:00.000Z',
    pinned: false,
    likeCount: 3,
    likedByMe: false,
    commentCount: 1,
    isMine: false,
    canDelete: false,
    canReport: false,
    canInteract: false,
    canModerate: true,
    status: 'published',
    ...extra,
  };
}

function comment(extra: Partial<WallComment> = {}): WallComment {
  return {
    id: 'wc_1',
    postId: 'wp_1',
    voice: { kind: 'anonymous', alias: 2 },
    replyTo: { kind: 'anonymous', alias: 0 },
    replyToCommentId: 'wc_0',
    body: '我也想认识',
    createdAt: '2026-12-01T11:00:00.000Z',
    isMine: false,
    canDelete: false,
    canReport: false,
    canModerate: true,
    ...extra,
  };
}

function item(extra: Partial<WallQueueItem> = {}): WallQueueItem {
  return {
    targetType: 'post',
    post: post(),
    comment: null,
    status: 'published',
    holdReason: null,
    autoHidden: false,
    hiddenReason: null,
    reports: { count: 2, reasons: { privacy: 2 }, notes: ['写了宿舍号'], latestAt: '2026-12-02T10:00:00.000Z' },
    muted: false,
    ...extra,
  };
}

const SIGNED: WallPerson = { id: 'mem_signed', displayName: '张三', avatarKey: 'avatars/mem_signed/a.webp', role: 'president', title: '主席' };

function render(element: ReactElement): string {
  return renderToStaticMarkup(createElement(MemoryRouter, null, element));
}

const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe('anonymity on the moderator screens', () => {
  // Layout effects warn on every server render; the markup is what is checked.
  // layout effect 在每次服务端渲染时都会警告；这里检查的是标记。
  beforeEach(() => {
    useSessionStore.setState({ mediaToken: 'tok' });
    const error = console.error;
    vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      if (String(args[0]).includes('useLayoutEffect does nothing on the server')) return;
      error(...args);
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    useSessionStore.setState({ mediaToken: null });
  });

  it('draws a confession with no author, no avatar and no profile link, in its card and its row', () => {
    for (const html of [render(createElement(WallItemCard, { item: item() })), render(createElement(WallQueueRow, { item: item(), rowId: 'post:wp_1', to: '/admin/wall/post/wp_1', replace: false, selected: false }))]) {
      expect(html).not.toContain('/directory/');
      expect(html).not.toMatch(/<img /);
      expect(text(html)).toContain('图书馆三楼靠窗的你');
    }
  });

  it('shows an anonymous comment by its name on the post only, including who it answers', () => {
    const anonymous = item({ targetType: 'comment', comment: comment(), status: 'visible' });
    const card = render(createElement(WallItemCard, { item: anonymous }));
    const row = render(createElement(WallQueueRow, { item: anonymous, rowId: 'comment:wc_1', to: '/admin/wall/comment/wc_1', replace: false, selected: false }));
    for (const html of [card, row]) {
      expect(html).not.toContain('/directory/');
      expect(html).not.toMatch(/<img /);
      expect(text(html)).toContain('青柠');
    }
    expect(text(card)).toContain('回复 楼主');
    expect(text(card)).toContain('匿名内容不显示作者');
  });

  it('shows the reports without any reporter', () => {
    const html = text(render(createElement(WallItemCard, { item: item() })));
    expect(html).toContain('2 位同学投诉');
    expect(html).toContain('泄露隐私');
    expect(html).toContain('写了宿舍号');
    expect(html).toContain('投诉人不会显示');
  });

  it('names the member of a signed comment, who chose to sign it', () => {
    const signed = item({ targetType: 'comment', comment: comment({ voice: { kind: 'signed', person: SIGNED } }), status: 'visible' });
    const html = render(createElement(WallItemCard, { item: signed }));
    expect(html).toContain('href="/directory/mem_signed"');
    expect(text(html)).toContain('张三');
    expect(text(html)).toContain('这是实名评论');
  });

  it('says why a post waits for review, naming the kind of contact found', () => {
    const held = item({ status: 'pending', holdReason: 'contact', reports: null, post: post({ body: '加我微信 abc_12345', status: 'pending' }) });
    const html = text(render(createElement(WallItemCard, { item: held })));
    expect(html).toContain('待审核 · 含联系方式');
    expect(html).toContain('微信号');
  });

  it('shows a revealed member only where the reveal sheet puts them, with their profile', () => {
    const html = render(createElement(RevealedMember, { member: SIGNED }));
    expect(html).toContain('href="/directory/mem_signed"');
    expect(text(html)).toContain('张三');
    expect(text(html)).toContain('主席');
  });
});

describe('titles, automatic hides and senior signers', () => {
  beforeEach(() => {
    const error = console.error;
    vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      if (String(args[0]).includes('useLayoutEffect does nothing on the server')) return;
      error(...args);
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // The server's title is Chinese only; this one differs from the role's label, so the render shows which it used.
  // 服务器给出的头衔只有中文；这里故意与身份名称不同，渲染结果因此能看出用的是哪一个。
  const STALE: WallPerson = { ...SIGNED, title: '旧头衔' };

  it('titles a signed commenter and a revealed member from their role, through the locale labels', () => {
    const signed = item({ targetType: 'comment', comment: comment({ voice: { kind: 'signed', person: STALE } }), status: 'visible' });
    for (const html of [render(createElement(WallItemCard, { item: signed })), render(createElement(RevealedMember, { member: STALE }))]) {
      expect(text(html)).toContain('主席');
      expect(html).not.toContain('旧头衔');
    }
  });

  it('shows no title for a signed member without one', () => {
    const plain = item({ targetType: 'comment', comment: comment({ voice: { kind: 'signed', person: { ...SIGNED, role: 'student', title: null } } }), status: 'visible' });
    expect(text(render(createElement(WallItemCard, { item: plain })))).not.toContain('在校生');
  });

  // An automatic hide as the server sends it: autoHidden on the item, the auto flag on a comment, and no reason.
  // 服务器发送的自动隐藏：条目上 autoHidden 为 true，评论上带 auto 标记，没有理由。
  const REPORTED = { count: 3, reasons: { harassment: 3 }, notes: [], latestAt: '2026-12-02T10:00:00.000Z' };

  it('describes a hide that reports made as automatic, with no officer and no reason', () => {
    const autoPost = item({ status: 'hidden', autoHidden: true, hiddenReason: null, reports: REPORTED, post: post({ status: 'hidden' }) });
    const autoComment = item({
      targetType: 'comment',
      status: 'hidden',
      autoHidden: true,
      hiddenReason: null,
      reports: REPORTED,
      comment: comment({ hidden: { at: '2026-12-02T10:00:00.000Z', reason: null, auto: true } }),
    });
    for (const autoHidden of [autoPost, autoComment]) {
      const html = text(render(createElement(WallItemCard, { item: autoHidden })));
      expect(html).toContain('已自动隐藏');
      expect(html).toContain('已隐藏 · 多人投诉');
      expect(html).not.toContain('已被管理员隐藏');
      expect(html).not.toContain('原因：');
    }
  });

  it('shows the reason an officer gave for a hide', () => {
    const byHand = item({ status: 'hidden', hiddenReason: '泄露隐私', reports: null });
    const html = text(render(createElement(WallItemCard, { item: byHand })));
    expect(html).toContain('已被管理员隐藏');
    expect(html).toContain('原因：泄露隐私');
  });

  it('explains why a signed comment by a senior member offers no decisions', () => {
    expect(text(render(createElement(OutrankedNote)))).toContain('职位不低于你的成员实名发表');
  });
});
