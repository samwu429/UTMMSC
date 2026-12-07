import { describe, expect, it } from 'vitest';

// The web workspace has no Node types, so fs is loaded by name; the tests themselves run in Node.
// Web 工作区没有 Node 类型，所以按名称加载 fs；测试本身在 Node 中运行。
const FS = 'node:fs';
const { readFileSync, existsSync } = (await import(/* @vite-ignore */ FS)) as {
  readFileSync: (path: URL) => Uint8Array;
  existsSync: (path: URL) => boolean;
};

/**
 * The mark of the new logo artwork (utlogo.ai), moved so its corner is at 0,0: the same outline the public site and
 * its backend draw (MSC-WEB packages/content/src/brand/mark.ts).
 * 新标志原图稿（utlogo.ai）中的图形，平移到以 0,0 为左上角：与公开网站及其后台所画的轮廓相同
 * （MSC-WEB packages/content/src/brand/mark.ts）。
 */
const MARK =
  'M0 33.84L0 108.67C0 108.67 19.65 96.18 54.59 93.81C73.16 92.55 92.21 96.61 108.74 105.28C116.98 109.61 125.5 115.43 131.98 122.18C147.64 138.51 155 156.67 155 156.67C155 156.67 151.64 109.09 124.65 78.84C105.31 57.18 75.3 40.83 42.98 35.51C16.65 31.18 0 33.84 0 33.84Z' +
  'M28 0L28 20.67C28 20.67 67.81 22.01 99.81 42.01C139.81 67.01 147.67 98 147.67 98C147.67 98 143.52 61.67 111.98 31.84C78.31 0.01 28 0 28 0Z';
/** The start of the old open book's first page, which no logo may draw any more. */
/** 旧的翻开书本标志第一页的开头，任何标志都不应再画出它。 */
const OLD_BOOK = /M ?0[ ,]132 L ?0[ ,]6/;

const WEB = new URL('../../', import.meta.url);
const ANDROID = new URL('../../../android/', import.meta.url);

function text(url: URL): string {
  return new TextDecoder().decode(readFileSync(url));
}

async function shortHash(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(bytes)));
  return Array.from(digest.slice(0, 4), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

describe('brand assets', () => {
  it('links every icon in index.html with a hash of its file, so a new logo replaces one a browser has cached', async () => {
    const html = text(new URL('index.html', WEB));
    const links = [...html.matchAll(/<link rel="(?:icon|apple-touch-icon)"[^>]*href="\/UTMMSC\/([^"?]+)(?:\?v=([0-9a-f]+))?"/g)];
    expect(links).toHaveLength(3);
    for (const [, path, version] of links) {
      expect(version, path).toBe(await shortHash(readFileSync(new URL(`public/${path}`, WEB))));
    }
  });

  it("draws the artwork's mark in every logo file of the app and the Android app, and nowhere the old book", () => {
    const files = [
      new URL('public/brand/icon.svg', WEB),
      new URL('public/brand/logo.svg', WEB),
      new URL('public/brand/logo-horizontal.svg', WEB),
      new URL('public/brand/avatar.svg', WEB),
      new URL('android/app/src/main/res/drawable/splash_icon.xml', ANDROID),
      new URL('www/index.html', ANDROID),
    ];
    for (const file of files) {
      const content = text(file).replace(/\s+/g, ' ');
      expect(content.includes(MARK), file.pathname).toBe(true);
      expect(OLD_BOOK.test(content), file.pathname).toBe(false);
    }
  });

  it('draws the same two curves in the opening animation', () => {
    const splash = text(new URL('src/app/SplashScreen.tsx', WEB));
    const [lower, upper] = MARK.split('ZM').map((part, index) => (index === 0 ? `${part}Z` : `M${part}`));
    expect(splash).toContain(lower);
    expect(splash).toContain(upper);
    expect(existsSync(new URL('public/splash/open.mp4', WEB))).toBe(false);
  });

  it("cuts the opening animation's name from the official lockup without changing a curve, and preloads it", () => {
    const logo = text(new URL('public/brand/logo.svg', WEB));
    const splash = text(new URL('src/app/SplashScreen.tsx', WEB));
    for (const file of ['wordmark.svg', 'wordmark-subtitle.svg']) {
      const path = text(new URL(`public/brand/${file}`, WEB)).match(/ d="([^"]+)"/)?.[1] ?? '';
      expect(path.length, file).toBeGreaterThan(1000);
      expect(logo.includes(` d="${path}"`), file).toBe(true);
      expect(splash).toContain(`brand/${file}`);
      expect(text(new URL('index.html', WEB))).toContain(`<link rel="preload" as="image" href="/UTMMSC/brand/${file}" />`);
    }
  });

  it('gives launchers a maskable icon of its own, with the mark small enough for a circular crop', () => {
    const config = text(new URL('vite.config.ts', WEB));
    expect(config).toMatch(/src: 'icons\/icon-maskable-512\.png', sizes: '512x512', type: 'image\/png', purpose: 'maskable'/);
    expect(existsSync(new URL('public/icons/icon-maskable-512.png', WEB))).toBe(true);
  });
});
