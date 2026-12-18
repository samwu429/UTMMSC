import { Link } from 'react-router-dom';
import { wallAliasName, type WallVoice } from '@utmmsc/shared';
import { useLabels, useTr } from '../../../shared/i18n/locale';
import { MemberAvatar } from '../../profile/InitialAvatar';
import type { LocalVoice } from '../model';
import { wallAliasColors } from '../theme';

/**
 * How a commenter appears on 表白墙. An anonymous voice is only its alias: a soft circle with the alias's first
 * character and the alias name, with 楼主 for alias 0; never an avatar, never a link. A signed voice is the person
 * as they chose to be seen, linking to their profile. These are the only components that draw a voice, so the
 * anonymity of every row rests here (see voice.test.ts).
 * 表白墙上评论者的显示方式。匿名身份只有它的称呼：一个柔和的圆圈，里面是称呼的第一个字，加上称呼本身，编号 0 显示「楼主」；
 * 从不显示头像，也从不链接。实名身份是本人自己选择公开的样子，链接到其资料页。只有这些组件会绘制身份，因此每一行的匿名性都取决于这里
 * （见 voice.test.ts）。
 */

export type AnyVoice = WallVoice | LocalVoice;

type Translate = (zh: string, en: string) => string;

/** 楼主 / 橘子 / 匿名 (an alias the server has not given yet) / the signer's name. */
/** 「楼主」/「橘子」/「匿名」（服务器尚未分配称呼）/ 实名者的名字。 */
export function voiceName(voice: AnyVoice, tr: Translate): string {
  if (voice.kind === 'signed') return voice.person.displayName.trim() || tr('成员', 'Member');
  if (voice.alias === null) return tr('匿名', 'Anonymous');
  const name = wallAliasName(voice.alias);
  return tr(name.zh, name.en);
}

export function isOriginalPoster(voice: AnyVoice): boolean {
  return voice.kind === 'anonymous' && voice.alias === 0;
}

/** Neutral colours for a first anonymous comment whose alias is not known yet. */
/** 第一次匿名评论尚未得到称呼时使用的中性颜色。 */
const UNKNOWN_ALIAS = { bg: '#ECE8F0', fg: '#4E4458' };

/** The circle of a voice: the alias's colour and first character, or the signer's avatar. */
/** 身份的圆圈：称呼的颜色和第一个字，或实名者的头像。 */
export function VoiceAvatar({ voice, size = 36 }: { voice: AnyVoice; size?: 28 | 36 }) {
  const tr = useTr();
  const box = size === 28 ? 'h-7 w-7 text-[12px]' : 'h-9 w-9 text-[14px]';
  if (voice.kind === 'signed') {
    return <MemberAvatar name={voice.person.displayName} avatarKey={voice.person.avatarKey} className={box} displayPx={size} />;
  }
  const colors = voice.alias === null ? UNKNOWN_ALIAS : wallAliasColors(voice.alias);
  const initial = Array.from(voiceName(voice, tr))[0] ?? '';
  return (
    <span aria-hidden className={`flex shrink-0 select-none items-center justify-center rounded-full font-semibold ${box}`} style={{ backgroundColor: colors.bg, color: colors.fg }}>
      {initial}
    </span>
  );
}

/** The 楼主 tag beside alias 0. */
/** 编号 0 旁边的「楼主」标签。 */
export function OpTag() {
  const tr = useTr();
  return (
    <span className="shrink-0 rounded-[4px] bg-brand-50 px-1.5 py-px text-[11px] font-medium leading-4 text-brand-700">{tr('楼主', 'OP')}</span>
  );
}

/** The subtle 我 beside the viewer's own comment; only the viewer sees it, from the server's isMine. */
/** 查看者自己的评论旁淡淡的「我」；只有查看者能看到，依据服务器给出的 isMine。 */
export function MeMarker() {
  const tr = useTr();
  return (
    <span className="shrink-0 rounded-[4px] border-[0.5px] border-stone-300 px-1 text-[11px] leading-4 text-stone-500" title={tr('这是你写的', 'You wrote this')}>
      {tr('我', 'Me')}
    </span>
  );
}

/**
 * The name line of a comment: the alias (with 楼主 for alias 0), or the signer's name and title linking to their
 * profile. The title is the signer's role in the reader's language; the server's title (Chinese, null for ordinary
 * members) only says whether there is one. `mine` adds the 我 marker.
 * 评论的名字一行：称呼（编号 0 另加「楼主」），或实名者的名字和头衔，链接到其资料页。头衔按读者的语言显示实名者的身份；服务器给出的头衔
 * （中文，普通成员为 null）只用来判断有没有头衔。`mine` 时加上「我」的标记。
 */
export function VoiceName({ voice, mine = false }: { voice: AnyVoice; mine?: boolean }) {
  const tr = useTr();
  const { role } = useLabels();
  const name = voiceName(voice, tr);
  const title = voice.kind === 'signed' && voice.person.title ? role(voice.person.role) || voice.person.title : null;
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      {voice.kind === 'signed' ? (
        <Link to={`/directory/${encodeURIComponent(voice.person.id)}`} onClick={(event) => event.stopPropagation()} className="min-w-0 truncate text-[14px] font-medium text-wx-link active:opacity-60">
          {name}
        </Link>
      ) : (
        // 楼主 is already the name, so alias 0 shows it once, in the brand colour, instead of a name and a tag.
        // 「楼主」本身就是称呼，因此编号 0 只显示一次（品牌色），不再同时显示称呼和标签。
        <span
          className={`min-w-0 truncate text-[14px] font-medium ${
            isOriginalPoster(voice) ? 'text-brand-700' : voice.alias === null ? 'text-stone-500' : 'text-stone-800'
          }`}
        >
          {name}
        </span>
      )}
      {title ? <span className="shrink-0 rounded-[4px] bg-stone-100 px-1.5 py-px text-[11px] leading-4 text-stone-600">{title}</span> : null}
      {mine ? <MeMarker /> : null}
    </span>
  );
}
