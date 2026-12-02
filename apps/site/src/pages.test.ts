import { describe, expect, it } from 'vitest';
import { ANDROID_MISSING, HOME } from './pages';

// The site workspace has no Node types, so fs is loaded by name; the tests themselves run in Node.
// 网站工作区没有 Node 类型，所以按名称加载 fs；测试本身在 Node 中运行。
const FS = 'node:fs';
const { readFileSync } = (await import(/* @vite-ignore */ FS)) as { readFileSync: (path: URL) => Uint8Array };

async function shortHash(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(bytes)));
  return Array.from(digest.slice(0, 4), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

describe('holding pages', () => {
  it('link the tab icon and the logo with a hash of each file, so a new logo replaces one a browser has cached', async () => {
    for (const html of [HOME, ANDROID_MISSING]) {
      const links = [...html.matchAll(/"\/UTMMSC\/(brand\/[^"?]+)(?:\?v=([0-9a-f]+))?"/g)];
      expect(links.map(([, path]) => path).sort()).toEqual(['brand/icon.svg', 'brand/logo-horizontal.svg']);
      for (const [, path, version] of links) {
        const file = readFileSync(new URL(`../../web/public/${path}`, import.meta.url));
        expect(version, path).toBe(await shortHash(file));
      }
    }
  });
});
