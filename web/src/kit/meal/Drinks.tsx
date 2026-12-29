import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import { m } from 'motion/react';
import { useKitLocale, useKitMotion } from '../shared';
import { DrinkArt, type DrinkKind } from './DrinkArt';

const kinds = ['coffee', 'milkTea', 'tea', 'special', 'alcohol'] as const;
const temperatures = ['unspecified', 'iced', 'room', 'hot'] as const;
const copy = {
  zh: {
    drinks: '饮品', add: '添加饮品', edit: '编辑', remove: '删除', save: '保存饮品', cancel: '取消',
    empty: '还没记饮品', kind: '饮品种类', name: '饮品名称', nameHint: '例如，桂花拿铁',
    note: '备注（选填）', noteHint: '杯型、甜度或配料', temp: '温度', readOnly: '仅可查看',
    loading: '正在读取饮品…', saving: '正在保存…', retry: '重试',
    kinds: { coffee: '咖啡', milkTea: '奶茶', tea: '茶饮', special: '特调', alcohol: '酒水' },
    temps: { unspecified: '不指定', iced: '冰', room: '常温', hot: '热' },
  },
  en: {
    drinks: 'Drinks', add: 'Add drink', edit: 'Edit', remove: 'Delete', save: 'Save drink', cancel: 'Cancel',
    empty: 'No drinks yet', kind: 'Drink type', name: 'Drink name', nameHint: 'e.g. Osmanthus latte',
    note: 'Note (optional)', noteHint: 'Size, sweetness or extras', temp: 'Temperature', readOnly: 'View only',
    loading: 'Loading drinks…', saving: 'Saving…', retry: 'Retry',
    kinds: { coffee: 'Coffee', milkTea: 'Milk tea', tea: 'Tea', special: 'Special', alcohol: 'Alcohol' },
    temps: { unspecified: 'Any', iced: 'Iced', room: 'Room temp', hot: 'Hot' },
  },
};

export interface DrinkDraft {
  id?: string;
  kind: DrinkKind;
  name: string;
  temperature: typeof temperatures[number];
  note: string;
}
export interface Drink extends DrinkDraft {
  id: string;
  canEdit?: boolean;
  canDelete?: boolean;
}

function Action({ action, label, disabled, onClick, children }: {
  action: 'add' | 'edit' | 'remove' | 'save' | 'cancel' | 'retry';
  label?: string;
  disabled?: boolean;
  onClick: () => void;
  children?: ReactNode;
}) {
  return (
    <button type="button" className="gc-meal-action" data-action={action}
      aria-label={label} disabled={disabled} onClick={onClick}>
      <span>
        {action !== 'cancel' && action !== 'retry' && (
          <svg width="18" height="18" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.9"
            strokeLinecap="round" strokeLinejoin="round" fill="none" aria-hidden="true">
            {action === 'add' && <path d="M4 12h16M12 4v16" />}
            {action === 'edit' && <path d="m4 15 12-12 5 5L9 20l-6 1Zm9-9 5 5M14 20h7" />}
            {action === 'remove' && <>
              <path d="m6 7 1 14h10l1-14m-8 4v6m4-6v6" />
              <path className="gc-meal-lid" d="M4 6h16m-11 0V3h6v3" />
            </>}
            {action === 'save' && <path pathLength="1" d="m4 12 5 5L20 6" />}
          </svg>
        )}
        {children}
      </span>
    </button>
  );
}

export interface DrinkEditorProps {
  draft: DrinkDraft;
  disabled?: boolean;
  onChange: (draft: DrinkDraft) => void;
  onCancel: () => void;
  onSave: (draft: DrinkDraft) => void;
}

export function DrinkEditor({ draft, disabled, onChange, onSave, onCancel }: DrinkEditorProps) {
  const t = copy[useKitLocale()];
  const still = useKitMotion();
  const valid = Boolean(draft.name.trim());

  function save() {
    if (valid && !disabled) onSave({ ...draft, name: draft.name.trim(), note: draft.note.trim() });
  }

  return (
    <m.div className="gc-meal-editor" data-gc-meal-still={still}
      initial={still ? false : { opacity: 0.65, y: -4 }}
      animate={{ opacity: 1, y: 0 }} transition={{ duration: still ? 0 : 0.2 }}>
      <div role="group" aria-label={t.kind} className="gc-meal-kinds grid grid-cols-5">
        {kinds.map(kind => (
          <button type="button" key={kind} aria-pressed={kind === draft.kind} disabled={disabled}
            onClick={() => onChange({ ...draft, kind })}>
            <span>
              <DrinkArt kind={kind} size={62} animate={kind === draft.kind} />
              {t.kinds[kind]}
            </span>
          </button>
        ))}
      </div>
      <div className="gc-meal-fields grid">
        <label>
          {t.name}
          <input type="text" aria-required="true" placeholder={t.nameHint} value={draft.name} disabled={disabled}
            onChange={e => onChange({ ...draft, name: e.currentTarget.value })}
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault();
                save();
              }
            }} />
        </label>
        <label>
          {t.temp}
          <select value={draft.temperature} disabled={disabled}
            onChange={e => onChange({ ...draft, temperature: e.currentTarget.value as DrinkDraft['temperature'] })}>
            {temperatures.map(temp => <option value={temp} key={temp}>{t.temps[temp]}</option>)}
          </select>
        </label>
        <label className="gc-meal-note">
          {t.note}
          <textarea rows={2} placeholder={t.noteHint} value={draft.note} disabled={disabled}
            onChange={e => onChange({ ...draft, note: e.currentTarget.value })} />
        </label>
      </div>
      <div className="gc-meal-actions flex flex-wrap justify-end">
        <Action action="cancel" disabled={disabled} onClick={onCancel}>{t.cancel}</Action>
        <Action action="save" disabled={disabled || !valid} onClick={save}>{t.save}</Action>
      </div>
    </m.div>
  );
}

export interface DrinkListProps {
  drinks: readonly Drink[];
  onEdit?: (drink: Drink) => void;
  onDelete?: (id: string) => void;
  disabled?: boolean;
}

export function DrinkList({ drinks, onEdit, onDelete, disabled }: DrinkListProps) {
  const t = copy[useKitLocale()];
  const still = useKitMotion();
  return (
    <ul className="gc-meal-list" data-gc-meal-still={still} aria-label={t.drinks}>
      {drinks.map(drink => (
        <m.li key={drink.id} className="gc-meal-item flex flex-wrap items-center"
          initial={still ? false : { opacity: 0.65, y: 3 }} animate={{ opacity: 1, y: 0 }}
          transition={{ duration: still ? 0 : 0.18 }}>
          <DrinkArt kind={drink.kind} size={44} />
          <div className="gc-meal-info min-w-0">
            <strong>{drink.name}</strong>
            <span>{t.kinds[drink.kind]}{drink.temperature !== 'unspecified' && ' · ' + t.temps[drink.temperature]}</span>
            {drink.note && <p>{drink.note}</p>}
          </div>
          {((onEdit && drink.canEdit !== false) ||
            (onDelete && drink.canDelete !== false)) && (
            <div className="flex">
              {onEdit && drink.canEdit !== false && (
                <Action action="edit" label={t.edit + ' ' + drink.name}
                  disabled={disabled} onClick={() => onEdit(drink)} />
              )}
              {onDelete && drink.canDelete !== false && (
                <Action action="remove" label={t.remove + ' ' + drink.name}
                  disabled={disabled} onClick={() => onDelete(drink.id)} />
              )}
            </div>
          )}
        </m.li>
      ))}
    </ul>
  );
}

export interface DrinkSectionProps {
  drinks: readonly Drink[];
  draft: DrinkDraft | null;
  onDraftChange: (draft: DrinkDraft | null) => void;
  onSave: (draft: DrinkDraft) => void;
  onDelete: (id: string) => void;
  loading?: boolean;
  saving?: boolean;
  readOnly?: boolean;
  error?: string;
  feedback?: string;
  onRetry?: () => void;
}

export function DrinkSection({
  drinks, draft, onDraftChange, onSave, onDelete, loading, saving, readOnly, error, feedback, onRetry,
}: DrinkSectionProps) {
  const t = copy[useKitLocale()];
  const id = useId();
  const still = useKitMotion();
  const section = useRef<HTMLElement>(null);
  const focusAfterChange = useRef(false);
  const busy = loading || saving;
  const editing = !!draft && !readOnly;
  const hasDraftContent = draft && (draft.id !== undefined || !!draft.name || !!draft.note);

  useLayoutEffect(() => {
    if (!focusAfterChange.current || busy) return;
    section.current?.querySelector<HTMLElement>(editing ? 'input' : '[data-action=add]')?.focus();
    focusAfterChange.current = false;
  }, [editing, draft?.id, busy]);

  function switchDraft(next: DrinkDraft | null) {
    focusAfterChange.current = true;
    onDraftChange(next);
  }

  return (
    <section ref={section} aria-labelledby={id} className="gc-meal-section" data-gc-meal-still={still}>
      <header className="flex flex-wrap items-center justify-between">
        <h3 id={id}>{t.drinks}</h3>
        {readOnly ? <span>{t.readOnly}</span> : !draft && (
          <Action action="add" disabled={busy}
            onClick={() => switchDraft({ kind: 'coffee', name: '', temperature: 'unspecified', note: '' })}>
            {t.add}
          </Action>
        )}
      </header>
      {error && (
        <div className="gc-meal-error flex flex-wrap items-center justify-between" role="alert">
          <span>{error}</span>
          {onRetry && <Action action="retry" disabled={busy} onClick={onRetry}>{t.retry}</Action>}
        </div>
      )}
      {draft && editing && (
        <DrinkEditor draft={draft} disabled={busy} onChange={onDraftChange} onCancel={() => switchDraft(null)}
          onSave={value => {
            focusAfterChange.current = true;
            onSave(value);
          }} />
      )}
      <div role="status" className="gc-meal-status">
        {loading ? t.loading : saving ? t.saving : !error && (feedback || (!drinks.length && !editing && t.empty))}
      </div>
      <DrinkList drinks={drinks} disabled={busy || !!hasDraftContent}
        onEdit={readOnly ? undefined : switchDraft} onDelete={readOnly ? undefined : onDelete} />
    </section>
  );
}
