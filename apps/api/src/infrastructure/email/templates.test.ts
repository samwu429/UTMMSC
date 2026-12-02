import { describe, expect, it } from 'vitest';
import { advisorInviteMail, announcementMail, verificationCodeMail } from './templates';

// The API workspace has no Node types, so fs is loaded by name; the tests themselves run in Node.
// API 工作区没有 Node 类型，所以按名称加载 fs；测试本身在 Node 中运行。
const FS = 'node:fs';
const { readFileSync } = (await import(/* @vite-ignore */ FS)) as { readFileSync: (path: URL) => Uint8Array };

describe('letterhead mail', () => {
  it('links the logo with a hash of the published file, so mail clients fetch the new one', async () => {
    const png = readFileSync(new URL('../../../../web/public/brand/logo-horizontal.png', import.meta.url));
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(png)));
    const hash = Array.from(digest.slice(0, 4), (byte) => byte.toString(16).padStart(2, '0')).join('');
    const mail = verificationCodeMail('person@mail.utoronto.ca', '482913', 'register');
    expect(mail.html.match(/brand\/logo-horizontal\.png\?v=([0-9a-f]+)/)?.[1]).toBe(hash);
  });

  it('puts the official mark at the head and the close, and keeps the code out of the subject', () => {
    const mail = verificationCodeMail('person@mail.utoronto.ca', '482913', 'register');
    expect(mail.subject).toBe('UTMMSC 注册验证码');
    expect(mail.subject).not.toContain('482913');
    expect(mail.html.match(/brand\/logo-horizontal\.png/g)?.length).toBe(2);
    expect(mail.html).toContain('482913');
    expect(mail.html).toContain('多伦多大学密西沙加校区国语学者联盟');
    expect(mail.html).toContain('Mandarin Scholars Coalition');
    expect(mail.text).toContain('utmmsc.com/UTMMSC');
    expect(mail.text).not.toContain('<img');
  });

  it('uses the same stationery for announcements', () => {
    const mail = announcementMail([{ email: 'a@utoronto.ca', name: 'A' }], '周五集会', '请准时到场。', 'https://utmmsc.com/UTMMSC/');
    expect(mail.html).toContain('brand/logo-horizontal.png');
    expect(mail.html).toContain('请准时到场。');
    expect(mail.subject).toBe('UTMMSC 公告：周五集会');
    expect(mail.separate).toBe(true);
  });

  it('sends one-person letters as a plain message', () => {
    expect(verificationCodeMail('person@mail.utoronto.ca', '482913', 'reset').separate).toBeUndefined();
    expect(advisorInviteMail('advisor@example.com', 'https://utmmsc.com/UTMMSC/register?invite=abc').separate).toBeUndefined();
  });

  it('writes the advisor invitation in the language the sender chose', () => {
    const mail = advisorInviteMail('advisor@example.com', 'https://utmmsc.com/UTMMSC/register?invite=abc', 'en');
    expect(mail.subject).toBe('UTMMSC External honorary advisor invitation');
    expect(mail.html).toContain('MEMBER LETTER');
    expect(mail.html).toContain('external honorary advisor');
    expect(mail.text).toContain('Open only links on utmmsc.com');
    expect(mail.html).not.toContain('校外荣誉顾问邀请');
  });
});
