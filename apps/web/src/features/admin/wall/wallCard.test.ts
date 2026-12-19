import { describe, expect, it } from 'vitest';
import {
  WALL_CATEGORIES,
  WALL_CATEGORY_LABELS,
  WALL_CATEGORY_SPECS,
  WALL_KINDS,
  WALL_HOLD_REASONS,
  wallKindLabel,
  wallTagLabel,
  type WallAction,
  type WallPost,
} from '@utmmsc/shared';
import {
  WALL_CATEGORY_HOLD_NOTE,
  formatWallDay,
  formatWallDetailPart,
  wallCardCategory,
  wallCardTime,
  wallCategoryTag,
  wallDetailLine,
  wallHoldNotes,
  wallMoveLine,
  wallPostExcerpt,
  wallStateStamp,
} from './wallCard';

/**
 * How a post reads on the moderator's card: the category tag, the facts line with dates in either language, the
 * stamp of a post that is no longer current, its time, and the sentence for every reason it waits.
 * 帖子在管理员卡片上的文字：分类标记、日期按任一语言书写的信息行、不再进行中的帖子的印章、时间，以及每个等待原因的说明。
 */

const TODAY = '2026-12-18';
const cjk = /[\u4e00-\u9fff]/;

describe('the category tag', () => {
  it('joins the chip and the kind, and shows the chip alone where the kind says the same', () => {
    expect(wallCategoryTag('market', 'sell')).toEqual(['二手 · 出', 'Market · Selling']);
    expect(wallCategoryTag('vent', 'vent')).toEqual(['树洞', 'Vent']);
    expect(wallCategoryTag('crush', 'confess')).toEqual(['表白', 'Crush · Confession']);
    expect(wallCategoryTag('lost', 'lost')).toEqual(['失物 · 丢失', 'Lost']);
    expect(wallCategoryTag('events', 'event')).toEqual(['活动', 'Events · Event']);
  });

  it('has a tag in both languages for every kind of every category, the same one members see', () => {
    for (const category of WALL_CATEGORIES) {
      for (const kind of WALL_KINDS[category]) {
        const [zh, en] = wallCategoryTag(category, kind);
        expect(cjk.test(zh)).toBe(true);
        expect(cjk.test(en)).toBe(false);
        expect({ zh, en }).toEqual(wallTagLabel(category, kind));
        // A word never repeats itself in a tag, in either language.
        // 标记中的词在两种语言中都不会重复。
        expect(en).not.toMatch(/^(.+) · \1$/i);
        expect(zh).not.toMatch(/^(.+) · \1$/);
      }
    }
  });

  it('draws a post from a server that names no category as a confession', () => {
    expect(wallCardCategory('market')).toBe('market');
    expect(wallCardCategory(undefined)).toBe('crush');
    expect(wallCardCategory('garden')).toBe('crush');
  });
});

describe('dates', () => {
  it('writes a day as 12月21日 / Dec 21, with the year only outside the current one', () => {
    expect(formatWallDay('2026-12-21', 'zh', TODAY)).toBe('12月21日');
    expect(formatWallDay('2026-12-21', 'en', TODAY)).toBe('Dec 21');
    expect(formatWallDay('2027-01-05', 'zh', TODAY)).toBe('2027年1月5日');
    expect(formatWallDay('2027-01-05', 'en', TODAY)).toBe('Jan 5, 2027');
    expect(formatWallDay('soon', 'en', TODAY)).toBe('soon');
    expect(formatWallDay('2026-13-01', 'zh', TODAY)).toBe('2026-13-01');
  });

  it('writes a range with an en dash and a lone start with its prefix', () => {
    expect(formatWallDetailPart({ type: 'date', from: '2026-05-01', to: '2026-08-31' }, 'zh', TODAY)).toBe('5月1日–8月31日');
    expect(formatWallDetailPart({ type: 'date', from: '2026-05-01', to: '2026-08-31' }, 'en', TODAY)).toBe('May 1–Aug 31');
    expect(formatWallDetailPart({ type: 'date', from: '2027-01-01', prefix: { zh: '起租', en: 'From' } }, 'zh', TODAY)).toBe('起租 2027年1月1日');
    expect(formatWallDetailPart({ type: 'date', from: '2027-01-01', prefix: { zh: '起租', en: 'From' } }, 'en', TODAY)).toBe('From Jan 1, 2027');
    expect(formatWallDetailPart({ type: 'text', zh: '免费', en: 'Free' }, 'en', TODAY)).toBe('Free');
  });
});

describe('the facts line', () => {
  it('joins the parts with a middle dot, in the reader\'s language', () => {
    const sale = { category: 'market', kind: 'sell', details: { price: 40, area: 'erin_mills' }, state: 'open' } as const;
    expect(wallDetailLine(sale, 'zh', TODAY)).toBe('$40 · Erin Mills');
    expect(wallDetailLine({ category: 'market', kind: 'buy', details: { price: 100, area: 'utm' }, state: 'open' }, 'zh', TODAY)).toBe('预算 $100 · 校内');
    expect(wallDetailLine({ category: 'market', kind: 'buy', details: { price: 100, area: 'utm' }, state: 'open' }, 'en', TODAY)).toBe('Budget $100 · On campus');
    const sublet = { category: 'housing', kind: 'sublet', details: { start: '2027-05-01', end: '2027-08-31', rent: 850, room: 'master', area: 'square_one' }, state: 'open' } as const;
    // A range within one year names the year once, as the member card does.
    // 同一年内的日期范围只写一次年份，与成员卡片相同。
    expect(wallDetailLine(sublet, 'zh', TODAY)).toBe('2027年5月1日–8月31日 · $850/月 · 主卧 · Square One');
    expect(wallDetailLine(sublet, 'en', TODAY)).toBe('May 1–Aug 31, 2027 · $850/mo · Master bedroom · Square One');
    const found = { category: 'lost', kind: 'found', details: { date: '2026-12-17', place: 'Library 3F', handedTo: 'Campus Police' }, state: 'open' } as const;
    expect(wallDetailLine(found, 'zh', TODAY)).toBe('12月17日 · Library 3F · 已交 Campus Police');
    expect(wallDetailLine(found, 'en', TODAY)).toBe('Dec 17 · Library 3F · Handed to Campus Police');
    expect(wallDetailLine({ category: 'buddy', kind: 'meal', details: { date: '2026-12-20', time: '晚上 7 点', spots: 2 }, state: 'open' }, 'en', TODAY)).toBe('Dec 20 · 晚上 7 点 · 2 more wanted');
  });

  it('leaves out how many a 搭子 post still wants once it is full or past', () => {
    const meal = { category: 'buddy', kind: 'meal', details: { date: '2026-12-20', time: '晚上 7 点', spots: 2 } } as const;
    expect(wallDetailLine({ ...meal, state: 'open' }, 'zh', TODAY)).toBe('12月20日 · 晚上 7 点 · 还差 2 人');
    expect(wallDetailLine({ ...meal, state: 'resolved' }, 'zh', TODAY)).toBe('12月20日 · 晚上 7 点');
    expect(wallDetailLine({ ...meal, state: 'expired' }, 'en', TODAY)).toBe('Dec 20 · 晚上 7 点');
  });

  it('is empty where a category shows no facts', () => {
    expect(wallDetailLine({ category: 'crush', kind: 'confess', details: {}, state: 'open' }, 'zh', TODAY)).toBe('');
    expect(wallDetailLine({ category: 'ask', kind: 'question', details: {}, state: 'open' }, 'en', TODAY)).toBe('');
  });
});

describe('state and time', () => {
  it('stamps a resolved post with its kind\'s wording and an expired one as expired or ended', () => {
    expect(wallStateStamp({ category: 'market', kind: 'sell', state: 'resolved' })).toEqual(['已出', 'Sold']);
    expect(wallStateStamp({ category: 'lost', kind: 'lost', state: 'resolved' })).toEqual(['已找到', 'Found']);
    expect(wallStateStamp({ category: 'vent', kind: 'vent', state: 'resolved' })).toEqual(['已解决', 'Resolved']);
    expect(wallStateStamp({ category: 'market', kind: 'sell', state: 'expired' })).toEqual(['已过期', 'Expired']);
    expect(wallStateStamp({ category: 'events', kind: 'event', state: 'expired' })).toEqual(['已结束', 'Ended']);
    expect(wallStateStamp({ category: 'market', kind: 'sell', state: 'open' })).toBeNull();
  });

  it('shows the latest 擦亮 when there is one, else when the post reached the wall', () => {
    expect(wallCardTime({ createdAt: '2026-12-01T00:00:00.000Z', bumpedAt: null })).toEqual({ at: '2026-12-01T00:00:00.000Z', bumped: false });
    expect(wallCardTime({ createdAt: '2026-12-01T00:00:00.000Z', bumpedAt: '2026-12-09T00:00:00.000Z' })).toEqual({ at: '2026-12-09T00:00:00.000Z', bumped: true });
  });

  it('names a post by its title, else by its text', () => {
    expect(wallPostExcerpt({ title: '宜家书桌', body: '九成新，自提' })).toBe('宜家书桌');
    expect(wallPostExcerpt({ title: null, body: '第一行\n第二行' })).toBe('第一行');
    expect(wallPostExcerpt({ title: '', body: '一二三四五六七八九十', }, 4)).toBe('一二三四…');
  });
});

describe('why a post waits', () => {
  const held = (extra: Partial<WallPost> = {}) => ({
    category: 'ask' as const,
    kind: 'question' as const,
    to: null,
    title: null,
    body: '有问题可以加我微信 abc_12345 或看 example.com',
    details: {},
    ...extra,
  });

  it('says one sentence per hold, in the holds\' order', () => {
    const notes = wallHoldNotes(held(), ['contact', 'link', 'review']);
    expect(notes).toHaveLength(3);
    expect(notes[0]).toEqual(['含有联系方式（微信号），需要审核后才能上墙。', 'It contains contact details (a WeChat ID), so it waits for review.']);
    expect(notes[1]![0]).toContain('链接');
    expect(notes[2]![0]).toContain('发布前审核已开启');
  });

  it('finds contact details in the title, the 致 line and the fields as well as the text', () => {
    const inTitle = wallHoldNotes(held({ body: '求带', title: '电话 416-555-0199' }), ['contact']);
    expect(inTitle[0]![0]).toContain('电话或证件号码');
    const inPlace = wallHoldNotes(held({ body: '求带', details: { place: 'wechat: abcdef_123' } }), ['contact']);
    expect(inPlace[0]![1]).toContain('a WeChat ID');
  });

  it('names the flagged words', () => {
    expect(wallHoldNotes(held({ body: '代写论文，保分' }), ['keyword'])[0]).toEqual(['含有需要留意的词（代写、保分），需要审核。', 'It contains flagged words (代写, 保分), so it waits for review.']);
  });

  it('states the category rule without naming the post\'s category, which a move may have changed since', () => {
    // Held as 租房 · 转租, then moved to 二手 · 出: the note must not claim 二手 posts are reviewed.
    // 作为「租房 · 转租」被扣下，之后被移到「二手 · 出」：说明不能声称二手帖要审核。
    const moved = wallHoldNotes(held({ category: 'market', kind: 'sell' }), ['category'])[0]!;
    expect(moved).toEqual(WALL_CATEGORY_HOLD_NOTE);
    expect(moved[0]).not.toContain('二手');
    expect(moved[1]).not.toMatch(/market|selling/i);
    expect(wallHoldNotes(held({ category: 'housing', kind: 'sublet' }), ['category'])[0]).toEqual(WALL_CATEGORY_HOLD_NOTE);
  });

  it('names every kind that is always reviewed in the category rule, and no other', () => {
    const [zh] = WALL_CATEGORY_HOLD_NOTE;
    for (const category of WALL_CATEGORIES) {
      const reviewed = WALL_CATEGORY_SPECS[category].reviewedKinds;
      if (reviewed === 'all') expect(zh).toContain(WALL_CATEGORY_LABELS[category].chip.zh);
      else for (const kind of reviewed) expect(zh).toContain(wallKindLabel(category, kind).zh);
    }
    for (const unreviewed of ['二手', '失物', '搭子', '求助', '树洞', '表白']) expect(zh).not.toContain(unreviewed);
  });

  it('still says something when the text no longer shows what held it', () => {
    expect(wallHoldNotes(held({ body: '没有联系方式' }), ['contact'])[0]![0]).toBe('含有联系方式，需要审核后才能上墙。');
    expect(wallHoldNotes(held({ body: '普通' }), ['keyword'])[0]![0]).toBe('含有需要留意的词，需要审核。');
  });

  it('has a sentence in both languages for every hold', () => {
    for (const [zh, en] of wallHoldNotes(held(), WALL_HOLD_REASONS)) {
      expect(cjk.test(zh)).toBe(true);
      expect(en.length).toBeGreaterThan(0);
    }
  });
});

describe('a move in 操作记录', () => {
  const line = (extra: Partial<WallAction>): WallAction => ({
    id: 'wa_1',
    action: 'move_post',
    actor: null,
    targetType: 'post',
    targetId: 'wp_1',
    postId: 'wp_1',
    excerpt: '宜家书桌',
    reason: null,
    move: { from: { category: 'market', kind: 'sell' }, to: { category: 'lost', kind: 'found' } },
    createdAt: '2026-12-01T00:00:00.000Z',
    ...extra,
  });

  it('says where the post came from and went, in both languages', () => {
    expect(wallMoveLine(line({}))).toEqual(['二手 · 出 → 失物 · 捡到', 'Market · Selling → Lost · Found']);
    expect(wallMoveLine(line({ move: { from: { category: 'crush', kind: 'confess' }, to: { category: 'vent', kind: 'vent' } } }))).toEqual(['表白 → 树洞', 'Crush · Confession → Vent']);
  });

  it('says nothing for other lines or a move that came without its places', () => {
    expect(wallMoveLine(line({ action: 'hide_post', move: null }))).toBeNull();
    expect(wallMoveLine(line({ move: null }))).toBeNull();
  });

  it('shows a category this screen does not know as it came, instead of breaking', () => {
    const unknown = line({ move: { from: { category: 'garden' as never, kind: 'rose' as never }, to: { category: 'ask', kind: 'question' } } });
    expect(wallMoveLine(unknown)).toEqual(['garden → 求助 · 求问', 'garden → Ask · Question']);
  });
});
