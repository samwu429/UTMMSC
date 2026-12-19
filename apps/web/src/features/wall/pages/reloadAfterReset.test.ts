import { describe, expect, it } from 'vitest';
import composer from './WallComposerPage.tsx?raw';
import detail from './WallDetailPage.tsx?raw';
import mine from './WallMinePage.tsx?raw';
import notices from './WallNoticesPage.tsx?raw';
import search from './WallSearchPage.tsx?raw';
import wall from './WallPage.tsx?raw';

/**
 * The dependency lists of the effects in a page's source that load from the wall store.
 * 页面源码中从表白墙 store 加载数据的 effect 的依赖列表。
 */
function loadEffectDeps(source: string): string[][] {
  const deps: string[][] = [];
  for (const match of source.matchAll(/useEffect\(\(\) => \{([\s\S]*?)\n {2}\}, \[([^\]]*)\]\);/g)) {
    if (/\.(?:load(?:List|Detail|Notices)|search)\(/.test(match[1] ?? '')) deps.push((match[2] ?? '').split(',').map((dep) => dep.trim()).filter(Boolean));
  }
  return deps;
}

/**
 * A role change empties the lists, the details and the viewer while a page is open. Each wall page keys its load
 * on the store's reset counter, so it asks again at once instead of showing a skeleton or a spinner for good.
 * 身份改变会在页面打开时清空列表、详情和查看者。每个表白墙页面都以 store 的重置计数作为加载的依据，因此会立即重新请求，
 * 而不是一直显示骨架屏或转圈。
 */
describe('wall pages after a store reset', () => {
  const pages = { wall, mine, detail, notices, composer, search };

  for (const [name, source] of Object.entries(pages)) {
    it(`${name} loads again when the store resets`, () => {
      expect(source).toContain('useWallStore((s) => s.resets)');
      expect(loadEffectDeps(source).some((deps) => deps.includes('resets'))).toBe(true);
    });
  }

  it('reads the effects it checks, so a reworded page cannot pass by having none', () => {
    expect(loadEffectDeps(wall)).toContainEqual(['feedKey', 'resets']);
    expect(loadEffectDeps(detail)).toContainEqual(['postId', 'resets']);
    expect(loadEffectDeps(mine)).toContainEqual(['resets']);
    expect(loadEffectDeps(search)).toContainEqual(['text', 'category', 'resets']);
  });

  it('lets 我的帖子 bring its own media token, without loading the wall’s first page for one', () => {
    // 我的帖子's answer carries the token now, so the old load of 最新 is gone; the renewal keeps it fresh.
    // 「我的帖子」的回复现在自带令牌，因此不再为它加载「最新」；令牌由更新机制保持有效。
    expect(mine).not.toMatch(/loadList\('latest'\)/);
    expect(loadEffectDeps(mine).filter((deps) => deps.includes('resets'))).toHaveLength(1);
    expect(mine).toContain('useWallMediaRenewal();');
  });

  it('keeps the image links fresh on every wall page that shows photos', () => {
    for (const source of [wall, mine, detail, search]) expect(source).toContain('useWallMediaRenewal();');
  });
});
