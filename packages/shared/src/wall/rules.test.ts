import { describe, expect, it } from 'vitest';
import { ROLES, type Role } from '../identity/roles';
import {
  canManageWall,
  canModerateWall,
  canReadWallLog,
  canRevealWall,
  decideWallModeration,
  findWallContacts,
  normalizeWallText,
  WALL_ALIAS_NAMES,
  wallAliasName,
  wallExcerpt,
  wallMuteUntil,
  wallTextLength,
} from './rules';

describe('wall permissions', () => {
  it('gives moderation to the publicity head, the secretary general and the president', () => {
    const moderators = ROLES.filter((role) => canModerateWall(role));
    expect(moderators).toEqual(['head_publicity', 'secretary_general', 'president', 'superadmin']);
  });

  it('keeps reveal and settings with the president and the system admin', () => {
    expect(ROLES.filter((role) => canRevealWall(role))).toEqual(['president', 'superadmin']);
    expect(ROLES.filter((role) => canManageWall(role))).toEqual(['president', 'superadmin']);
  });

  it('lets the audit vice president read the log without moderating', () => {
    expect(canReadWallLog('vp_audit')).toBe(true);
    expect(canModerateWall('vp_audit')).toBe(false);
    expect(canRevealWall('vp_audit')).toBe(false);
    for (const role of ROLES) if (canModerateWall(role)) expect(canReadWallLog(role)).toBe(true);
  });

  it('gives ordinary members nothing', () => {
    for (const role of ['student', 'alumni', 'honorary_alumni', 'honorary_external', 'head_technology', 'vp_finance'] as Role[]) {
      expect([canModerateWall(role), canRevealWall(role), canReadWallLog(role), canManageWall(role)]).toEqual([false, false, false, false]);
    }
  });
});

describe('decideWallModeration', () => {
  it('lets any moderator act on anonymous content, whoever wrote it', () => {
    expect(decideWallModeration({ actorRole: 'head_publicity', own: false })).toBe('ok');
    expect(decideWallModeration({ actorRole: 'secretary_general', own: false, signedAuthorRole: undefined })).toBe('ok');
  });

  it('refuses a moderator their own content without hinting at rank', () => {
    expect(decideWallModeration({ actorRole: 'president', own: true })).toBe('own');
    expect(decideWallModeration({ actorRole: 'superadmin', own: true, signedAuthorRole: 'superadmin' })).toBe('own');
  });

  it('follows the tier rule for signed comments', () => {
    expect(decideWallModeration({ actorRole: 'head_publicity', own: false, signedAuthorRole: 'student' })).toBe('ok');
    expect(decideWallModeration({ actorRole: 'head_publicity', own: false, signedAuthorRole: 'head_events' })).toBe('outranked');
    expect(decideWallModeration({ actorRole: 'head_publicity', own: false, signedAuthorRole: 'president' })).toBe('outranked');
    expect(decideWallModeration({ actorRole: 'president', own: false, signedAuthorRole: 'head_events' })).toBe('ok');
    expect(decideWallModeration({ actorRole: 'president', own: false, signedAuthorRole: 'secretary_general' })).toBe('outranked');
    expect(decideWallModeration({ actorRole: 'superadmin', own: false, signedAuthorRole: 'president' })).toBe('ok');
    expect(decideWallModeration({ actorRole: 'president', own: false, signedAuthorRole: null })).toBe('ok');
  });

  it('refuses members without the permission', () => {
    expect(decideWallModeration({ actorRole: 'vp_audit', own: false })).toBe('no_permission');
    expect(decideWallModeration({ actorRole: 'student', own: false })).toBe('no_permission');
  });
});

describe('wallAliasName', () => {
  it('names the author 楼主 and numbers the rest per post', () => {
    expect(wallAliasName(0)).toEqual({ zh: '楼主', en: 'OP' });
    expect(wallAliasName(1)).toEqual({ zh: '橘子', en: 'Tangerine' });
    expect(wallAliasName(2)).toEqual({ zh: '青柠', en: 'Lime' });
  });

  it('repeats the names with a number once the list runs out', () => {
    const n = WALL_ALIAS_NAMES.length;
    expect(wallAliasName(n)).toEqual(WALL_ALIAS_NAMES[n - 1]);
    expect(wallAliasName(n + 1)).toEqual({ zh: '橘子 2', en: 'Tangerine 2' });
    expect(wallAliasName(2 * n + 2)).toEqual({ zh: '青柠 3', en: 'Lime 3' });
  });

  it('never repeats a name inside the list', () => {
    expect(new Set(WALL_ALIAS_NAMES.map((name) => name.zh)).size).toBe(WALL_ALIAS_NAMES.length);
    expect(new Set(WALL_ALIAS_NAMES.map((name) => name.en)).size).toBe(WALL_ALIAS_NAMES.length);
    expect(WALL_ALIAS_NAMES.some((name) => name.zh === '楼主')).toBe(false);
  });
});

describe('text', () => {
  it('counts code points', () => {
    expect(wallTextLength('你好')).toBe(2);
    // An astral character (U+1F600) is one code point but two UTF-16 units.
    // 码点范围外的字符（U+1F600）只算一个码点，但占两个 UTF-16 单元。
    expect(wallTextLength('a\u{1F600}')).toBe(2);
  });

  it('drops control and zero-width characters and folds blank lines', () => {
    expect(normalizeWallText('  hi\u200b\u0007 \r\n\r\n\r\n\r\nthere  ')).toBe('hi\n\nthere');
    expect(normalizeWallText('\n\n  \n')).toBe('');
  });

  it('excerpts the first non-empty line', () => {
    expect(wallExcerpt('\n\n致你\n第二行')).toBe('致你');
    expect(wallExcerpt('一二三四五六', 4)).toBe('一二三四…');
  });
});

describe('findWallContacts', () => {
  it('finds phone and ID numbers with separators', () => {
    expect(findWallContacts('call 416-555-0199')).toEqual(['phone']);
    expect(findWallContacts('(905) 828 5214 找我')).toEqual(['phone']);
    expect(findWallContacts('13800138000')).toEqual(['phone']);
    expect(findWallContacts('学号 1009876543')).toEqual(['phone']);
    expect(findWallContacts('全角 １３８００１３８０００')).toEqual(['phone']);
  });

  it('leaves years, dates, times and short numbers alone', () => {
    expect(findWallContacts('2024-2025 学年 12.18 下午 3:30 在 DV2074')).toEqual([]);
    expect(findWallContacts('周三 10:30-12:00 CCT 1080 门口')).toEqual([]);
  });

  it('finds email, links, WeChat, QQ and social handles', () => {
    expect(findWallContacts('mail me a.b@mail.utoronto.ca')).toContain('email');
    expect(findWallContacts('看 https://x.example/abc')).toEqual(['link']);
    expect(findWallContacts('微信 samwu_1234')).toEqual(['wechat']);
    expect(findWallContacts('vx：abcdef12')).toEqual(['wechat']);
    expect(findWallContacts('wechat id: abcdefg')).toEqual(['wechat']);
    expect(findWallContacts('加v abc12345')).toEqual(['wechat']);
    expect(findWallContacts('QQ号：12345678')).toEqual(['qq']);
    expect(findWallContacts('ins: cutie.pie')).toEqual(['social']);
    expect(findWallContacts('小红书 abc_123')).toEqual(['social']);
    expect(findWallContacts('find me @someone_here')).toEqual(['social']);
  });

  it('finds WeChat IDs written the everyday ways', () => {
    expect(findWallContacts('我的微信是 lin_zx2026')).toEqual(['wechat']);
    expect(findWallContacts('微信号是lin_zx2026')).toEqual(['wechat']);
    expect(findWallContacts('微信号为 lin_zx2026')).toEqual(['wechat']);
    expect(findWallContacts('vx lin_zx2026')).toEqual(['wechat']);
    expect(findWallContacts('加我wx lin_zx2026')).toEqual(['wechat']);
    expect(findWallContacts('wechat is lin_zx2026')).toEqual(['wechat']);
    expect(findWallContacts('wechat id is lin_zx2026')).toEqual(['wechat']);
  });

  it('does not flag everyday words that look like keywords', () => {
    expect(findWallContacts('the deadline tomorrow, inside the line up, snap decision')).toEqual([]);
    expect(findWallContacts('wechat groups are noisy')).toEqual([]);
    expect(findWallContacts('devxample tools and awx mentions')).toEqual([]);
    expect(findWallContacts('一起去 @图书馆 吧')).toEqual([]);
  });
});

describe('wallMuteUntil', () => {
  it('adds whole days, or never ends', () => {
    const now = new Date('2026-12-18T00:00:00.000Z');
    expect(wallMuteUntil(1, now)).toBe('2026-12-19T00:00:00.000Z');
    expect(wallMuteUntil(30, now)).toBe('2027-01-17T00:00:00.000Z');
    expect(wallMuteUntil(null, now)).toBe('forever');
  });
});
