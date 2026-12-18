import { describe, expect, it } from 'vitest';
import { ROLES, adminSectionsFor, canUseAdminSection, type Role } from '@utmmsc/shared';
import { adminLanding, sectionBackTarget } from '../sections';
import { readWallTab, wallAbilities, wallLogReaders, wallManagers, wallRevealers, wallTabsFor, type WallTab } from './wallAccess';

const QUEUE_AND_MORE: WallTab[] = ['pending', 'reports', 'hidden', 'mutes', 'log', 'settings'];

/** What each role sees of 表白墙, by the viewed role. Every role not listed sees nothing. */
/** 每种身份能看到的表白墙内容，按当前视角的身份。未列出的身份什么都看不到。 */
const EXPECTED: Partial<Record<Role, { tabs: WallTab[]; reveal: boolean; manage: boolean }>> = {
  head_publicity: { tabs: QUEUE_AND_MORE, reveal: false, manage: false },
  secretary_general: { tabs: QUEUE_AND_MORE, reveal: false, manage: false },
  vp_audit: { tabs: ['log'], reveal: false, manage: false },
  president: { tabs: QUEUE_AND_MORE, reveal: true, manage: true },
  superadmin: { tabs: QUEUE_AND_MORE, reveal: true, manage: true },
};

describe('who sees what of 表白墙', () => {
  it('gives each role its tabs, 查看作者 and the 设置 switch, and nothing to anyone else', () => {
    for (const role of ROLES) {
      const expected = EXPECTED[role] ?? { tabs: [], reveal: false, manage: false };
      expect({ role, tabs: wallTabsFor(role) }).toEqual({ role, tabs: expected.tabs });
      const can = wallAbilities(role);
      expect({ role, reveal: can.reveal, manage: can.manage }).toEqual({ role, reveal: expected.reveal, manage: expected.manage });
      // The section shows exactly when there is a tab to show.
      // 只有存在可显示的标签时才显示这个板块。
      expect({ role, section: canUseAdminSection(role, 'wall') }).toEqual({ role, section: expected.tabs.length > 0 });
    }
  });

  it('lets moderators read 设置 without switching it, and the audit vice president read the log only', () => {
    expect(wallAbilities('head_publicity')).toEqual({ moderate: true, reveal: false, readLog: true, manage: false });
    expect(wallAbilities('vp_audit')).toEqual({ moderate: false, reveal: false, readLog: true, manage: false });
    expect(wallAbilities('student')).toEqual({ moderate: false, reveal: false, readLog: false, manage: false });
  });

  it('lands the audit vice president straight in the log, and moderators in 待审核', () => {
    expect(readWallTab(null, wallTabsFor('vp_audit'))).toBe('log');
    expect(readWallTab('pending', wallTabsFor('vp_audit'))).toBe('log');
    expect(readWallTab('settings', wallTabsFor('vp_audit'))).toBe('log');
    expect(readWallTab(null, wallTabsFor('secretary_general'))).toBe('pending');
    expect(readWallTab('mutes', wallTabsFor('head_publicity'))).toBe('mutes');
    expect(readWallTab('nope', wallTabsFor('president'))).toBe('pending');
    expect(readWallTab('log', wallTabsFor('student'))).toBeNull();
  });

  it('sends the roles whose only section is 表白墙 straight into it, with 发现 as the way back', () => {
    for (const role of ['head_publicity', 'vp_audit'] as const) {
      expect(adminSectionsFor(role)).toEqual(['wall']);
      expect(adminLanding(role)).toBe('/admin/wall');
      expect(sectionBackTarget(role).to).toBe('/discover');
    }
    expect(adminSectionsFor('secretary_general')).toContain('wall');
    expect(adminLanding('secretary_general')).toBeNull();
  });

  it('names exactly the roles that read the log, switch the setting and reveal authors', () => {
    expect(wallLogReaders()).toEqual(['head_publicity', 'secretary_general', 'vp_audit', 'president', 'superadmin']);
    expect(wallManagers()).toEqual(['president', 'superadmin']);
    expect(wallRevealers()).toEqual(['president', 'superadmin']);
  });
});
