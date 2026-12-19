import { WALL_CATEGORY_LABELS, WALL_CATEGORY_SPECS, type WallCategory, type WallPerson } from '@utmmsc/shared';
import { useTr } from '../../../shared/i18n/locale';
import { VoiceAvatar } from './Voice';
import { LockIcon } from './icons';

export interface WallIdentityControlProps {
  category: WallCategory;
  anonymous: boolean;
  /** The member as a signed post shows them; null while unknown. */
  /** 实名帖中显示的成员本人；未知时为 null。 */
  me: WallPerson | null;
  /** The page confirms 实名 in an anonymous-by-default category before it calls this. */
  /** 在默认匿名的分类中选「实名」时，页面先确认再调用这里。 */
  onChange(anonymous: boolean): void;
}

/** 以 {name} 的身份发布, with the avatar, the way the post will show the author. */
/** 「以 {name} 的身份发布」，带头像，与帖子显示作者的方式一致。 */
function SignedAs({ me }: { me: WallPerson | null }) {
  const tr = useTr();
  if (!me) return <span>{tr('实名发布：所有成员都会看到这是你发的。', 'Signed: every member will see it is yours.')}</span>;
  const name = me.displayName.trim() || tr('成员', 'Member');
  return (
    <span className="flex min-w-0 items-center gap-2">
      <VoiceAvatar voice={{ kind: 'signed', person: me }} size={28} />
      <span className="min-w-0 truncate">{tr(`以 ${name} 的身份发布`, `Posting as ${name}`)}</span>
    </span>
  );
}

/**
 * 匿名 / 实名 for the post, as the category allows: a segmented control where both are allowed, starting from the
 * category's default; in a signed-only category a lock line saying why ({分类}需要实名，方便大家联系你) instead. Under
 * it, what the choice means: no member can see who wrote it, or the name and avatar it goes out with.
 * 帖子的「匿名 / 实名」，按分类规则：两者都允许时是分段控件，从分类的默认身份开始；只能实名的分类则显示一行带锁的说明
 * （「{分类}需要实名，方便大家联系你」）。下方说明这个选择意味着什么：其他成员看不到你是谁，或者帖子会带着哪个名字和头像发出。
 */
export function WallIdentityControl({ category, anonymous, me, onChange }: WallIdentityControlProps) {
  const tr = useTr();
  const chip = WALL_CATEGORY_LABELS[category].chip;
  const locked = WALL_CATEGORY_SPECS[category].identity === 'signed_only';
  return (
    <div className="space-y-2">
      {locked ? (
        <p className="flex items-start gap-2 px-1 text-[13px] leading-5 text-stone-600">
          <LockIcon className="mt-0.5 h-4 w-4 shrink-0 text-brand-700" />
          <span>{tr(`${chip.zh}需要实名，方便大家联系你`, `${chip.en} posts are signed so people can reach you`)}</span>
        </p>
      ) : (
        <div role="radiogroup" aria-label={tr('发布身份', 'Post as')} className="flex rounded-full bg-black/[0.05] p-1">
          {([true, false] as const).map((value) => {
            const checked = anonymous === value;
            return (
              <button
                key={String(value)}
                type="button"
                role="radio"
                aria-checked={checked}
                onClick={() => {
                  if (!checked) onChange(value);
                }}
                className={`min-h-9 flex-1 rounded-full text-[14px] transition-[background-color,color,box-shadow] duration-200 motion-reduce:transition-none ${
                  checked ? 'bg-white font-medium text-stone-900 shadow-[0_1px_3px_rgba(0,0,0,0.08)]' : 'text-stone-600 active:text-stone-900'
                }`}
              >
                {value ? tr('匿名', 'Anonymous') : tr('实名', 'Signed')}
              </button>
            );
          })}
        </div>
      )}
      <div className="flex min-h-8 items-center gap-2 px-1 text-[13px] leading-5 text-stone-600">
        {anonymous ? (
          <>
            <LockIcon className="h-4 w-4 shrink-0 text-brand-700" />
            <span>{tr('匿名发布：其他成员看不到你是谁。', "Posted anonymously: other members can't see who you are.")}</span>
          </>
        ) : (
          <SignedAs me={me} />
        )}
      </div>
    </div>
  );
}
