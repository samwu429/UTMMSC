import { describe, expect, it } from 'vitest';
import { WALL_CATEGORIES, WALL_CATEGORY_SPECS, WALL_POST_MAX, type WallViewer } from '@utmmsc/shared';
import { localizedMessage } from '../../../shared/api/errors';
import { useLocaleStore } from '../../../shared/i18n/locale';
import { newWallDraft, type WallDraft, type WallDraftMedia } from '../model';
import { WALL_THEME_COLORS } from '../theme';
import {
  WALL_BODY_PLACEHOLDERS,
  WALL_TITLE_PLACEHOLDERS,
  wallAddDays,
  wallCategoryFields,
  wallComposerHolds,
  wallComposerStart,
  wallComposerText,
  wallDateBounds,
  wallDraftHasContent,
  wallDraftReady,
  wallFieldError,
  wallFieldLabel,
  wallInvalidField,
  wallMissingParts,
  wallNeedLabel,
  wallPickerTheme,
  wallReviewToast,
  wallRingColor,
  wallShowsContactWarning,
  wallSwitchCategory,
  wallSwitchedAnonymous,
  wallUploadCounts,
  wallUploadStatus,
} from './composerModel';

// Noon in Toronto on 18 December 2026.
// 2026 年 12 月 18 日多伦多当地中午。
const NOW = new Date('2026-12-18T17:00:00Z');
const zh = (text: string) => text;
const en = (_zh: string, text: string) => text;

function draft(category: WallDraft['category'], extra: Partial<WallDraft> = {}): WallDraft {
  return { ...newWallDraft('cli_1', category), ...extra };
}

function tile(id: string, status: WallDraftMedia['status'] = 'done'): WallDraftMedia {
  return {
    id,
    localUrl: `blob:${id}`,
    status,
    progress: status === 'done' ? 1 : 0.3,
    media: status === 'done' ? { key: `wall/${id.padStart(32, '0')}.jpg`, previewKey: `wall/${id.padStart(31, '0')}p.jpg`, width: 2048, height: 1536 } : null,
    failure: status === 'failed' ? 'failed' : null,
  };
}

const VIEWER: Pick<WallViewer, 'imagesReviewed' | 'reviewMode' | 'canModerate'> = { imagesReviewed: false, reviewMode: 'off', canModerate: false };

describe('what enables 发布', () => {
  it('needs something written where there is no title', () => {
    expect(wallDraftReady(draft('crush'), NOW)).toBe(false);
    expect(wallDraftReady(draft('crush', { body: '   \n ' }), NOW)).toBe(false);
    expect(wallDraftReady(draft('crush', { body: '图书馆三楼的你' }), NOW)).toBe(true);
  });

  it('needs the title and the required fields where the category has them, the body optional', () => {
    const lamp = draft('market', { title: '台灯' });
    expect(wallDraftReady(lamp, NOW)).toBe(false);
    expect(wallDraftReady({ ...lamp, details: { price: '40' } }, NOW)).toBe(false);
    expect(wallDraftReady({ ...lamp, details: { price: '$40', area: 'utm' } }, NOW)).toBe(true);
    expect(wallDraftReady({ ...lamp, title: '  ', details: { price: '40', area: 'utm' } }, NOW)).toBe(false);
    // 送 takes no price, so an old one does not hold it back.
    // 「送」不接受价格，因此之前填的价格不会妨碍发布。
    expect(wallDraftReady({ ...lamp, kind: 'free', details: { price: 'abc', area: 'utm' } }, NOW)).toBe(true);
  });

  it('refuses a body over the limit, a bad field value and a signed-only category posted anonymously', () => {
    expect(wallDraftReady(draft('vent', { body: '好'.repeat(WALL_POST_MAX + 1) }), NOW)).toBe(false);
    expect(wallDraftReady(draft('ask', { body: '求助', details: { course: 'MATH 1' } }), NOW)).toBe(false);
    expect(wallDraftReady(draft('ask', { body: '求助', details: { course: 'mat135h5' } }), NOW)).toBe(true);
    expect(wallDraftReady(draft('buddy', { body: '约饭', anonymous: true }), NOW)).toBe(false);
    expect(wallDraftReady(draft('buddy', { body: '约饭' }), NOW)).toBe(true);
  });

  it('waits for every photo to be stored, and not for a failed one', () => {
    const lost = draft('lost', { title: '黑色雨伞', details: { place: '图书馆', date: '2026-12-17' } });
    expect(wallDraftReady({ ...lost, media: [tile('1')] }, NOW)).toBe(true);
    expect(wallDraftReady({ ...lost, media: [tile('1'), tile('2', 'uploading')] }, NOW)).toBe(false);
    expect(wallDraftReady({ ...lost, media: [tile('1', 'preparing')] }, NOW)).toBe(false);
    expect(wallDraftReady({ ...lost, media: [tile('1', 'failed')] }, NOW)).toBe(false);
    expect(wallUploadCounts({ ...lost, media: [tile('1'), tile('2', 'uploading'), tile('3', 'preparing'), tile('4', 'failed')] })).toEqual({ busy: 2, failed: 1, retryable: 1 });
  });

  it('counts the failed photos a tap can try again, as the upload queue says', () => {
    const lost = draft('lost', { media: [tile('1', 'failed'), tile('2', 'failed'), tile('3', 'uploading')] });
    expect(wallUploadCounts(lost, (id) => id === '2')).toEqual({ busy: 1, failed: 2, retryable: 1 });
    expect(wallUploadCounts(lost, () => false)).toEqual({ busy: 1, failed: 2, retryable: 0 });
  });

  it('tells a photo to try again only when a tap can, and to remove one that cannot be used', () => {
    expect(wallUploadStatus({ busy: 0, failed: 1, retryable: 1 })?.zh).toBe('有图片没有传上去：轻触图片重试，或者移除它');
    expect(wallUploadStatus({ busy: 0, failed: 2, retryable: 1 })?.en).toBe("A photo didn't upload: tap it to try again, or remove it");
    expect(wallUploadStatus({ busy: 1, failed: 1, retryable: 0 })).toEqual({ zh: '有图片无法使用，移除后才能发布', en: "A photo can't be used. Remove it to post." });
    expect(wallUploadStatus({ busy: 2, failed: 0, retryable: 0 })).toEqual({ zh: '图片传完就可以发布', en: 'You can post once the photos finish uploading' });
    expect(wallUploadStatus({ busy: 0, failed: 0, retryable: 0 })).toBeNull();
  });

  it('checks dates against today in Toronto', () => {
    const meal = draft('buddy', { body: '约饭' });
    expect(wallDraftReady({ ...meal, details: { date: '2026-12-17' } }, NOW)).toBe(true);
    expect(wallDraftReady({ ...meal, details: { date: '2026-12-16' } }, NOW)).toBe(false);
    expect(wallDraftReady({ ...meal, details: { date: '2027-12-19' } }, NOW)).toBe(true);
    expect(wallDraftReady({ ...meal, details: { date: '2027-12-20' } }, NOW)).toBe(false);
  });
});

describe('what is still missing, and what was typed wrong', () => {
  it('lists the empty required parts in form order', () => {
    expect(wallMissingParts(draft('crush'))).toEqual(['body']);
    expect(wallMissingParts(draft('market'))).toEqual(['title', 'price', 'area']);
    expect(wallMissingParts(draft('market', { kind: 'free' }))).toEqual(['title', 'area']);
    expect(wallMissingParts(draft('housing', { title: '主卧', details: { area: 'utm' } }))).toEqual(['rent', 'start', 'end']);
    expect(wallMissingParts(draft('market', { title: '台灯', details: { price: ' ', area: 'utm' } }))).toEqual(['price']);
  });

  it('names the field holding a value the rules refuse, never an empty one', () => {
    expect(wallInvalidField(draft('market'), NOW)).toBeNull();
    expect(wallInvalidField(draft('market', { details: { area: 'utm' } }), NOW)).toBeNull();
    expect(wallInvalidField(draft('ask', { details: { course: 'MATH 1' } }), NOW)).toBe('course');
    // The bad area is found even though the price before it is still empty.
    // 即使前面的价格还空着，也能找出不对的区域。
    expect(wallInvalidField(draft('market', { details: { area: 'mars' as never } }), NOW)).toBe('area');
    expect(wallInvalidField(draft('market', { details: { price: '99999' } }), NOW)).toBe('price');
    expect(wallInvalidField(draft('lost', { details: { date: '2026-12-25' } }), NOW)).toBe('date');
    expect(wallInvalidField(draft('lost', { details: { date: '2026-12-19' } }), NOW)).toBeNull();
  });

  it('blames the end of a lease that ends before it starts, but not before a start is chosen', () => {
    const sublet = draft('housing', { details: { start: '2027-05-01', end: '2027-04-30' } });
    expect(wallInvalidField(sublet, NOW)).toBe('end');
    expect(wallInvalidField({ ...sublet, details: { start: '2027-05-01', end: '2027-08-31' } }, NOW)).toBeNull();
    expect(wallInvalidField({ ...sublet, details: { end: '2026-12-01' } }, NOW)).toBeNull();
  });

  it('words the line under a refused field with that row’s own label', () => {
    expect(wallFieldError('housing', 'seek', 'rent', { rent: '0' }, NOW)).toEqual({ zh: '每月预算填写不正确', en: 'Check the monthly budget.' });
    expect(wallFieldError('market', 'buy', 'price', { price: '0' }, NOW)).toEqual({ zh: '预算填写不正确', en: 'Check the budget.' });
    expect(wallFieldError('lost', 'lost', 'date', { date: '2026-12-25' }, NOW)).toEqual({ zh: '丢失日期填写不正确', en: 'Check the date lost.' });
    expect(wallFieldError('lost', 'found', 'place', { place: '' }, NOW)).toEqual({ zh: '捡到地点填写不正确', en: 'Check where you found it.' });
    expect(wallFieldError('ask', 'question', 'course', { course: 'MATH 1' }, NOW).zh).toBe('课程代码填写不正确');
  });

  it('says a refused field the same way inline as the API does when the send is refused', () => {
    // The line under the field and the message of a refused send are one sentence in both languages.
    // 字段下方的一行与发送被拒绝时的提示，在两种语言中都是同一句话。
    useLocaleStore.setState({ locale: 'en' });
    try {
      for (const [category, kind, field] of [
        ['housing', 'seek', 'rent'],
        ['market', 'sell', 'price'],
        ['buddy', 'ride', 'place'],
      ] as const) {
        const line = wallFieldError(category, kind, field, {}, NOW);
        expect(localizedMessage(line.zh)).toBe(line.en);
      }
      const order = wallFieldError('housing', 'sublet', 'end', { start: '2027-05-01', end: '2027-04-30' }, NOW);
      expect(localizedMessage(order.zh)).toBe(order.en);
    } finally {
      useLocaleStore.setState({ locale: 'zh' });
    }
  });

  it('says the end must come after the move-in date when both days are fine on their own', () => {
    const order = { zh: '结束日期要晚于起租日期', en: 'The end date must be after the move-in date.' };
    expect(wallFieldError('housing', 'sublet', 'end', { start: '2027-05-01', end: '2027-04-30' }, NOW)).toEqual(order);
    expect(wallFieldError('housing', 'sublet', 'end', { start: '2027-05-01', end: '2027-05-01' }, NOW)).toEqual(order);
    // An end outside its own range is just not valid, whatever the start.
    // 超出自身范围的结束日期只是填写不正确，与起租日期无关。
    expect(wallFieldError('housing', 'sublet', 'end', { start: '2027-05-01', end: '2020-01-01' }, NOW).zh).toBe('结束日期填写不正确');
    expect(wallFieldError('housing', 'sublet', 'end', { end: '2020-01-01' }, NOW).zh).toBe('结束日期填写不正确');
    // The line agrees with the field the rules blame.
    // 这一行与规则指出的字段一致。
    const sublet = draft('housing', { details: { start: '2027-05-01', end: '2027-04-30' } });
    expect(wallInvalidField(sublet, NOW)).toBe('end');
  });

  it('names what is missing in the reader’s words', () => {
    expect(wallNeedLabel('market', 'buy', 'price')).toEqual({ zh: '预算', en: 'budget' });
    expect(wallNeedLabel('market', 'sell', 'title')).toEqual({ zh: '标题', en: 'title' });
    expect(wallFieldLabel('lost', 'found', 'place')).toEqual({ zh: '捡到地点', en: 'Where found' });
    expect(wallFieldLabel('buddy', 'ride', 'place')).toEqual({ zh: '路线', en: 'Route' });
  });
});

describe('switching category', () => {
  it('keeps the body and drops what the new category does not take', () => {
    const lost = draft('lost', { title: '黑色雨伞', body: '在图书馆捡到', details: { place: '图书馆', date: '2026-12-17', handedTo: 'Campus Police' } });
    const plan = wallSwitchCategory(lost, 'vent', NOW);
    expect(plan.patch).toEqual({ category: 'vent', anonymous: true, title: '', to: '', details: {} });
    expect(plan.patch.body).toBeUndefined();
    // No kind, so the store gives the new category's first.
    // 不带小类，store 因此使用新分类的第一个小类。
    expect('kind' in plan.patch).toBe(false);
  });

  it('keeps the title and the fields both categories take', () => {
    const lamp = draft('market', { title: '台灯', details: { price: '40', area: 'erin_mills' } });
    expect(wallSwitchCategory(lamp, 'housing', NOW).patch).toEqual({ category: 'housing', anonymous: false, title: '台灯', to: '', details: { area: 'erin_mills' } });
    const meetup = draft('buddy', { details: { date: '2026-12-20', time: '晚上 7 点', place: '学生中心', spots: 2 } });
    expect(wallSwitchCategory(meetup, 'events', NOW).patch.details).toEqual({ date: '2026-12-20', time: '晚上 7 点', place: '学生中心' });
  });

  it('drops a date the new category would refuse', () => {
    const lost = draft('lost', { details: { place: '图书馆', date: '2026-12-10' } });
    expect(wallSwitchCategory(lost, 'buddy', NOW).patch.details).toEqual({ place: '图书馆' });
    const recent = draft('lost', { details: { date: '2026-12-17' } });
    expect(wallSwitchCategory(recent, 'buddy', NOW).patch.details).toEqual({ date: '2026-12-17' });
  });

  it('keeps the 致 line only in 表白', () => {
    const note = draft('crush', { to: '图书馆的你', body: '谢谢你' });
    expect(wallSwitchCategory(note, 'vent', NOW).patch.to).toBe('');
    expect(wallSwitchCategory(draft('vent', { body: '累' }), 'crush', NOW).patch.to).toBe('');
  });

  it('keeps photos up to the new cap and names the rest, last ones first', () => {
    const items = draft('market', { media: ['1', '2', '3', '4', '5', '6'].map((id) => tile(id)) });
    expect(wallSwitchCategory(items, 'lost', NOW)).toMatchObject({ keep: 4, drop: ['5', '6'] });
    expect(wallSwitchCategory(items, 'housing', NOW)).toMatchObject({ keep: 6, drop: [] });
    expect(wallSwitchCategory(items, 'crush', NOW)).toMatchObject({ keep: 0, drop: ['1', '2', '3', '4', '5', '6'] });
  });

  it('keeps 匿名 wherever the new category allows it, so a switch never signs a post by itself', () => {
    const card = draft('ask', { body: '学生卡丢了' });
    expect(card.anonymous).toBe(true);
    // 失物 is signed by default, but an anonymous draft moved there stays anonymous.
    // 失物默认实名，但移过去的匿名草稿仍然匿名。
    expect(wallSwitchCategory(card, 'lost', NOW)).toMatchObject({ patch: { anonymous: true }, signs: false });
    expect(wallSwitchCategory(card, 'vent', NOW)).toMatchObject({ patch: { anonymous: true }, signs: false });
    // Only a signed-only category signs it, and says so for the composer to ask.
    // 只有只能实名的分类会让它变成实名，并告诉发帖页先询问。
    expect(wallSwitchCategory(card, 'market', NOW)).toMatchObject({ patch: { anonymous: false }, signs: true });
  });

  it('keeps 实名 where it needs no confirm or was confirmed, else goes back to 匿名', () => {
    const found = draft('lost', { title: '伞' });
    expect(found.anonymous).toBe(false);
    expect(wallSwitchCategory(found, 'crush', NOW)).toMatchObject({ patch: { anonymous: true }, signs: false });
    expect(wallSwitchCategory(found, 'market', NOW)).toMatchObject({ patch: { anonymous: false }, signs: false });
    const signed = draft('crush', { body: '谢谢', anonymous: false });
    expect(wallSwitchCategory(signed, 'vent', NOW).patch.anonymous).toBe(true);
    expect(wallSwitchCategory(signed, 'vent', NOW, { signedConfirmed: true }).patch.anonymous).toBe(false);
    expect(wallSwitchCategory(signed, 'lost', NOW).patch.anonymous).toBe(false);
  });

  it('reads the identity rule of every category', () => {
    for (const category of WALL_CATEGORIES) {
      const identity = WALL_CATEGORY_SPECS[category].identity;
      expect(wallSwitchedAnonymous(true, category, false)).toBe(identity !== 'signed_only');
      expect(wallSwitchedAnonymous(false, category, true)).toBe(false);
      expect(wallSwitchedAnonymous(false, category, false)).toBe(identity === 'anonymous_default');
    }
  });

  it('knows every field a category takes across its kinds', () => {
    expect(wallCategoryFields('market')).toEqual(['price', 'area']);
    expect(wallCategoryFields('lost')).toEqual(['date', 'place', 'handedTo']);
    expect(wallCategoryFields('crush')).toEqual([]);
  });
});

describe('the review preview and the contact warning', () => {
  it('reads the text the post will show', () => {
    const lost = draft('lost', { kind: 'lost', title: '雨伞', to: '忽略', body: '黑色', details: { place: '图书馆', handedTo: '不收', time: '早上' } });
    expect(wallComposerText(lost)).toBe('雨伞\n黑色\n图书馆');
  });

  it('gives the same holds the API will', () => {
    expect(wallComposerHolds(draft('crush', { body: '你好' }), VIEWER)).toEqual([]);
    expect(wallComposerHolds(draft('crush', { kind: 'seek', body: '找人' }), VIEWER)).toEqual(['category']);
    expect(wallComposerHolds(draft('crush', { body: '加我微信 abc12345' }), VIEWER)).toEqual(['contact']);
    expect(wallComposerHolds(draft('vent', { body: '累', media: [tile('1')] }), VIEWER)).toEqual(['image']);
    expect(wallComposerHolds(draft('ask', { body: '求推荐', media: [tile('1')] }), { ...VIEWER, imagesReviewed: true })).toEqual(['image']);
    expect(wallComposerHolds(draft('ask', { body: 'see www.example.com' }), { ...VIEWER, reviewMode: 'all' })).toEqual(['link', 'review']);
    expect(wallComposerHolds(draft('events', { title: '聚餐' }), { ...VIEWER, canModerate: true })).toEqual([]);
    expect(wallComposerHolds(draft('events', { title: '聚餐' }), null)).toEqual(['category']);
  });

  it('warns a signed listing that shows the poster’s own contact, and nobody else', () => {
    const lamp = draft('market', { title: '台灯', body: '微信 abc12345' });
    expect(wallShowsContactWarning(lamp)).toBe(true);
    expect(wallComposerHolds(lamp, VIEWER)).toEqual([]);
    expect(wallShowsContactWarning({ ...lamp, body: 'www.example.com' })).toBe(false);
    expect(wallShowsContactWarning(draft('lost', { title: '伞', body: '电话 416 555 0199', anonymous: true }))).toBe(false);
    expect(wallShowsContactWarning(draft('crush', { body: '微信 abc12345', anonymous: false }))).toBe(false);
  });

  it('names every reason in the toast after a held post', () => {
    expect(wallReviewToast(['contact', 'image'], zh)).toBe('已提交审核（含联系方式、图片待审核），通过后就会上墙');
    expect(wallReviewToast(['category'], en)).toBe("Sent for review (Reviewed category). It goes up once it's approved.");
    expect(wallReviewToast(undefined, zh)).toBe('已提交审核，通过后就会上墙');
  });
});

describe('opening the composer', () => {
  it('starts in the category asked for, or with the picker', () => {
    expect(wallComposerStart(null, 'market')).toEqual({ pick: false, fresh: 'market' });
    expect(wallComposerStart(null, null)).toEqual({ pick: true, fresh: null });
    expect(wallComposerStart(draft('crush'), null)).toEqual({ pick: true, fresh: null });
    expect(wallComposerStart(draft('crush'), 'crush')).toEqual({ pick: false, fresh: 'crush' });
  });

  it('goes back to a draft that has something in it, whatever was asked', () => {
    expect(wallComposerStart(draft('market', { title: '台灯' }), 'crush')).toEqual({ pick: false, fresh: null });
    expect(wallComposerStart(draft('vent', { media: [tile('1')] }), null)).toEqual({ pick: false, fresh: null });
    expect(wallComposerStart(draft('lost', { details: { place: '图书馆' } }), null)).toEqual({ pick: false, fresh: null });
    expect(wallDraftHasContent(draft('lost', { details: { place: '  ' } }))).toBe(false);
    expect(wallDraftHasContent(null)).toBe(false);
  });
});

describe('placeholders and colours', () => {
  it('keeps each body placeholder, with （选填） where the body is optional, within one line of a 375px phone', () => {
    // The textarea is 303px wide there: 18 Chinese characters at 16.5px, or about 37 English ones.
    // 那里的输入框宽 303px：16.5px 的中文放得下 18 个，英文大约 37 个。
    for (const category of WALL_CATEGORIES) {
      const optional = !!WALL_CATEGORY_SPECS[category].title;
      const zh = `${WALL_BODY_PLACEHOLDERS[category].zh}${optional ? '（选填）' : ''}`;
      const en = `${WALL_BODY_PLACEHOLDERS[category].en}${optional ? ' (optional)' : ''}`;
      expect([...zh].length, zh).toBeLessThanOrEqual(18);
      expect(en.length, en).toBeLessThanOrEqual(37);
    }
  });

  it('keeps each title placeholder within the one-line title box of a 375px phone', () => {
    // 17 Chinese characters at 17px, or about 34 English ones.
    // 17px 的中文 17 个，英文大约 34 个。
    for (const label of Object.values(WALL_TITLE_PLACEHOLDERS)) {
      expect([...label.zh].length, label.zh).toBeLessThanOrEqual(17);
      expect(label.en.length, label.en).toBeLessThanOrEqual(34);
    }
  });

  it('gives no two neighbouring picker tiles the same paper', () => {
    // Two columns, in chip order.
    // 两列，按标签顺序。
    const themes = WALL_CATEGORIES.map(wallPickerTheme);
    themes.forEach((theme, index) => {
      if (index % 2 === 0 && index + 1 < themes.length) expect(themes[index + 1], WALL_CATEGORIES[index]).not.toBe(theme);
      if (index + 2 < themes.length) expect(themes[index + 2], WALL_CATEGORIES[index]).not.toBe(theme);
    });
    expect(wallPickerTheme('housing')).toBe(WALL_CATEGORY_SPECS.housing.theme);
    expect(new Set([wallPickerTheme('crush'), wallPickerTheme('vent'), wallPickerTheme('housing')]).size).toBe(3);
  });

  it('rings a chosen swatch in its accent, and 墨色 in its own dark paper', () => {
    expect(wallRingColor('plum')).toBe(WALL_THEME_COLORS.plum.accent);
    expect(wallRingColor('ink')).toBe(WALL_THEME_COLORS.ink.bg);
  });
});

describe('date bounds', () => {
  it('moves calendar days across months and years', () => {
    expect(wallAddDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(wallAddDays('2027-03-01', -1)).toBe('2027-02-28');
  });

  it('bounds each date input by the shared range around today', () => {
    expect(wallDateBounds('lost', 'date', NOW)).toEqual({ min: '2025-12-17', max: '2026-12-19' });
    expect(wallDateBounds('buddy', 'date', NOW)).toEqual({ min: '2026-12-17', max: '2027-12-19' });
    expect(wallDateBounds('housing', 'start', NOW)).toEqual({ min: '2026-11-17', max: '2028-01-22' });
  });
});
