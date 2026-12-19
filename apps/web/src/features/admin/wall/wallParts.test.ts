import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WallComment, WallPerson, WallPost, WallQueueItem } from '@utmmsc/shared';
import { useLocaleStore } from '../../../shared/i18n/locale';
import { useSessionStore } from '../../../shared/session/store';
import { RevealedMember } from './WallSheets';
import { AccessNote, ReportSummaryBlock, WallCommentBlock, WallItemCard, WallPostCard, WallQueueRow } from './wallParts';

/**
 * Anonymity on the moderator's screens: what a row and a card render for anonymous content, checked on the server
 * render. A media token is set, so any avatar drawn from a real member would show up as an image.
 * 管理员界面上的匿名：检查服务端渲染出的行和卡片对匿名内容显示了什么。设置了媒体令牌，因此任何取自真实成员的头像都会显示为图片。
 */

function post(extra: Partial<WallPost> = {}): WallPost {
  return {
    id: 'wp_1',
    category: 'crush',
    kind: 'confess',
    anonymous: true,
    author: null,
    title: null,
    body: '图书馆三楼靠窗的你，今天也很好看',
    to: '图书馆三楼的你',
    details: {},
    media: [],
    theme: 'sage',
    createdAt: '2026-12-01T10:00:00.000Z',
    bumpedAt: null,
    state: 'open',
    resolvedAt: null,
    expiresAt: null,
    pinned: false,
    likeCount: 3,
    likedByMe: false,
    commentCount: 1,
    isMine: false,
    canDelete: false,
    canReport: false,
    canInteract: false,
    canLike: false,
    canModerate: true,
    canResolve: false,
    canBump: false,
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
    holds: [],
    autoHidden: false,
    hiddenReason: null,
    reports: { count: 2, urgent: true, reasons: { privacy: 2 }, notes: ['写了宿舍号'], latestAt: '2026-12-02T10:00:00.000Z' },
    muted: false,
    access: 'all',
    ...extra,
  };
}

const SIGNED: WallPerson = { id: 'mem_signed', displayName: '张三', avatarKey: 'avatars/mem_signed/a.webp', role: 'president', title: '主席' };

function render(element: ReactElement): string {
  return renderToStaticMarkup(createElement(MemoryRouter, null, element));
}

const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

/** A <div> opened inside a <p>, which React warns about (validateDOMNesting) and the browser splits apart. */
/** 在 <p> 里打开的 <div>：React 会警告（validateDOMNesting），浏览器也会把它拆开。 */
const divInParagraph = (html: string) => /<p\b[^>]*>(?:(?!<\/p>)[\s\S])*?<div\b/.test(html);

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
    expect(divInParagraph(card)).toBe(false);
    expect(text(card)).toContain('匿名内容不显示作者');
  });

  it('shows the reports without any reporter', () => {
    const html = text(render(createElement(WallItemCard, { item: item() })));
    expect(html).toContain('2 位同学投诉');
    expect(html).toContain('泄露个人信息、开盒或偷拍');
    expect(html).toContain('写了宿舍号');
    expect(html).toContain('投诉人不会显示');
  });

  it('names the member of a signed comment, who chose to sign it', () => {
    const signed = item({ targetType: 'comment', comment: comment({ voice: { kind: 'signed', person: SIGNED } }), status: 'visible' });
    const html = render(createElement(WallItemCard, { item: signed }));
    expect(divInParagraph(html)).toBe(false);
    expect(html).toContain('href="/directory/mem_signed"');
    expect(text(html)).toContain('张三');
    expect(text(html)).toContain('这是实名评论');
  });

  it('says why a post waits for review, one chip and one sentence per hold, naming the kind of contact found', () => {
    const held = item({
      status: 'pending',
      holds: ['contact', 'link', 'review'],
      reports: null,
      post: post({ to: null, body: '加我 example.com 看看', title: null, details: {}, status: 'pending', holds: ['contact', 'link', 'review'] }),
    });
    // The contact sits in the 致 line, which the note reads too.
    // 联系方式写在「致」一行里，说明同样会读取它。
    held.post = { ...held.post, to: '微信 abc_12345' };
    const card = text(render(createElement(WallItemCard, { item: held })));
    for (const words of ['待审核', '含联系方式', '含链接', '全部审核', '微信号', '链接都要先审核', '发布前审核已开启']) expect(card).toContain(words);
    // The time keeps to the first line beside the chips, however many of them wrap.
    // 不论标签换成几行，时间都留在标签旁边的第一行。
    const rowHtml = render(createElement(WallQueueRow, { item: held, rowId: 'post:wp_1', to: '/admin/wall/post/wp_1', replace: false, selected: false }));
    expect(rowHtml).toMatch(/<time[^>]*class="[^"]*shrink-0[^"]*whitespace-nowrap/);
    const row = text(render(createElement(WallQueueRow, { item: held, rowId: 'post:wp_1', to: '/admin/wall/post/wp_1', replace: false, selected: false })));
    for (const words of ['表白', '待审核', '含联系方式', '含链接', '全部审核']) expect(row).toContain(words);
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
  const REPORTED = { count: 3, urgent: false, reasons: { harassment: 3 }, notes: [], latestAt: '2026-12-02T10:00:00.000Z' };

  it('describes a hide that reports made as automatic, with no officer, no reason and no count', () => {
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
      expect(html).toContain('已因投诉自动隐藏');
      // One urgent report can hide an item too, so the state says reports, not how many.
      // 一条紧急投诉也能隐藏内容，因此状态只说「投诉」，不说人数。
      expect(html).toContain('已隐藏 · 投诉');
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

  it('tells the author of an item that another moderator will handle it, in either language', () => {
    expect(text(render(createElement(AccessNote, { access: 'none' })))).toContain('这是你发的，交给其他管理员处理');
    // A server render reads the store's initial state, so both say English until the end of the test.
    // 服务端渲染读取 store 的初始状态，因此两者在测试结束之前都设为英文。
    useLocaleStore.setState({ locale: 'en' });
    useLocaleStore.getInitialState().locale = 'en';
    try {
      expect(text(render(createElement(AccessNote, { access: 'none' })))).toContain('You wrote this. Another moderator will handle it.');
    } finally {
      useLocaleStore.getInitialState().locale = 'zh';
      useLocaleStore.setState({ locale: 'zh' });
    }
  });

  it('says a signed item by a member not below the viewer can only be let through or put back', () => {
    const note = text(render(createElement(AccessNote, { access: 'clearing' })));
    expect(note).toContain('作者的职位不低于你');
    expect(note).toContain('放行或恢复');
    expect(render(createElement(AccessNote, { access: 'all' }))).toBe('');
  });
});

describe('posts of every category on the moderator screens', () => {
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

  const SELLER: WallPerson = { id: 'mem_seller', displayName: '王五', avatarKey: null, role: 'student', title: null };
  const sale = (extra: Partial<WallPost> = {}) =>
    post({
      category: 'market',
      kind: 'sell',
      anonymous: false,
      author: SELLER,
      title: '宜家书桌',
      body: '九成新，自提',
      to: null,
      details: { price: 40, area: 'erin_mills' },
      theme: 'sand',
      ...extra,
    });
  const KEY = `wall/${'a'.repeat(32)}.jpg`;
  const PREVIEW = `wall/${'b'.repeat(32)}.jpg`;

  it('draws a signed listing with its tag, author, title and facts, and no hearts', () => {
    const html = render(createElement(WallItemCard, { item: item({ reports: null, post: sale() }) }));
    expect(html).toContain('href="/directory/mem_seller"');
    const words = text(html);
    for (const part of ['二手 · 出', '王五', '宜家书桌', '$40 · Erin Mills', '九成新，自提', '实名', '这是实名帖子']) expect(words).toContain(part);
    // Listings have no 心动, so the card shows no heart count.
    // 信息类帖子没有「心动」，因此卡片不显示心动数。
    expect(html).not.toContain('次心动');
    expect(words).not.toContain('匿名内容不显示作者');
  });

  it('keeps the author of an anonymous post out of its card even if one arrived', () => {
    const html = render(createElement(WallItemCard, { item: item({ post: post({ anonymous: true, author: SELLER }) }) }));
    expect(html).not.toContain('/directory/');
    expect(text(html)).not.toContain('王五');
    expect(html).toContain('3 次心动');
  });

  it('stamps a sold listing without its bump time, and shows the bump time of an open one', () => {
    const sold = text(render(createElement(WallItemCard, { item: item({ reports: null, post: sale({ state: 'resolved', resolvedAt: '2026-12-03T00:00:00.000Z', bumpedAt: '2026-12-02T00:00:00.000Z' }) }) })));
    expect(sold).toContain('已出');
    expect(sold).not.toContain('擦亮于');
    const bumped = text(render(createElement(WallItemCard, { item: item({ reports: null, post: sale({ bumpedAt: '2026-12-02T00:00:00.000Z' }) }) })));
    expect(bumped).toContain('擦亮于');
  });

  it('shows image previews through the queue\'s media token, and nothing to load without one', () => {
    const withImages = item({ reports: null, post: sale({ media: [{ key: KEY, previewKey: PREVIEW, width: 800, height: 600 }] }) });
    const html = render(createElement(WallItemCard, { item: withImages, mediaToken: 'qtok' }));
    expect(html).toContain(`/wall/media/${'b'.repeat(32)}.jpg?t=qtok`);
    expect(html).not.toContain(`/wall/media/${'a'.repeat(32)}.jpg`);
    expect(html).toContain('查看第 1 张图片');
    const noToken = render(createElement(WallItemCard, { item: withImages }));
    expect(noToken).not.toContain('/wall/media/');
    const row = text(render(createElement(WallQueueRow, { item: withImages, rowId: 'post:wp_1', to: '/admin/wall/post/wp_1', replace: false, selected: false })));
    expect(row).toContain('1 张图片');
    expect(row).toContain('宜家书桌');
  });

  it('marks urgent reports in red and first, without claiming one of them took the item down', () => {
    const summary = { count: 3, urgent: true, reasons: { spam: 2, about_me: 1 }, notes: [], latestAt: '2026-12-02T10:00:00.000Z' };
    const html = render(createElement(ReportSummaryBlock, { summary }));
    expect(text(html)).toContain('紧急');
    expect(text(html)).toContain('含紧急原因，请优先处理');
    // An urgent report from a member too new to count hides nothing, so the block never says it did.
    // 入会时间太短的成员提交的紧急投诉不会隐藏任何内容，因此这里从不说是它撤下的。
    expect(text(html)).not.toMatch(/撤下|一次投诉/);
    expect(html.indexOf('这是关于我，请删除')).toBeLessThan(html.indexOf('广告或刷屏'));
    expect(html).toMatch(/bg-red-50 text-red-700[^>]*>这是关于我，请删除/);
    const calm = text(render(createElement(ReportSummaryBlock, { summary: { ...summary, urgent: false, reasons: { spam: 3 } } })));
    expect(calm).not.toContain('紧急');
    const hidden = item({ status: 'hidden', autoHidden: true, reports: summary, post: post({ status: 'hidden' }) });
    const card = text(render(createElement(WallItemCard, { item: hidden })));
    // Three spam reports may have hidden it while the urgent one did not, so the note stays neutral.
    // 可能是三条广告投诉隐藏了它，而紧急投诉并没有，因此说明保持中立。
    expect(card).toContain('已因投诉自动隐藏');
    expect(card).not.toContain('紧急投诉后');
    const row = text(render(createElement(WallQueueRow, { item: hidden, rowId: 'post:wp_1', to: '/admin/wall/post/wp_1?tab=reports', replace: false, selected: false })));
    expect(row).toContain('紧急');
  });

  it('tags the signed author of a post as 楼主 in its comments', () => {
    const op = text(render(createElement(WallCommentBlock, { comment: comment({ voice: { kind: 'signed', person: SELLER, op: true }, replyTo: null }) })));
    expect(op).toContain('楼主');
    const other = text(render(createElement(WallCommentBlock, { comment: comment({ voice: { kind: 'signed', person: SELLER }, replyTo: null }) })));
    expect(other).not.toContain('楼主');
  });

  it('draws a signed author row without nesting the avatar in a paragraph', () => {
    const html = render(createElement(WallItemCard, { item: item({ reports: null, post: sale() }) }));
    expect(divInParagraph(html)).toBe(false);
  });

  it('uses an image\'s own token where it has one, and the queue\'s for the rest', () => {
    const OTHER = `wall/${'c'.repeat(32)}.jpg`;
    const media = [
      { key: KEY, previewKey: PREVIEW, width: 800, height: 600, token: 'own' },
      { key: `wall/${'d'.repeat(32)}.jpg`, previewKey: OTHER, width: 800, height: 600 },
    ];
    const html = render(createElement(WallPostCard, { post: sale({ media, status: 'pending' }), mediaToken: 'qtok' }));
    expect(html).toContain(`/wall/media/${'b'.repeat(32)}.jpg?t=own`);
    expect(html).toContain(`/wall/media/${'c'.repeat(32)}.jpg?t=qtok`);
    // With no queue token yet, an image with its own token still shows.
    // 还没有队列令牌时，带自己令牌的图片仍然显示。
    const alone = render(createElement(WallPostCard, { post: sale({ media, status: 'pending' }) }));
    expect(alone).toContain('?t=own');
    expect(alone).not.toContain('?t=qtok');
  });

  it('leaves out how many a full 搭子 post still wants', () => {
    const meal = post({ category: 'buddy', kind: 'meal', anonymous: false, author: SELLER, title: '火锅', details: { date: '2026-12-20', spots: 1 } });
    expect(text(render(createElement(WallPostCard, { post: meal })))).toContain('还差 1 人');
    const full = text(render(createElement(WallPostCard, { post: { ...meal, state: 'resolved', resolvedAt: '2026-12-10T00:00:00.000Z' } })));
    expect(full).toContain('已满员');
    expect(full).not.toContain('还差');
  });
});
