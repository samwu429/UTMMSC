import { useTr } from '../../../shared/i18n/locale';
import { SheetButton, WallSheet } from './WallSheet';
import { WALL_SUPPORT_BODY, WALL_SUPPORT_LINES, WALL_SUPPORT_TITLE, wallTelHref } from './support';

/**
 * 你不是一个人: shown after a 树洞 post that speaks of ending one's life (support.ts), before the composer moves on.
 * Each line is a tel: link, so one tap calls. 我知道了 or closing it continues where publishing was going.
 * 「你不是一个人」：在提到轻生的树洞帖发出之后、发帖页跳转之前显示（support.ts）。每一行都是 tel: 链接，轻触即可拨打。
 * 点「我知道了」或关闭面板后，继续发布之后原本要去的地方。
 */
export function WallSupportSheet({ onClose }: { onClose: () => void }) {
  const tr = useTr();
  return (
    <WallSheet
      title={tr(WALL_SUPPORT_TITLE.zh, WALL_SUPPORT_TITLE.en)}
      onClose={onClose}
      closeLabel={tr('关闭', 'Close')}
      footer={<SheetButton label={tr('我知道了', 'OK')} busy={false} disabled={false} onClick={onClose} />}
    >
      <p className="px-5 pb-2 pt-4 text-[15px] leading-6 text-stone-800">{tr(WALL_SUPPORT_BODY.zh, WALL_SUPPORT_BODY.en)}</p>
      <ul className="mx-4 mb-3 overflow-hidden rounded-xl bg-white">
        {WALL_SUPPORT_LINES.map((line, index) => (
          <li key={line.tel} className={index > 0 ? 'border-t-[0.5px] border-stone-200' : ''}>
            <a
              href={wallTelHref(line.tel)}
              className="flex min-h-12 items-center justify-between gap-3 px-4 py-2.5 text-[15px] leading-6 text-stone-900 active:bg-stone-50"
            >
              <span className="min-w-0">{tr(line.label.zh, line.label.en)}</span>
              <span aria-hidden className="shrink-0 text-[14px] font-medium text-brand-700">
                {tr('拨打', 'Call')}
              </span>
            </a>
          </li>
        ))}
      </ul>
    </WallSheet>
  );
}
