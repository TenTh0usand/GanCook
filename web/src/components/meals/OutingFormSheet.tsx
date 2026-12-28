import React, { useEffect, useId, useMemo, useState } from 'react';
import { CheckIcon, StoreIcon } from '@/components/icons';
import {
  Avatar,
  Button,
  DialogSheet,
  FieldLabel,
  Input,
  isEnterSubmit,
  useToast,
} from '@/components/ui';
import { useI18n } from '@/i18n';
import { ApiError, api } from '@/lib/api';
import { cn, formatCents } from '@/lib/format';
import { OUT_CATEGORIES } from '@/lib/roles';
import type { MealDetail, OutCategory, UserSummary } from '@/lib/types';

export interface OutingFormSheetProps {
  open: boolean;
  onClose: () => void;
  meal: MealDetail['meal'];
  venues: string[];
  members: UserSummary[];
  onSaved: () => Promise<void> | void;
}

function parseMoneyYuan(raw: string): number | null {
  const cleaned = raw.trim().replace(/[¥￥元,，\s]/g, '');
  if (!cleaned) return null;
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num < 0) return null;
  return num;
}

export function OutingFormSheet({
  open,
  onClose,
  meal,
  venues,
  members,
  onSaved,
}: OutingFormSheetProps) {
  const { t } = useI18n();
  const toast = useToast();
  const datalistId = useId();

  const [venueName, setVenueName] = useState('');
  const [category, setCategory] = useState<OutCategory | ''>('');
  const [totalStr, setTotalStr] = useState('');
  const [headcountStr, setHeadcountStr] = useState('');
  const [paidStr, setPaidStr] = useState('');
  const [companionIds, setCompanionIds] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  // Sync form from meal whenever sheet opens
  useEffect(() => {
    if (!open) return;
    setVenueName(meal.venueName ?? '');
    setCategory(meal.outCategory ?? '');
    setTotalStr(meal.totalCents != null ? formatCents(meal.totalCents) : '');
    setHeadcountStr(meal.headcount != null ? String(meal.headcount) : '');
    // Keep paid field empty if it equals total so placeholder communicates auto-copy behavior cleanly
    if (meal.paidCents != null && meal.paidCents !== meal.totalCents) {
      setPaidStr(formatCents(meal.paidCents));
    } else if (meal.paidCents != null && meal.totalCents == null) {
      setPaidStr(formatCents(meal.paidCents));
    } else {
      setPaidStr('');
    }
    setCompanionIds(meal.companions.map((c) => c.id));
  }, [open, meal]);

  const perCapitaPreview = useMemo(() => {
    const total = parseMoneyYuan(totalStr);
    const hc = Math.round(Number(headcountStr.trim()));
    if (total == null || total <= 0 || !Number.isFinite(hc) || hc <= 0) {
      return null;
    }
    const perCents = Math.round((total * 100) / hc);
    return formatCents(perCents);
  }, [totalStr, headcountStr]);

  const recentVenues = useMemo(() => venues.slice(0, 8), [venues]);

  const toggleCompanion = (uid: string) => {
    setCompanionIds((prev) =>
      prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid],
    );
  };

  const handleSubmit = async () => {
    if (saving) return;
    setSaving(true);
    try {
      await api.meals.saveOuting(meal.id, {
        venueName: venueName.trim(),
        category,
        total: totalStr.trim(),
        headcount: headcountStr.trim(),
        paid: paidStr.trim(),
        companions: companionIds,
      });
      toast.success(t('common.saved'));
      await onSaved();
      onClose();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : t('err.network');
      toast.error(msg);
    } finally {
      setSaving(false);
    }
  };

  const paidPlaceholder = totalStr.trim()
    ? `¥${totalStr.trim()} · ${t('outing.paidPh')}`
    : t('outing.paidPh');

  return (
    <DialogSheet
      open={open}
      onClose={onClose}
      title={
        <span className="inline-flex items-center gap-2">
          <StoreIcon size={18} className="text-role-out" />
          <span>{t('outing.formTitle')}</span>
        </span>
      }
      description={t('detail.outSub')}
      footer={
        <div className="flex items-center justify-end gap-2.5">
          <Button variant="secondary" disabled={saving} onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant="outing" loading={saving} onClick={handleSubmit}>
            {t('outing.save')}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {/* Venue name + autocomplete datalist + quick chips */}
        <div>
          <FieldLabel htmlFor="outing-venue">{t('outing.venue')}</FieldLabel>
          <Input
            id="outing-venue"
            list={datalistId}
            maxLength={30}
            value={venueName}
            placeholder={t('outing.venuePh')}
            onChange={(e) => setVenueName(e.target.value)}
            onKeyDown={(e) => {
              if (isEnterSubmit(e)) void handleSubmit();
            }}
          />
          {venues.length > 0 && (
            <datalist id={datalistId}>
              {venues.map((v) => (
                <option key={v} value={v} />
              ))}
            </datalist>
          )}
          {recentVenues.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {recentVenues.map((v) => {
                const selected = venueName.trim() === v;
                return (
                  <button
                    key={v}
                    type="button"
                    onClick={() => setVenueName(selected ? '' : v)}
                    className={cn(
                      'inline-flex min-h-[30px] cursor-pointer items-center rounded-full border px-2.5 text-xs font-medium',
                      'transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.96]',
                      selected
                        ? 'border-[var(--role-out-border)] bg-role-out-bg text-role-out font-semibold'
                        : 'border-hairline bg-surface text-ink-secondary hover:border-hairline-strong hover:text-ink',
                    )}
                  >
                    {v}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Outing Category Pills */}
        <div>
          <FieldLabel>{t('outing.category')}</FieldLabel>
          <div className="grid grid-cols-4 gap-2">
            {OUT_CATEGORIES.map((cat) => {
              const active = category === cat.key;
              return (
                <button
                  key={cat.key}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setCategory(active ? '' : cat.key)}
                  className={cn(
                    'flex min-h-[40px] cursor-pointer select-none items-center justify-center rounded-xl border text-xs font-semibold',
                    'transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.96]',
                    active
                      ? 'border-[var(--role-out-border)] bg-role-out-bg text-role-out'
                      : 'border-hairline bg-surface text-ink-secondary hover:border-hairline-strong hover:text-ink',
                  )}
                >
                  {t(cat.labelKey)}
                </button>
              );
            })}
          </div>
        </div>

        {/* Total + Headcount + Live Per-Capita Preview */}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <FieldLabel htmlFor="outing-total">{t('outing.total')}</FieldLabel>
            <div className="relative">
              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 font-mono text-sm font-semibold text-ink-muted">
                ¥
              </span>
              <Input
                id="outing-total"
                type="text"
                inputMode="decimal"
                placeholder="0"
                value={totalStr}
                onChange={(e) => setTotalStr(e.target.value)}
                className="pl-7 font-mono tabular-nums"
              />
            </div>
          </div>

          <div>
            <FieldLabel htmlFor="outing-headcount">
              {t('outing.headcount')}
            </FieldLabel>
            <Input
              id="outing-headcount"
              type="text"
              inputMode="numeric"
              placeholder="2"
              value={headcountStr}
              onChange={(e) => setHeadcountStr(e.target.value)}
              className="font-mono tabular-nums"
            />
          </div>
        </div>

        {perCapitaPreview && (
          <div className="flex items-center justify-between rounded-xl border border-[var(--role-out-border)] bg-role-out-bg/70 px-3.5 py-2 text-xs">
            <span className="font-medium text-role-out">{t('outing.label')}</span>
            <span className="font-mono font-bold tabular-nums text-role-out">
              {t('outing.per', { n: perCapitaPreview })}
            </span>
          </div>
        )}

        {/* Paid (Defaults to Total) */}
        <div>
          <FieldLabel htmlFor="outing-paid">{t('outing.paid')}</FieldLabel>
          <div className="relative">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 font-mono text-sm font-semibold text-ink-muted">
              ¥
            </span>
            <Input
              id="outing-paid"
              type="text"
              inputMode="decimal"
              placeholder={paidPlaceholder}
              value={paidStr}
              onChange={(e) => setPaidStr(e.target.value)}
              className="pl-7 font-mono tabular-nums"
            />
          </div>
        </div>

        {/* Family Companion Multi-Select Avatar Pills */}
        {members.length > 0 && (
          <div>
            <FieldLabel>{t('outing.companions')}</FieldLabel>
            <div className="flex flex-wrap gap-2">
              {members.map((member) => {
                const selected = companionIds.includes(member.id);
                return (
                  <button
                    key={member.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => toggleCompanion(member.id)}
                    className={cn(
                      'inline-flex min-h-[40px] cursor-pointer select-none items-center gap-2 rounded-full border ps-1.5 pe-3 text-xs font-semibold',
                      'transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.96]',
                      selected
                        ? 'border-[var(--role-out-border)] bg-role-out-bg text-role-out'
                        : 'border-hairline bg-surface text-ink-secondary hover:border-hairline-strong hover:text-ink',
                    )}
                  >
                    <Avatar
                      name={member.name}
                      avatarPath={member.avatarPath}
                      size="sm"
                    />
                    <span>{member.name}</span>
                    {selected && <CheckIcon size={13} strokeWidth={2.4} />}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </DialogSheet>
  );
}
