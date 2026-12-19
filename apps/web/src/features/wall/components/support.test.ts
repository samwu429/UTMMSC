import { describe, expect, it } from 'vitest';
import { WALL_SUPPORT_LINES, hasWallCrisisWords, wallNeedsSupport, wallTelHref } from './support';

describe('crisis words', () => {
  it('finds the Chinese words, spaced out or in full-width forms', () => {
    expect(hasWallCrisisWords('最近真的不想活了')).toBe(true);
    expect(hasWallCrisisWords('有时候会想 死')).toBe(true);
    expect(hasWallCrisisWords('自\u200b杀')).toBe(true);
    expect(hasWallCrisisWords('想到轻生这个词')).toBe(true);
  });

  it('finds the English words in any case and spacing', () => {
    expect(hasWallCrisisWords('I have been feeling SUICIDAL lately')).toBe(true);
    expect(hasWallCrisisWords('i want to kill   myself')).toBe(true);
    expect(hasWallCrisisWords('I want to end\nmy life')).toBe(true);
    expect(hasWallCrisisWords('ｓｕｉｃｉｄｅ')).toBe(true);
  });

  it('leaves ordinary words alone', () => {
    expect(hasWallCrisisWords('期末周累死了，想回家')).toBe(false);
    expect(hasWallCrisisWords('My friend saved my life today')).toBe(false);
    expect(hasWallCrisisWords('weekend my life is good')).toBe(false);
    expect(hasWallCrisisWords('')).toBe(false);
  });

  it('asks for the support sheet only in 树洞', () => {
    expect(wallNeedsSupport('vent', '不想活了')).toBe(true);
    expect(wallNeedsSupport('ask', '不想活了')).toBe(false);
    expect(wallNeedsSupport('vent', '今天很累')).toBe(false);
  });
});

describe('support lines', () => {
  it('dials the numbers with the country code', () => {
    expect(wallTelHref('911')).toBe('tel:911');
    expect(wallTelHref('988')).toBe('tel:988');
    expect(wallTelHref('1-866-925-5454')).toBe('tel:+18669255454');
    expect(wallTelHref('905-828-5255')).toBe('tel:+19058285255');
  });

  it('lists the checked lines, each named in both languages', () => {
    expect(WALL_SUPPORT_LINES.map((line) => line.tel)).toEqual(['911', '988', '1-866-925-5454', '1-844-451-9700', '905-828-5255']);
    for (const line of WALL_SUPPORT_LINES) {
      expect(line.label.zh).not.toBe('');
      expect(line.label.en).not.toBe('');
      if (line.tel.length > 3) expect(line.label.en).toContain(line.tel);
    }
  });
});
