import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PRESET_AVATARS, presetAvatarKey, type WallComment, type WallNotice, type WallPerson, type WallPost, type WallPostResponse, type WallViewer } from '@utmmsc/shared';
import { createUpdateHolds } from '../../../app/pwa';
import { useLocaleStore } from '../../../shared/i18n/locale';
import type { LocalWallComment, WallCommentView } from '../model';
import { commentViews, localVoiceFor } from '../state/wallModel';
import { createWallStore, type WallStoreApi, type WallStoreDeps } from '../state/wallStore';
import { WallCard } from './WallCard';
import { WallCommentRow } from './WallCommentRow';
import { WallNoticeRow } from './WallNoticeRow';
import { WALL_RULES, WALL_RULES_INTRO } from './WallSheets';

/**
 * Invariants 9 and 10 of the wall, checked on the markup itself: an anonymous comment, the viewer's own pending
 * anonymous comment, a card and a notice never draw an avatar image, never link to /directory/, and never print
 * the viewer's name. A signed comment is the control that does both.
 * 表白墙第 9、10 条不变式，直接在渲染结果上检查：匿名评论、查看者自己尚未完成的匿名评论、卡片和消息从不绘制头像图片，从不链接到
 * /directory/，也从不显示查看者的名字。实名评论作为对照，两者都会出现。
 */

// Preset avatars draw without a media token, so any avatar that reached the markup would show as an <img>.
// 预设头像不需要媒体令牌就能绘制，因此任何进入渲染结果的头像都会显示为 <img>。
const ME: WallPerson = { id: 'mem_viewer', displayName: '林真名', avatarKey: presetAvatarKey(PRESET_AVATARS[1]!.id), role: 'president', title: '主席' };
const OTHER: WallPerson = { id: 'mem_other', displayName: '王实名', avatarKey: presetAvatarKey(PRESET_AVATARS[0]!.id), role: 'student', title: null };

const VIEWER: WallViewer = { mutedUntil: null, muteReason: null, canModerate: false, canReveal: false, canAudit: false, canManage: false, reviewMode: 'off', postsLeft: 5 };

function post(extra: Partial<WallPost> = {}): WallPost {
  return {
    id: 'wp_1',
    body: '图书馆三楼靠窗的你，每天都在看同一本书。',
    to: '图书馆三楼的你',
    theme: 'sage',
    createdAt: '2026-12-01T10:00:00.000Z',
    pinned: false,
    likeCount: 3,
    likedByMe: false,
    commentCount: 2,
    isMine: false,
    canDelete: false,
    canReport: true,
    canInteract: true,
    canModerate: false,
    ...extra,
  };
}

function comment(extra: Partial<WallComment> = {}): WallComment {
  return {
    id: 'wc_1',
    postId: 'wp_1',
    voice: { kind: 'anonymous', alias: 3 },
    replyTo: null,
    replyToCommentId: null,
    body: '加油',
    createdAt: '2026-12-01T11:00:00.000Z',
    isMine: false,
    canDelete: false,
    canReport: true,
    canModerate: false,
    ...extra,
  };
}

function local(extra: Partial<LocalWallComment> = {}): LocalWallComment {
  return {
    clientId: 'cli_1',
    postId: 'wp_1',
    body: '我也看到了',
    anonymous: true,
    voice: { kind: 'anonymous', alias: null },
    replyTo: null,
    createdAt: '2026-12-01T12:00:00.000Z',
    status: 'sending',
    failure: null,
    retryable: true,
    autoRetried: false,
    ...extra,
  };
}

/**
 * English for the rest of a test. A server render reads a store's initial state, so that object says English too
 * until afterEach puts Chinese back.
 * 本测试余下部分使用英文。服务端渲染读取 store 的初始状态，所以这个对象也改为英文，直到 afterEach 恢复中文。
 */
function inEnglish() {
  useLocaleStore.setState({ locale: 'en' });
  useLocaleStore.getInitialState().locale = 'en';
}

function render(element: ReactElement): string {
  return renderToStaticMarkup(createElement(MemoryRouter, null, element));
}

function row(view: WallCommentView, canInteract = true, menu = true): string {
  return render(createElement(WallCommentRow, { view, post: { id: 'wp_1', canInteract }, flash: false, onReply: () => undefined, onMenu: menu ? () => undefined : undefined }));
}

const server = (value: WallComment): WallCommentView => ({ type: 'server', key: value.id, comment: value });
const pending = (value: LocalWallComment): WallCommentView => ({ type: 'local', key: `local:${value.clientId}`, local: value });

/** Nothing in the markup can tell who the viewer is, or lead to anyone. */
/** 渲染结果中没有任何内容能看出查看者是谁，也不能通向任何人。 */
function expectAnonymous(html: string) {
  expect(html).not.toContain('<img');
  expect(html).not.toContain('/directory/');
  expect(html).not.toContain(ME.displayName);
  expect(html).not.toContain(ME.id);
  expect(html).not.toContain(OTHER.displayName);
}

describe('wall voices on screen', () => {
  // The router's layout effects warn on every server render; the markup itself is what is checked.
  // 路由的 layout effect 在每次服务端渲染时都会警告；这里检查的是渲染结果本身。
  beforeEach(() => {
    const error = console.error;
    vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      if (String(args[0]).includes('useLayoutEffect does nothing on the server')) return;
      error(...args);
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    useLocaleStore.getInitialState().locale = 'zh';
    useLocaleStore.setState({ locale: 'zh' });
  });

  it('draws a signed comment with its avatar and profile link, as the control', () => {
    const html = row(server(comment({ voice: { kind: 'signed', person: OTHER } })));
    expect(html).toContain('<img');
    expect(html).toContain(`/directory/${OTHER.id}`);
    expect(html).toContain(OTHER.displayName);
  });

  it('shows a signed commenter’s title from their role, in the reader’s language', () => {
    // The server's title is Chinese only; this one differs from the role's label, so the render shows which it used.
    // 服务器给出的头衔只有中文；这里故意与身份名称不同，渲染结果因此能看出用的是哪一个。
    const officer: WallPerson = { ...OTHER, role: 'head_publicity', title: '旧头衔' };
    const chinese = row(server(comment({ voice: { kind: 'signed', person: officer } })));
    expect(chinese).toContain('宣传部部长');
    expect(chinese).not.toContain('旧头衔');
    inEnglish();
    const english = row(server(comment({ voice: { kind: 'signed', person: officer } })));
    expect(english).toContain('Head of Publicity');
    expect(english).not.toContain('宣传部部长');
    expect(english).not.toContain('旧头衔');
    // An ordinary member has no title chip at all.
    // 普通成员没有头衔标签。
    expect(row(server(comment({ voice: { kind: 'signed', person: OTHER } })))).not.toContain('Student');
  });

  it('marks a hidden comment for its author, without a reply control', () => {
    const html = row(server(comment({ isMine: true, canDelete: true, canReport: false, hidden: { at: '2026-12-01T13:00:00.000Z', reason: '有点冒犯' } })));
    expectAnonymous(html);
    expect(html).toContain('已隐藏');
    // Moderators keep seeing a hidden comment, so its author is never told only they can.
    // 管理员仍能看到被隐藏的评论，所以绝不告诉作者「只有你能看到」。
    expect(html).toContain('其他成员看不到这条评论，表白墙管理员仍可看到');
    expect(html).not.toContain('只有你能看到');
    expect(html).toContain('理由：有点冒犯');
    expect(html).not.toContain('轻触回复');
    // The control: the same comment, not hidden, can be tapped to reply.
    // 对照：同一条评论未被隐藏时可以轻触回复。
    expect(row(server(comment({ isMine: true })))).toContain('轻触回复');
  });

  it('tells the author of a hidden comment in English that moderators still see it', () => {
    inEnglish();
    const html = row(server(comment({ isMine: true, canDelete: true, canReport: false, hidden: { at: '2026-12-01T13:00:00.000Z', reason: null } })));
    expect(html).toContain('Other members can&#x27;t see this comment; wall moderators still can');
    expect(html).not.toContain('Only you can see it');
  });

  it('draws ··· only on a comment whose menu has something in it', () => {
    const label = '的评论，更多操作';
    expect(row(server(comment()))).toContain(label);
    const bare = row(server(comment({ canReport: false })), false, false);
    expect(bare).not.toContain(label);
    expect(bare).not.toContain('aria-haspopup');
    // The comment itself still shows.
    // 评论本身仍然显示。
    expect(bare).toContain('加油');
  });

  it('marks a hidden comment for a moderator as one other members cannot see', () => {
    const html = row(server(comment({ canModerate: true, hidden: { at: '2026-12-01T13:00:00.000Z', reason: null } })));
    expectAnonymous(html);
    expect(html).toContain('已隐藏');
    expect(html).toContain('其他成员看不到');
    expect(html).not.toContain('表白墙管理员仍可看到');
    expect(html).not.toContain('理由');
    expect(html).not.toContain('轻触回复');
  });

  it('says a hide that reports did by themselves was automatic, never a moderator’s, in both languages', () => {
    const hidden = { at: '2026-12-01T13:00:00.000Z', reason: null, auto: true };
    const html = row(server(comment({ isMine: true, hidden })));
    expect(html).toContain('因多人投诉已自动隐藏，等待管理员处理');
    expect(html).not.toContain('被管理员隐藏');
    inEnglish();
    const english = row(server(comment({ isMine: true, hidden })));
    expect(english).toContain('Hidden automatically after several reports, waiting for a moderator');
    expect(english).not.toContain('A moderator hid');
  });

  it('draws an anonymous comment as its alias only, with no avatar image and no link', () => {
    const html = row(server(comment({ voice: { kind: 'anonymous', alias: 3 } })));
    expectAnonymous(html);
    expect(html).toContain('海盐');
  });

  it('draws the viewer’s own anonymous comment with the 我 marker and still no name', () => {
    const html = row(server(comment({ voice: { kind: 'anonymous', alias: 5 }, isMine: true, canDelete: true })));
    expectAnonymous(html);
    expect(html).toContain('我');
  });

  it('draws the author as 楼主 with no avatar image and no link', () => {
    const html = row(server(comment({ voice: { kind: 'anonymous', alias: 0 }, isMine: true })));
    expectAnonymous(html);
    expect(html).toContain('楼主');
  });

  it('keeps an anonymous reply-to name plain', () => {
    const html = row(server(comment({ replyTo: { kind: 'anonymous', alias: 2 }, replyToCommentId: 'wc_0' })));
    expectAnonymous(html);
    expect(html).toContain('回复 ');
  });

  it('draws a pending anonymous comment whose alias is not known yet as 匿名', () => {
    for (const status of ['sending', 'waiting', 'failed'] as const) {
      const html = row(pending(local({ status, failure: status === 'failed' ? '网络错误' : null })));
      expectAnonymous(html);
      expect(html).toContain('匿名');
    }
  });

  it('offers 重新发送 and 删除 on a comment waiting for the network, so it is never stuck', () => {
    const html = row(pending(local({ status: 'waiting', autoRetried: true })));
    expect(html).toContain('等待网络');
    expect(html).toContain('重新发送');
    expect(html).toContain('删除');
    const sending = row(pending(local({ status: 'sending' })));
    expect(sending).not.toContain('重新发送');
    expect(sending).not.toContain('删除');
  });

  it('draws a pending comment on the viewer’s own post as 楼主', () => {
    const voice = localVoiceFor(post({ isMine: true }), [], true, ME);
    const html = row(pending(local({ voice })));
    expectAnonymous(html);
    expect(html).toContain('楼主');
  });

  it('draws a pending anonymous comment with the alias the viewer already has on the post', () => {
    const earlier = comment({ id: 'wc_mine', voice: { kind: 'anonymous', alias: 7 }, isMine: true });
    const voice = localVoiceFor(post(), [earlier], true, ME);
    const html = row(pending(local({ voice })));
    expectAnonymous(html);
  });

  it('draws the comment a real send puts on screen anonymously, end to end through the store', async () => {
    const comments: WallComment[] = [comment()];
    const response: WallPostResponse = { post: post(), comments, viewer: VIEWER };
    const api = {
      post: () => Promise.resolve(response),
      comment: () => new Promise(() => undefined),
    } as unknown as WallStoreApi;
    const holds = createUpdateHolds();
    const deps: WallStoreDeps = {
      api,
      me: () => ME,
      badge: { refresh: () => Promise.resolve(), setUnread: () => undefined },
      isOnline: () => true,
      makeClientId: () => 'cli_send',
      now: () => Date.now(),
      holdUpdate: () => holds.take(),
      toast: () => undefined,
      announce: () => undefined,
    };
    const store = createWallStore(deps);
    await store.getState().loadDetail('wp_1');
    store.getState().sendComment({ postId: 'wp_1', text: '同感', replyToCommentId: 'wc_1' });
    const state = store.getState();
    const views = commentViews(state.details.wp_1?.comments ?? [], state.pendingComments.wp_1);
    const mine = views.find((view) => view.type === 'local');
    expect(mine).toBeDefined();
    const html = row(mine as WallCommentView);
    expectAnonymous(html);
    expect(html).toContain('同感');
  });

  it('draws a card with no avatar image, no profile link and no author', () => {
    for (const variant of ['feed', 'mine', 'detail'] as const) {
      const html = render(createElement(WallCard, { post: post({ isMine: variant === 'mine', status: variant === 'mine' ? 'published' : undefined }), variant }));
      expectAnonymous(html);
      expect(html).toContain('图书馆三楼的你');
    }
  });

  it('draws notices with no avatar image for anonymous actors and no actor for 心动', () => {
    const base: WallNotice = {
      id: 'wn_1',
      kind: 'comment',
      createdAt: '2026-12-01T12:00:00.000Z',
      read: false,
      postId: 'wp_1',
      commentId: 'wc_1',
      actor: { kind: 'anonymous', alias: 3 },
      text: '加油',
      postExcerpt: '图书馆三楼靠窗的你',
    };
    const anonymous = render(createElement(WallNoticeRow, { notice: base }));
    expectAnonymous(anonymous);
    expect(anonymous).toContain('海盐');
    expect(anonymous).toContain('/discover/wall/wp_1?comment=wc_1');

    const liked = render(createElement(WallNoticeRow, { notice: { ...base, id: 'wn_2', kind: 'like', commentId: null, actor: null, text: null } }));
    expectAnonymous(liked);
    expect(liked).toContain('有人为你的表白心动了');

    const moderated = render(createElement(WallNoticeRow, { notice: { ...base, id: 'wn_3', kind: 'hidden', commentId: null, actor: null, text: '多人投诉' } }));
    expectAnonymous(moderated);
    expect(moderated).toContain('你的表白被管理员隐藏了');
    expect(moderated).toContain('理由：多人投诉');
  });

  it('says an automatic hide happened after reports, never that a moderator did it', () => {
    const notice: WallNotice = {
      id: 'wn_4',
      kind: 'hidden',
      createdAt: '2026-12-01T12:00:00.000Z',
      read: false,
      postId: 'wp_1',
      commentId: null,
      actor: null,
      text: null,
      postExcerpt: '图书馆三楼靠窗的你',
      auto: true,
    };
    const html = render(createElement(WallNoticeRow, { notice }));
    expect(html).toContain('你的表白因多人投诉已自动隐藏，等待管理员处理');
    expect(html).not.toContain('被管理员隐藏');
    expect(html).not.toContain('理由');
    expect(render(createElement(WallNoticeRow, { notice: { ...notice, commentId: 'wc_1' } }))).toContain('你的评论因多人投诉已自动隐藏，等待管理员处理');
    inEnglish();
    const english = render(createElement(WallNoticeRow, { notice }));
    expect(english).toContain('Your confession was hidden automatically after several reports, waiting for a moderator');
    expect(english).not.toContain('A moderator hid');
  });

  it('shows an automatically hidden post in 我的表白 as such, and a moderator’s reason otherwise', () => {
    const auto = render(createElement(WallCard, { post: post({ isMine: true, status: 'hidden', moderation: { at: '2026-12-01T13:00:00.000Z', reason: null, auto: true } }), variant: 'mine' }));
    expect(auto).toContain('已隐藏');
    expect(auto).toContain('因多人投诉已自动隐藏，等待管理员处理');
    const byHand = render(createElement(WallCard, { post: post({ isMine: true, status: 'hidden', moderation: { at: '2026-12-01T13:00:00.000Z', reason: '涉及他人隐私' } }), variant: 'mine' }));
    expect(byHand).toContain('涉及他人隐私');
    expect(byHand).not.toContain('自动隐藏');
  });

  it('opens the rules without claiming every word here is anonymous', () => {
    expect(WALL_RULES_INTRO.zh).not.toContain('每一句话都是匿名');
    expect(WALL_RULES_INTRO.zh).toContain('实名');
    expect(WALL_RULES_INTRO.en).not.toMatch(/everything here is anonymous/i);
    expect(WALL_RULES_INTRO.en).toMatch(/show your name/);
    // Rule 5 still says who may see an author.
    // 第 5 条仍说明谁可以查看作者。
    expect(WALL_RULES[4]?.zh).toContain('查看作者');
  });
});
