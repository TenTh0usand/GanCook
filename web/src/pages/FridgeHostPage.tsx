import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { PageHeader } from '@/components/AppShell';
import { PlusIcon, XIcon } from '@/components/icons';
import {
  Button,
  DialogSheet,
  FieldLabel,
  Input,
  Skeleton,
  useToast,
} from '@/components/ui';
import { useApp } from '@/context/AppContext';
import { classifyPurchase, useFridge } from '@/context/FridgeContext';
import {
  FridgeFood,
  FridgePage,
  prepRoutes,
  stickerKeys,
  stickerName,
  zoneKeys,
  zones,
  type FridgeCategory,
  type FridgeZone,
  type StickerKey,
} from '@/kit/fridge';
import { SectionNav } from '@/kit/menu';
import { ApiError } from '@/lib/api';
import {
  compressImage,
  isUnsupportedContainerImage,
  tryTranscodeStillToJpeg,
} from '@/lib/compress-image';
import { cn } from '@/lib/format';

const CATEGORY_OPTIONS: ReadonlyArray<{
  value: FridgeCategory;
  zh: string;
  en: string;
}> = [
  { value: 'vegetable', zh: '蔬菜', en: 'Vegetables' },
  { value: 'meat', zh: '肉类', en: 'Meat' },
  { value: 'seafood', zh: '海鲜', en: 'Seafood' },
  { value: 'fruit', zh: '水果', en: 'Fruit' },
  { value: 'dairy_egg', zh: '蛋奶', en: 'Dairy & eggs' },
  { value: 'drink', zh: '饮品', en: 'Drinks' },
  { value: 'condiment', zh: '调味', en: 'Condiments' },
  { value: 'cooked', zh: '熟食', en: 'Cooked' },
  { value: 'other', zh: '其他', en: 'Other' },
];

export default function FridgeHostPage() {
  const navigate = useNavigate();
  const { today } = useApp();
  const toast = useToast();
  const {
    session,
    items,
    loading,
    error,
    mode,
    setMode,
    view,
    setView,
    assetMode,
    setAssetMode,
    appearance,
    openGuide,
    refresh,
    mutate,
    addItem,
  } = useFridge();

  const en = appearance.locale === 'en';

  // Ensure fresh inventory whenever user enters /prep/fridge, and elevate global toasts above the sticky focus dock
  useEffect(() => {
    void refresh();
    const root = document.documentElement;
    root.style.setProperty('--toast-extra-b', '84px');
    return () => {
      root.style.removeProperty('--toast-extra-b');
    };
  }, [refresh]);

  // Add item modal state
  const [addOpen, setAddOpen] = useState(false);
  const [name, setName] = useState('');
  const [category, setCategory] = useState<FridgeCategory>('vegetable');
  const [zone, setZone] = useState<FridgeZone>('chilled');
  const [quantity, setQuantity] = useState('1 份');
  const [expiresAt, setExpiresAt] = useState('');
  const [note, setNote] = useState('');
  const [stickerKey, setStickerKey] = useState<StickerKey | ''>('');
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [userTouchedMeta, setUserTouchedMeta] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    return () => {
      if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
    };
  }, [photoPreviewUrl]);

  const resetAddForm = () => {
    setName('');
    setCategory('vegetable');
    setZone('chilled');
    setQuantity('1 份');
    setExpiresAt('');
    setNote('');
    setStickerKey('');
    if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
    setPhotoPreviewUrl(null);
    setPhotoFile(null);
    setPhotoError(null);
    setUserTouchedMeta(false);
    setSaving(false);
  };

  const openAddSheet = () => {
    resetAddForm();
    setAddOpen(true);
  };

  const handleNameChange = (val: string) => {
    setName(val);
    if (!userTouchedMeta && val.trim().length > 0) {
      const guessed = classifyPurchase(val.trim(), today);
      setCategory(guessed.category);
      setZone(guessed.zone);
    }
  };

  const handlePickPhoto = async (picked: File | null) => {
    setPhotoError(null);
    if (!picked) {
      if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
      setPhotoPreviewUrl(null);
      setPhotoFile(null);
      return;
    }
    if (!picked.size) {
      setPhotoError(
        en
          ? 'Please choose a non-empty image file.'
          : '请选择非空的图片文件。',
      );
      return;
    }
    let readyFile = picked;
    if (isUnsupportedContainerImage(picked)) {
      const transcoded = await tryTranscodeStillToJpeg(picked);
      if (!transcoded) {
        setPhotoError(
          en
            ? 'HEIC/HEIF/AVIF originals are not supported directly. Please convert to JPG or PNG first.'
            : '暂不支持直接上传 HEIC/HEIF/AVIF 原图，请先转为 JPG/PNG 后再上传。',
        );
        return;
      }
      readyFile = transcoded;
    }
    if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
    setPhotoFile(readyFile);
    setPhotoPreviewUrl(URL.createObjectURL(readyFile));
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || saving) return;
    setSaving(true);
    try {
      let preparedImage: File | null = null;
      if (photoFile) {
        preparedImage = await compressImage(photoFile, {
          maxSide: 1280,
          maxBytes: 2 * 1024 * 1024,
          preset: 'dish',
          preserveMotionPhoto: false,
        });
      }
      await addItem({
        name: trimmed,
        category,
        zone,
        quantity: quantity.trim() || '1 份',
        boughtAt: today,
        expiresAt: expiresAt.trim() || undefined,
        note: note.trim() || undefined,
        stickerKey: stickerKey || undefined,
        source: preparedImage ? 'photo' : 'manual',
        image: preparedImage,
      });
      toast.success(en ? 'Added to fridge' : '已放入冰箱');
      setAddOpen(false);
    } catch (err) {
      toast.error(
        err instanceof ApiError
          ? err.message
          : en
            ? 'Failed to save item'
            : '保存失败，请重试',
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="pb-6 [--fk-bottom:92px] lg:[--fk-bottom:16px]"
      data-fridge-host-page="true"
    >
      <div className="mb-3 lg:hidden">
        <SectionNav
          section="prep"
          variant="inline"
          value="fridge"
          onChange={(next) =>
            navigate(next === 'fridge' ? prepRoutes.fridge : prepRoutes.prep)
          }
        />
      </div>

      <PageHeader
        title={en ? 'My fridge' : '我的冰箱'}
        subtitle={
          mode === 'cold_storage'
            ? en
              ? 'Cold storage view'
              : '工业冷库模式'
            : en
              ? 'Family kitchen stock'
              : '家庭冰箱库存'
        }
        right={
          <Button
            variant="primary"
            size="md"
            data-fridge-add-btn="true"
            leadingIcon={<PlusIcon size={17} strokeWidth={2.2} />}
            onClick={openAddSheet}
          >
            {en ? 'Add item' : '新增食材'}
          </Button>
        }
      />

      {loading && items.length === 0 ? (
        <div className="space-y-4">
          <Skeleton className="h-[52px] w-full rounded-[18px]" />
          <Skeleton className="h-[420px] w-full rounded-[32px]" />
        </div>
      ) : error && items.length === 0 ? (
        <div className="py-12 text-center">
          <p className="text-[15px] text-ink-muted">{error}</p>
          <div className="mt-4">
            <Button variant="secondary" size="sm" onClick={() => void refresh()}>
              {en ? 'Retry' : '重试'}
            </Button>
          </div>
        </div>
      ) : (
        <FridgePage
          {...appearance}
          items={items}
          session={session}
          onMutate={mutate}
          mode={mode}
          onModeChange={setMode}
          view={view}
          onViewChange={setView}
          onAssetModeChange={setAssetMode}
          onGuide={openGuide}
        />
      )}

      {/* Manual Add Fridge Item + Photo / 40 HD Sticker Picker Modal */}
      <DialogSheet
        open={addOpen}
        onClose={() => !saving && setAddOpen(false)}
        title={en ? 'Add to fridge' : '新增冰箱食材'}
        description={
          en
            ? 'Upload a photo/cutout or choose an HD sticker. Expiry auto-estimates if left blank.'
            : '支持上传实拍/抠图或选用系统高清贴图；留空到期日将按品类和分区自动推算。'
        }
        size="lg"
        footer={
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              data-fridge-modal-guide="true"
              onClick={openGuide}
              className="inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-full px-3 text-[13px] font-medium text-ink-muted transition-colors hover:bg-surface-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-[var(--border-focus)]"
            >
              {en ? 'Upload guide' : '拍照与上传指南'}
            </button>
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                disabled={saving}
                onClick={() => setAddOpen(false)}
              >
                {en ? 'Cancel' : '取消'}
              </Button>
              <Button
                variant="primary"
                loading={saving}
                disabled={!name.trim()}
                data-fridge-add-submit="true"
                onClick={(e) => void handleCreateSubmit(e)}
              >
                {en ? 'Save' : '放入冰箱'}
              </Button>
            </div>
          </div>
        }
      >
        <form onSubmit={handleCreateSubmit} className="space-y-4 pb-2">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <FieldLabel htmlFor="fridge-add-name">
                {en ? 'Ingredient name' : '食材名称'}
              </FieldLabel>
              <Input
                id="fridge-add-name"
                maxLength={80}
                required
                disabled={saving}
                value={name}
                onChange={(e) => handleNameChange(e.target.value)}
                placeholder={en ? 'e.g. Broccoli, Beef' : '例如：西兰花、牛排、鲜牛奶'}
              />
            </div>
            <div>
              <FieldLabel htmlFor="fridge-add-qty">
                {en ? 'Quantity' : '数量 / 规格'}
              </FieldLabel>
              <Input
                id="fridge-add-qty"
                maxLength={40}
                disabled={saving}
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                placeholder={en ? 'e.g. 500g / 2 bunches' : '如：2 把、500g、1 盒'}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <FieldLabel htmlFor="fridge-add-category">
                {en ? 'Category' : '品类'}
              </FieldLabel>
              <select
                id="fridge-add-category"
                disabled={saving}
                value={category}
                onChange={(e) => {
                  setUserTouchedMeta(true);
                  setCategory(e.target.value as FridgeCategory);
                }}
                className="min-h-[44px] w-full rounded-[14px] border border-[var(--border-input)] bg-surface-muted px-3 text-[15px] text-ink outline-none focus-visible:border-[var(--border-focus)]"
              >
                {CATEGORY_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {en ? opt.en : opt.zh}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <FieldLabel htmlFor="fridge-add-zone">
                {en ? 'Zone' : '存放分区'}
              </FieldLabel>
              <select
                id="fridge-add-zone"
                disabled={saving}
                value={zone}
                onChange={(e) => {
                  setUserTouchedMeta(true);
                  setZone(e.target.value as FridgeZone);
                }}
                className="min-h-[44px] w-full rounded-[14px] border border-[var(--border-input)] bg-surface-muted px-3 text-[15px] text-ink outline-none focus-visible:border-[var(--border-focus)]"
              >
                {zoneKeys.map((z) => (
                  <option key={z} value={z}>
                    {zones[z][en ? 1 : 0]}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <FieldLabel htmlFor="fridge-add-expires">
                {en ? 'Expires (optional)' : '到期日（留空自动推算）'}
              </FieldLabel>
              <Input
                id="fridge-add-expires"
                type="date"
                disabled={saving}
                value={expiresAt}
                onChange={(e) => setExpiresAt(e.target.value)}
                className="tabular-nums"
              />
            </div>
          </div>

          <div>
            <FieldLabel htmlFor="fridge-add-note">
              {en ? 'Note (optional)' : '备注（选填）'}
            </FieldLabel>
            <Input
              id="fridge-add-note"
              maxLength={300}
              disabled={saving}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={en ? 'Storage tip or origin' : '如：已焯水、山姆采购'}
            />
          </div>

          {/* Single Photo / Cutout Upload (Zero-Request HEIC/HEIF/AVIF Guard) */}
          <div className="space-y-2 border-t border-hairline pt-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <FieldLabel className="mb-0">
                {en ? 'Ingredient photo (optional)' : '食材实拍 / 抠图（选填）'}
              </FieldLabel>
              <input
                ref={fileInputRef}
                type="file"
                hidden
                tabIndex={-1}
                aria-hidden="true"
                data-fridge-photo-input="true"
                disabled={saving}
                accept="image/jpeg,image/png,image/webp,image/gif,image/bmp"
                onChange={(e) => {
                  const f = e.currentTarget.files?.[0] ?? null;
                  e.currentTarget.value = '';
                  void handlePickPhoto(f);
                }}
              />
              <button
                type="button"
                data-fridge-pick-photo="true"
                disabled={saving}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-full bg-surface-muted px-3.5 text-[13px] font-semibold text-ink transition-colors hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-[var(--border-focus)]"
              >
                {photoFile
                  ? en
                    ? 'Replace photo'
                    : '更换图片'
                  : en
                    ? 'Choose photo'
                    : '选择图片'}
              </button>
            </div>

            {photoPreviewUrl && (
              <div className="flex items-center gap-3 rounded-[14px] bg-surface-muted/70 p-2.5">
                <img
                  src={photoPreviewUrl}
                  alt=""
                  className="size-14 rounded-[12px] bg-surface object-contain p-1"
                />
                <span className="min-w-0 flex-1 truncate text-[13px] text-ink">
                  {photoFile?.name}
                </span>
                <button
                  type="button"
                  aria-label={en ? 'Remove photo' : '移除图片'}
                  onClick={() => void handlePickPhoto(null)}
                  className="inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full text-ink-muted hover:bg-surface-hover hover:text-ink"
                >
                  <XIcon size={16} />
                </button>
              </div>
            )}

            {photoError && (
              <p
                role="alert"
                data-fridge-photo-error="true"
                className="text-[13px] font-medium text-danger"
              >
                {photoError}
              </p>
            )}
          </div>

          {/* Built-in 40 HD Sticker Picker (optional override) */}
          <div className="space-y-2 border-t border-hairline pt-3">
            <div className="flex items-center justify-between gap-2">
              <FieldLabel className="mb-0">
                {en ? 'HD sticker (optional)' : '系统高清贴图（选填，不选则按菜名自动匹配）'}
              </FieldLabel>
              {stickerKey && (
                <button
                  type="button"
                  onClick={() => setStickerKey('')}
                  className="inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center px-2 text-[12px] text-ink-muted hover:text-ink"
                >
                  {en ? 'Auto' : '恢复自动'}
                </button>
              )}
            </div>
            <div
              className="grid max-h-[180px] grid-cols-5 gap-1.5 overflow-y-auto rounded-[16px] bg-surface-muted/60 p-2 sm:grid-cols-8"
              data-fridge-sticker-picker="true"
            >
              {stickerKeys.map((key) => {
                const selected = stickerKey === key;
                const label = stickerName(key);
                return (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={selected}
                    title={label}
                    data-sticker-option={key}
                    onClick={() => setStickerKey(selected ? '' : key)}
                    className={cn(
                      'flex min-h-[54px] flex-col items-center justify-center gap-0.5 rounded-[12px] p-1 text-[11px] transition-colors',
                      selected
                        ? 'bg-brand-wash text-brand-text ring-2 ring-[var(--brand-solid)]'
                        : 'bg-surface/80 text-ink-muted hover:bg-surface hover:text-ink',
                    )}
                  >
                    <span className="size-8">
                      <FridgeFood
                        item={{ name: label, category: 'other', stickerKey: key }}
                        assetMode="sticker_only"
                      />
                    </span>
                    <span className="w-full truncate text-center leading-tight">
                      {label}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </form>
      </DialogSheet>
    </div>
  );
}
