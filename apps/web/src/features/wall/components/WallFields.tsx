import { useId, type ReactNode } from 'react';
import {
  WALL_AREAS,
  WALL_AREA_LABELS,
  WALL_PLACE_MAX,
  WALL_ROOM_LABELS,
  WALL_ROOM_TYPES,
  WALL_SPOTS_MAX,
  WALL_TIME_MAX,
  wallFieldsFor,
  type WallCategory,
  type WallDetailField,
  type WallKind,
} from '@utmmsc/shared';
import { useTr } from '../../../shared/i18n/locale';
import type { WallDraftDetails } from '../model';
import { limitWallText } from './WallSheets';
import { wallDateBounds, wallFieldError, wallFieldLabel, wallFieldPlaceholder } from './composerModel';

/** Digits a price or a rent may have: WALL_PRICE_MAX is 20000. */
/** 价格或月租最多的位数：WALL_PRICE_MAX 为 20000。 */
const MONEY_DIGITS = 5;
/** Characters of a course code as typed, spaces included (CSC 108 H5 F). */
/** 输入课程代码时的最多字符数，包括空格（CSC 108 H5 F）。 */
const COURSE_CHARS = 14;

export type WallFieldValue = string | number | undefined;

export interface WallFieldListProps {
  category: WallCategory;
  kind: WallKind;
  details: WallDraftDetails;
  /** The field whose typed value the rules refuse (wallInvalidField), shown with its message. */
  /** 规则不接受其已填值的字段（wallInvalidField），会显示对应的提示。 */
  invalid: WallDetailField | null;
  now: Date;
  /** undefined clears the field. */
  /** undefined 表示清空该字段。 */
  onChange(field: WallDetailField, value: WallFieldValue): void;
}

/** Whole dollars as typed: digits only (full-width ones too), at most five. */
/** 按输入读取的整数金额：只保留数字（包括全角数字），最多五位。 */
function moneyText(text: string): string {
  return text.normalize('NFKC').replace(/\D/g, '').slice(0, MONEY_DIGITS);
}

function textOf(value: WallDraftDetails[WallDetailField]): string {
  return value === undefined || value === null ? '' : String(value);
}

/** What every control shares: no box of its own, the value on the right, as in a settings list. */
/** 所有控件共有的样式：没有自己的边框，取值靠右，像设置列表一样。 */
const CONTROL_BASE = 'block bg-transparent text-right text-[16px] outline-none placeholder:text-stone-400';
/** A control that takes the rest of its row. */
/** 占满该行剩余宽度的控件。 */
const CONTROL = `${CONTROL_BASE} w-full min-w-0 py-3 text-stone-900`;
/**
 * A price or a rent: a fixed width that holds five digits and the longest placeholder (填 0 表示免费), so the $ in
 * the value and the /月 after it sit right beside the number instead of across the row. Beside a long English label
 * (Monthly budget) it gives up some width rather than push /mo past the row, never below what $20000 needs.
 * 价格或月租：固定宽度，放得下五位数字和最长的占位文字（「填 0 表示免费」），值里的 $ 和后面的「/月」因此紧挨着数字，而不是隔着整行。
 * 旁边是较长的英文字段名（Monthly budget）时让出一些宽度，不把 /mo 挤出这一行，但不会窄于 $20000 所需的宽度。
 */
const MONEY_CONTROL = `${CONTROL_BASE} w-[7.5rem] min-w-[4.5rem] shrink py-3 tabular-nums text-stone-900`;
/**
 * A native date input, tidied a little: the same 48px height as the other rows whether empty or not (an empty one on
 * iOS otherwise shrinks), the day on the right on iOS too, the empty 年/月/日 in the placeholder grey, and the
 * calendar glyph faded so it does not sit black beside the grey text.
 * 稍加整理的原生日期输入框：无论是否为空都和其他行一样高 48px（iOS 上空的日期框会缩小），iOS 上日期同样靠右，空着时的「年/月/日」
 * 用占位文字的灰色，日历图标调淡，不再以黑色挨着灰色文字。
 */
const DATE_CONTROL = `${CONTROL_BASE} h-12 w-full min-w-0 [color-scheme:light] [&::-webkit-calendar-picker-indicator]:ml-1.5 [&::-webkit-calendar-picker-indicator]:cursor-pointer [&::-webkit-calendar-picker-indicator]:opacity-40 [&::-webkit-date-and-time-value]:min-h-6 [&::-webkit-date-and-time-value]:text-right`;

/** Whole dollars as the money input shows them: $ and the digits, or nothing while empty. */
/** 金额输入框显示的整数金额：$ 加数字，空着时什么都不显示。 */
function moneyShown(digits: string): string {
  return digits ? `$${digits}` : '';
}

/** One row: the label (with 选填 for an optional field), the control, and the refusal under it. */
/** 一行：字段名（选填字段带「选填」）、输入控件，以及下方的拒绝提示。 */
function Row({ id, label, required, error, children }: { id: string; label: string; required: boolean; error: string | null; children: ReactNode }) {
  const tr = useTr();
  return (
    <div className="px-4">
      <div className="flex min-h-12 items-center gap-3">
        <label htmlFor={id} className="shrink-0 text-[15px] text-stone-700">
          {label}
          {required ? null : <span className="ml-1.5 text-[12px] text-stone-400">{tr('选填', 'optional')}</span>}
        </label>
        <div className="flex min-w-0 flex-1 items-center justify-end">{children}</div>
      </div>
      {error ? (
        <p id={`${id}-error`} role="alert" className="-mt-1 pb-2 text-right text-[13px] leading-5 text-wx-red">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function Field({
  category,
  kind,
  field,
  required,
  value,
  error,
  now,
  onChange,
}: {
  category: WallCategory;
  kind: WallKind;
  field: WallDetailField;
  required: boolean;
  value: WallDraftDetails[WallDetailField];
  error: string | null;
  now: Date;
  onChange(field: WallDetailField, value: WallFieldValue): void;
}) {
  const tr = useTr();
  const id = useId();
  const label = wallFieldLabel(category, kind, field);
  const placeholder = wallFieldPlaceholder(category, kind, field);
  const described = error ? { 'aria-invalid': true, 'aria-describedby': `${id}-error` } : {};
  const text = textOf(value);
  const set = (next: string) => onChange(field, next === '' ? undefined : next);
  let control;
  switch (field) {
    case 'price':
    case 'rent':
      // The $ is part of the value, so it always sits against the number; the input reads digits only (moneyText).
      // $ 是值的一部分，因此总是紧挨着数字；输入框只读取其中的数字（moneyText）。
      control = (
        <span className="flex min-w-0 items-center gap-0.5">
          <input
            id={id}
            value={moneyShown(moneyText(text))}
            inputMode="numeric"
            enterKeyHint="next"
            onChange={(event) => set(moneyText(event.target.value))}
            placeholder={field === 'price' && kind === 'sell' ? tr('填 0 表示免费', '0 means free') : '$0'}
            className={MONEY_CONTROL}
            {...described}
          />
          {field === 'rent' ? (
            <span aria-hidden className="shrink-0 text-[16px] text-stone-500">
              {tr('/月', '/mo')}
            </span>
          ) : null}
        </span>
      );
      break;
    case 'area':
    case 'room': {
      const options = field === 'area' ? WALL_AREAS.map((area) => ({ value: area, label: WALL_AREA_LABELS[area] })) : WALL_ROOM_TYPES.map((room) => ({ value: room, label: WALL_ROOM_LABELS[room] }));
      control = (
        <select id={id} value={text} onChange={(event) => set(event.target.value)} className={`${CONTROL} appearance-none [text-align-last:right]`} {...described}>
          <option value="">{required ? tr('请选择', 'Choose') : tr('不填', 'None')}</option>
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {tr(option.label.zh, option.label.en)}
            </option>
          ))}
        </select>
      );
      break;
    }
    case 'date':
    case 'start':
    case 'end': {
      const bounds = wallDateBounds(category, field, now);
      control = (
        <input
          id={id}
          type="date"
          value={text}
          min={bounds.min}
          max={bounds.max}
          onChange={(event) => set(event.target.value)}
          className={`${DATE_CONTROL} ${text ? 'text-stone-900' : 'text-stone-400'}`}
          {...described}
        />
      );
      break;
    }
    case 'spots': {
      const count = typeof value === 'number' ? value : Number.parseInt(text, 10) || 0;
      control = (
        <span className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onChange(field, count <= 1 ? undefined : count - 1)}
            disabled={count <= 0}
            aria-label={tr('减少', 'Fewer')}
            className="flex h-11 w-11 items-center justify-center rounded-full text-[22px] leading-none text-brand-700 active:bg-black/5 disabled:text-stone-300"
          >
            −
          </button>
          <output id={id} aria-live="polite" className="min-w-8 text-center text-[16px] tabular-nums text-stone-900">
            {count > 0 ? count : '—'}
          </output>
          <button
            type="button"
            onClick={() => onChange(field, Math.min(WALL_SPOTS_MAX, count + 1))}
            disabled={count >= WALL_SPOTS_MAX}
            aria-label={tr('增加', 'More')}
            className="flex h-11 w-11 items-center justify-center rounded-full text-[22px] leading-none text-brand-700 active:bg-black/5 disabled:text-stone-300"
          >
            +
          </button>
        </span>
      );
      break;
    }
    case 'course':
      control = (
        <input
          id={id}
          value={text}
          autoCapitalize="characters"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="next"
          maxLength={COURSE_CHARS}
          onChange={(event) => set(event.target.value.toUpperCase().slice(0, COURSE_CHARS))}
          placeholder={placeholder ? tr(placeholder.zh, placeholder.en) : undefined}
          className={CONTROL}
          {...described}
        />
      );
      break;
    default: {
      const max = field === 'time' ? WALL_TIME_MAX : WALL_PLACE_MAX;
      control = (
        <input
          id={id}
          value={text}
          enterKeyHint="next"
          onChange={(event) => set(limitWallText(event.target.value.replace(/[\r\n]+/g, ' '), max))}
          placeholder={placeholder ? tr(placeholder.zh, placeholder.en) : undefined}
          className={CONTROL}
          {...described}
        />
      );
    }
  }
  return (
    <Row id={id} label={tr(label.zh, label.en)} required={required} error={error}>
      {control}
    </Row>
  );
}

/**
 * The structured fields of the category and kind (wallFieldsFor), in one white group: prices and rents in whole
 * dollars with $, areas and rooms as lists with the shared labels, dates bounded by the shared ranges around today
 * in Toronto, a 1 to 9 stepper for people wanted, short lines for time and place, and the course code. Values stay
 * as typed in the draft; the shared rules read them when checking and publishing.
 * 该分类和小类的结构化字段（wallFieldsFor），放在一个白色分组中：价格和月租为带 $ 的整数金额，区域和房型用共享标签做成列表，日期限制在
 * 以多伦多当地今天为准的共享范围内，「还差几人」为 1 到 9 的步进器，时间和地点为短文字，以及课程代码。草稿中按输入保存；检查和发布时由
 * 共享规则读取。
 */
export function WallFieldList({ category, kind, details, invalid, now, onChange }: WallFieldListProps) {
  const tr = useTr();
  const fields = wallFieldsFor(category, kind);
  if (fields.length === 0) return null;
  return (
    <div className="divide-y-[0.5px] divide-stone-200 overflow-hidden rounded-xl bg-white">
      {fields.map(({ field, required }) => {
        const error = invalid === field ? wallFieldError(category, kind, field, details, now) : null;
        return (
          <Field
            key={field}
            category={category}
            kind={kind}
            field={field}
            required={required}
            value={details[field]}
            error={error ? tr(error.zh, error.en) : null}
            now={now}
            onChange={onChange}
          />
        );
      })}
    </div>
  );
}
