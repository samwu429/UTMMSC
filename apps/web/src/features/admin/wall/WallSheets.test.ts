import { afterEach, describe, expect, it } from 'vitest';
import { ApiClientError } from '../../../shared/api/errors';
import { WALL_ERROR_TEXT } from '../../../shared/api/errors/wall';
import { useLocaleStore } from '../../../shared/i18n/locale';
import { quickReasons, revealErrorText } from './WallSheets';

/**
 * What the 查看作者 sheet shows when the server refuses: errorMessage() in the viewer's language, the English taken
 * from shared/api/errors/wall.ts.
 * 「查看作者」弹出层在服务器拒绝时显示的文字：按查看者的语言经由 errorMessage() 显示，英文取自 shared/api/errors/wall.ts。
 */

afterEach(() => {
  useLocaleStore.setState({ locale: 'zh' });
});

describe('the reveal sheet when the server refuses', () => {
  const signed = WALL_ERROR_TEXT.wall_reveal_signed;

  it('shows wall_reveal_signed in the server\'s words, and in English from the wall error table', () => {
    const refusal = new ApiClientError(400, 'wall_reveal_signed', signed.zh);
    expect(revealErrorText(refusal)).toBe(signed.zh);
    useLocaleStore.setState({ locale: 'en' });
    expect(revealErrorText(refusal)).toBe(signed.en);
    expect(revealErrorText(refusal)).not.toMatch(/[\u3400-\u9fff]/);
  });

  it('falls back to the English of the code when the server words wall_reveal_signed another way', () => {
    useLocaleStore.setState({ locale: 'en' });
    expect(revealErrorText(new ApiClientError(400, 'wall_reveal_signed', '这条评论是实名的'))).toBe(signed.en);
  });

  it('keeps the other reveal refusals and a lost connection readable', () => {
    useLocaleStore.setState({ locale: 'en' });
    expect(revealErrorText(new ApiClientError(429, 'wall_reveal_limit', WALL_ERROR_TEXT.wall_reveal_limit.zh))).toBe(WALL_ERROR_TEXT.wall_reveal_limit.en);
    expect(revealErrorText(new ApiClientError(400, 'wall_reveal_reason', WALL_ERROR_TEXT.wall_reveal_reason.zh))).toBe(WALL_ERROR_TEXT.wall_reveal_reason.en);
    expect(revealErrorText(new TypeError('Failed to fetch'))).toBe('The network request failed. Check your connection and try again.');
  });
});

describe('quick reasons for a hide or a reject', () => {
  const summary = (reasons: Record<string, number>) => ({ count: 1, urgent: false, reasons, notes: [], latestAt: '2026-12-02T10:00:00.000Z' });

  it('puts the item\'s own report reasons first, then a few common ones', () => {
    expect(quickReasons({ reports: summary({ scam: 2, rumour: 1 }) })).toEqual(['scam', 'rumour', 'harassment', 'privacy', 'spam']);
    expect(quickReasons({ reports: null })).toEqual(['harassment', 'privacy', 'scam', 'spam']);
  });

  it('never offers 这是关于我, which would tell the author who complained, or the empty 其他', () => {
    const reasons = quickReasons({ reports: summary({ about_me: 3, other: 2, threat: 1 }) });
    expect(reasons).not.toContain('about_me');
    expect(reasons).not.toContain('other');
    expect(reasons[0]).toBe('threat');
  });
});
