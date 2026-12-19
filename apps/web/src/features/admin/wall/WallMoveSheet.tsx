import { useState } from 'react';
import {
  WALL_CATEGORY_LABELS,
  WALL_KINDS,
  WALL_MODERATION_REASON_MAX,
  defaultWallKind,
  isWallKindOf,
  wallFieldLabel,
  wallKindLabel,
  wallResolvedLabel,
  wallTextLength,
  type WallCategory,
  type WallKind,
  type WallQueueItem,
} from '@utmmsc/shared';
import { useLabels } from '../../../shared/i18n/locale';
import { Button } from '../../../shared/ui/Button';
import { FilterChips } from '../ui/Choices';
import { wallCardCategory, wallCategoryTag } from './wallCard';
import { canMoveTo, wallMoveBlockLabel, wallMoveChoices, wallMoveDroppedFields, type WallMoveTarget } from './wallMove';
import { ReasonField, WallSheet } from './WallSheets';

export interface WallMoveSheetProps {
  item: WallQueueItem;
  busy: boolean;
  onConfirm: (target: WallMoveTarget, reason: string | null) => Promise<boolean>;
  onClose: () => void;
}

/** The kind the sheet selects for a category: the post's own in its own category, else the category's first. */
/** 弹出层为某个分类选中的小类：在帖子自己的分类中为帖子的小类，否则为该分类的第一个小类。 */
function kindFor(category: WallCategory, post: { category: WallCategory; kind: WallKind }): WallKind {
  return category === post.category && isWallKindOf(category, post.kind) ? post.kind : defaultWallKind(category);
}

/**
 * 移到其他分类: a category, then a kind of it, then an optional reason that goes into 操作记录. It opens on where
 * the post is now, and 移动 waits until something else is chosen. Categories the post cannot go to are shown dimmed
 * with why (an anonymous post into a signed-only category, more images than the category takes), as the server
 * would refuse them. Fields the new category does not take are named before they are dropped, with the names the
 * composer gave them for the post's own category and kind (月租, 起租日期). Title, 致 line, text, images and author
 * stay as they are.
 * 「移到其他分类」：先选分类，再选该分类的小类，然后可以填写写入「操作记录」的理由。打开时选中帖子当前的位置，选到别处之前「移动」不可用。
 * 帖子不能去的分类会变暗并说明原因（匿名帖不能去只能实名的分类，图片数超过该分类上限），因为服务器会拒绝。新分类不接受的字段在丢弃之前会列出来，
 * 使用发帖页按帖子自己的分类和小类给出的名称（月租、起租日期）。标题、「致」一行、正文、图片和作者保持不变。
 */
export function WallMoveSheet({ item, busy, onConfirm, onClose }: WallMoveSheetProps) {
  const { tr, list } = useLabels();
  const post = { ...item.post, category: wallCardCategory(item.post.category), media: item.post.media ?? [], details: item.post.details ?? {} };
  const [category, setCategory] = useState<WallCategory>(post.category);
  const [kind, setKind] = useState<WallKind>(() => kindFor(post.category, post));
  const [reason, setReason] = useState('');
  const target: WallMoveTarget = { category, kind };
  const tooLong = wallTextLength(reason.trim()) > WALL_MODERATION_REASON_MAX;
  const ready = canMoveTo(post, target) && !tooLong;
  const unchanged = category === post.category && kind === post.kind;
  const dropped = wallMoveDroppedFields(post, target);
  const losesResolved = post.resolvedAt !== null && post.resolvedAt !== undefined && wallResolvedLabel(category, kind) === null;
  const [hereZh, hereEn] = wallCategoryTag(post.category, post.kind);
  // The fields being dropped belong to the post as it is now, so they are named for its category and kind.
  // 被丢弃的字段属于帖子现在的样子，因此按它现在的分类和小类命名。
  const droppedNames = dropped.map((field) => wallFieldLabel(post.category, post.kind, field));

  function pick(next: WallCategory) {
    setCategory(next);
    setKind(kindFor(next, post));
  }

  return (
    <WallSheet
      title={tr('移到其他分类', 'Move to another category')}
      busy={busy}
      onClose={onClose}
      footer={
        <div className="grid grid-cols-2 gap-2">
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            {tr('取消', 'Cancel')}
          </Button>
          <Button loading={busy} disabled={!ready} onClick={() => void onConfirm(target, reason.trim() || null)}>
            {tr('移动', 'Move')}
          </Button>
        </div>
      }
    >
      <p className="mt-2 text-[14px] leading-relaxed text-stone-600">
        {tr(
          `现在在「${hereZh}」。移动后标题、「致」一行、正文、图片和作者都不变；这次移动会写入操作记录。`,
          `It is in ${hereEn} now. Moving keeps the title, the To line, the text, the images and the author; the move goes into the action log.`,
        )}
      </p>

      <p className="mt-3 text-[13px] font-medium text-stone-600">{tr('分类', 'Category')}</p>
      <div role="radiogroup" aria-label={tr('分类', 'Category')} className="mt-1.5 grid grid-cols-2 gap-2">
        {wallMoveChoices(post).map(({ category: value, block }) => {
          const labels = WALL_CATEGORY_LABELS[value];
          const chosen = value === category;
          const why = block ? wallMoveBlockLabel(block, value, post.media.length) : null;
          return (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={chosen}
              disabled={block !== null || busy}
              onClick={() => pick(value)}
              className={`min-h-16 rounded-xl border px-3 py-2 text-left outline-offset-2 ${
                chosen ? 'border-brand-700 bg-brand-50' : block ? 'border-stone-200 bg-stone-50' : 'border-stone-300 bg-white active:bg-stone-50'
              }`}
            >
              <span className={`flex items-center gap-1.5 text-[16px] font-medium ${block ? 'text-stone-400' : chosen ? 'text-brand-800' : 'text-wx-ink'}`}>
                {tr(labels.chip.zh, labels.chip.en)}
                {value === post.category ? <span className="text-[12px] font-normal text-wx-meta">{tr('当前', 'Now')}</span> : null}
              </span>
              <span className={`mt-0.5 block text-[12px] leading-snug ${block ? 'text-stone-400' : 'text-wx-meta'}`}>{why ? tr(...why) : tr(labels.name.zh, labels.name.en)}</span>
            </button>
          );
        })}
      </div>

      <p className="mt-3 text-[13px] font-medium text-stone-600">{tr('小类', 'Kind')}</p>
      <div className="-mx-4 mt-1 lg:-mx-6">
        <FilterChips<WallKind>
          key={category}
          inset="px-4 lg:px-6"
          label={tr('小类', 'Kind')}
          value={kind}
          onChange={setKind}
          options={(WALL_KINDS[category] as readonly WallKind[]).map((value) => {
            const label = wallKindLabel(category, value);
            return { value, label: tr(label.zh, label.en) };
          })}
        />
      </div>

      {unchanged ? <p className="mt-2 text-[13px] text-wx-meta">{tr('选择新的分类或小类。', 'Choose another category or kind.')}</p> : null}
      {!unchanged && (dropped.length > 0 || losesResolved) ? (
        <div className="mt-2 space-y-1 rounded-lg bg-amber-50 px-3 py-2.5 text-[13px] leading-relaxed text-amber-900">
          {dropped.length > 0 ? (
            <p>
              {tr(
                `新分类不使用这些信息，移动后会被丢弃：${list(droppedNames.map((name) => name.zh))}。`,
                `The new category does not use these, so they are dropped: ${list(droppedNames.map((name) => name.en.toLowerCase()))}.`,
              )}
            </p>
          ) : null}
          {losesResolved ? <p>{tr('新小类没有「已解决」的说法，作者的已解决标记会被清除。', 'The new kind has no resolved state, so the author\'s mark is cleared.')}</p> : null}
        </div>
      ) : null}

      <ReasonField value={reason} onChange={setReason} label={tr('原因（选填，写入操作记录）', 'Reason (optional, goes into the log)')} max={WALL_MODERATION_REASON_MAX} />
    </WallSheet>
  );
}
