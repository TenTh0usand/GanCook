import React, { useEffect, useMemo, useRef, useState } from 'react';
import { PlusIcon, Trash2Icon, XIcon } from '@/components/icons';
import {
  Button,
  DialogSheet,
  FieldLabel,
  Input,
  Textarea,
  useToast,
} from '@/components/ui';
import { useOptionalFridge } from '@/context/FridgeContext';
import { useI18n } from '@/i18n';
import { NoteTypeSelect, noteGroup, type NoteType } from '@/kit/notes';
import { ApiError, api } from '@/lib/api';
import {
  compressImage,
  isUnsupportedContainerImage,
  tryTranscodeStillToJpeg,
} from '@/lib/compress-image';
import { cn, uploadUrl } from '@/lib/format';
import type {
  DishItem,
  JournalDetailResponse,
  JournalSection,
  MediaAsset,
} from '@/lib/types';

export const MAX_JOURNAL_DISHES = 50;

export interface JournalEditorSheetProps {
  open: boolean;
  section: JournalSection;
  today: string;
  editingDetail: JournalDetailResponse | null;
  availableDishes: readonly DishItem[];
  onClose: () => void;
  onSaved: (savedId: string, deleted?: boolean) => Promise<void> | void;
}

interface AttachedMedia {
  mediaId: string;
  caption: string;
  asset: MediaAsset;
}

export function JournalEditorSheet({
  open,
  section,
  today,
  editingDetail,
  availableDishes,
  onClose,
  onSaved,
}: JournalEditorSheetProps) {
  const { locale, t } = useI18n();
  const fridge = useOptionalFridge();
  const toast = useToast();
  const isEdit = editingDetail !== null;
  const activeSection: JournalSection = editingDetail?.journal.section ?? section;
  const isDining = activeSection === 'shijing';

  const [title, setTitle] = useState('');
  const [subtitle, setSubtitle] = useState('');
  const [visitedAt, setVisitedAt] = useState(today);
  const [venueName, setVenueName] = useState('');
  const [city, setCity] = useState('');
  const [cuisineCategory, setCuisineCategory] = useState('');
  const [scoreStr, setScoreStr] = useState('');
  const [costStr, setCostStr] = useState('');
  const [headcountStr, setHeadcountStr] = useState('');
  const [tags, setTags] = useState('');
  const [bodyMd, setBodyMd] = useState('');
  const [selectedDishIds, setSelectedDishIds] = useState<string[]>([]);
  const [dishSearch, setDishSearch] = useState('');
  const [noteType, setNoteType] = useState<NoteType | null>(null);
  const [attachedMedia, setAttachedMedia] = useState<AttachedMedia[]>([]);

  // Native file input refs driven by keyboard-focusable >=44px <button type="button"> triggers
  const quickFileInputRef = useRef<HTMLInputElement>(null);
  const coverFileInputRef = useRef<HTMLInputElement>(null);
  const videoFileInputRef = useRef<HTMLInputElement>(null);

  // Paired Live Photo staged files (cover + optional MOV/MP4)
  const [pendingCover, setPendingCover] = useState<File | null>(null);
  const [pendingVideo, setPendingVideo] = useState<File | null>(null);
  const [mediaInvalid, setMediaInvalid] = useState<'heic' | 'file' | null>(null);
  const [uploadingMedia, setUploadingMedia] = useState(false);

  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (editingDetail) {
      const j = editingDetail.journal;
      setTitle(j.title);
      setSubtitle(j.subtitle ?? '');
      setVisitedAt(j.visitedAt || today);
      setVenueName(j.venueName ?? '');
      setCity(j.city ?? '');
      setCuisineCategory(j.cuisineCategory ?? '');
      setScoreStr(
        j.scoreX10 != null ? String(Number((j.scoreX10 / 10).toFixed(1))) : '',
      );
      setCostStr(j.costCents != null ? (j.costCents / 100).toFixed(2) : '');
      setHeadcountStr(j.headcount != null ? String(j.headcount) : '');
      setTags(j.tags.join(' '));
      setBodyMd(j.bodyMd);
      setSelectedDishIds(editingDetail.dishes.map((d) => d.id));
      const existingGroup = noteGroup(j.noteType);
      setNoteType(existingGroup === 'unclassified' ? null : existingGroup);
      setAttachedMedia(
        editingDetail.media.map((m) => ({
          mediaId: m.mediaId,
          caption: m.caption ?? '',
          asset: m.media,
        })),
      );
    } else {
      setTitle('');
      setSubtitle('');
      setVisitedAt(today);
      setVenueName('');
      setCity('');
      setCuisineCategory('');
      setScoreStr('');
      setCostStr('');
      setHeadcountStr('');
      setTags('');
      setBodyMd('');
      setSelectedDishIds([]);
      setNoteType(null);
      setAttachedMedia([]);
    }
    setDishSearch('');
    setPendingCover(null);
    setPendingVideo(null);
    setMediaInvalid(null);
    setUploadingMedia(false);
    setSaving(false);
    setConfirmDelete(false);
    setDeleting(false);
  }, [open, editingDetail, today]);

  const heicErrorMessage =
    locale === 'en'
      ? 'HEIC/HEIF/AVIF originals are not supported directly. Please convert to JPG or PNG first.'
      : '暂不支持直接上传 HEIC/HEIF/AVIF 原图，请先转为 JPG/PNG 后再上传。';

  const handleUploadMedia = async (coverFile: File, videoFile: File | null) => {
    if (!coverFile.size) {
      setMediaInvalid('file');
      return;
    }
    setUploadingMedia(true);
    setMediaInvalid(null);
    try {
      let sourceCover = coverFile;
      if (isUnsupportedContainerImage(coverFile)) {
        const transcoded = await tryTranscodeStillToJpeg(coverFile);
        if (!transcoded) {
          setMediaInvalid('heic');
          toast.error(heicErrorMessage);
          return;
        }
        sourceCover = transcoded;
      }
      // compressImage automatically preserves Android Motion Photos & SVGs untouched
      const preparedCover = await compressImage(sourceCover, {
        maxSide: 2048,
        preset: 'photo',
      });
      const res = await api.media.upload({
        image: preparedCover,
        video: videoFile,
      });
      setAttachedMedia((prev) => [
        ...prev,
        { mediaId: res.media.id, caption: '', asset: res.media },
      ]);
      setPendingCover(null);
      setPendingVideo(null);
      setMediaInvalid(null);
      toast.success(
        res.media.kind === 'live_photo'
          ? locale === 'en'
            ? 'Live Photo uploaded'
            : '实况照片已上传'
          : locale === 'en'
            ? 'Photo uploaded'
            : '照片已上传',
      );
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : t('err.network'));
    } finally {
      setUploadingMedia(false);
    }
  };

  const handleQuickSingleUpload = async (files: File[]) => {
    if (files.length === 0) return;
    for (const file of files) {
      await handleUploadMedia(file, null);
    }
  };

  const handlePickPairCover = async (picked: File | null) => {
    if (!picked) {
      setPendingCover(null);
      return;
    }
    if (!picked.size) {
      setPendingCover(null);
      setMediaInvalid('file');
      return;
    }
    if (isUnsupportedContainerImage(picked)) {
      const transcoded = await tryTranscodeStillToJpeg(picked);
      if (!transcoded) {
        setPendingCover(null);
        setMediaInvalid('heic');
        toast.error(heicErrorMessage);
        return;
      }
      setPendingCover(transcoded);
      setMediaInvalid(null);
      return;
    }
    setPendingCover(picked);
    setMediaInvalid(null);
  };

  const toggleDishId = (id: string) => {
    setSelectedDishIds((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= MAX_JOURNAL_DISHES) {
        toast.error(
          locale === 'en'
            ? `At most ${MAX_JOURNAL_DISHES} dishes can be linked`
            : `最多关联 ${MAX_JOURNAL_DISHES} 道菜品`,
        );
        return prev;
      }
      return [...prev, id];
    });
  };

  const filteredDishes = useMemo(() => {
    const kw = dishSearch.trim().toLowerCase();
    if (!kw) return availableDishes;
    return availableDishes.filter(
      (d) =>
        d.name.toLowerCase().includes(kw) ||
        d.tags.some((tag) => tag.toLowerCase().includes(kw)),
    );
  }, [availableDishes, dishSearch]);

  const handleSave = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (saving || uploadingMedia || deleting) return;
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      toast.error(locale === 'en' ? 'Please enter a title' : '请填写标题');
      return;
    }
    if (!isDining && !isEdit && !noteType) {
      toast.error(locale === 'en' ? 'Please choose a note type' : '请选择手札类型');
      return;
    }
    if (!isDining && selectedDishIds.length > MAX_JOURNAL_DISHES) {
      toast.error(
        locale === 'en'
          ? `At most ${MAX_JOURNAL_DISHES} dishes can be linked`
          : `最多关联 ${MAX_JOURNAL_DISHES} 道菜品`,
      );
      return;
    }

    const trimmedScore = scoreStr.trim();
    const parsedScore = trimmedScore ? Number(trimmedScore) : NaN;
    const scoreX10 =
      isDining &&
      trimmedScore !== '' &&
      Number.isFinite(parsedScore) &&
      parsedScore >= 0.5 &&
      parsedScore <= 5
        ? Math.round(parsedScore * 10)
        : null;
    const parsedCost = costStr.trim() ? Number(costStr.trim()) : null;
    const parsedHead = headcountStr.trim() ? parseInt(headcountStr.trim(), 10) : null;
    const tagList = tags
      .split(/[\s,，、]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    const payload = {
      section: activeSection,
      ...(isDining ? {} : { noteType }),
      title: cleanTitle,
      subtitle: subtitle.trim() || null,
      bodyMd: bodyMd.trim() || cleanTitle,
      visitedAt: visitedAt || today,
      venueName: isDining ? venueName.trim() || null : null,
      city: isDining ? city.trim() || null : null,
      cuisineCategory: cuisineCategory.trim() || null,
      tags: tagList,
      scoreX10,
      costYuan:
        isDining && parsedCost !== null && Number.isFinite(parsedCost)
          ? parsedCost
          : null,
      headcount:
        isDining && parsedHead !== null && Number.isFinite(parsedHead) && parsedHead > 0
          ? parsedHead
          : null,
      coverMediaId: attachedMedia[0]?.mediaId ?? null,
      media: attachedMedia.map((m) => ({
        mediaId: m.mediaId,
        caption: m.caption.trim() || null,
      })),
      dishIds: !isDining ? selectedDishIds : [],
    };

    setSaving(true);
    try {
      const saved =
        isEdit && editingDetail
          ? await api.journals.update(editingDetail.journal.id, payload)
          : await api.journals.create(payload);
      toast.success(t('common.saved'));
      await onSaved(saved.journal.id, false);
      onClose();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : t('err.network'));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!editingDetail || deleting) return;
    setDeleting(true);
    try {
      await api.journals.delete(editingDetail.journal.id);
      toast.success(t('common.delete'));
      await onSaved(editingDetail.journal.id, true);
      onClose();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : t('err.network'));
    } finally {
      setDeleting(false);
    }
  };

  const busy = saving || uploadingMedia || deleting;
  const sheetTitle = isEdit
    ? locale === 'en'
      ? 'Edit entry'
      : '编辑文章'
    : isDining
      ? locale === 'en'
        ? 'New Royal Dining Entry'
        : '写一篇天子食经'
      : locale === 'en'
        ? 'New Kitchen Note'
        : '写一篇尚膳司手札';

  return (
    <DialogSheet
      open={open}
      onClose={onClose}
      size="lg"
      title={sheetTitle}
      dismissible={!busy}
      footer={
        <div className="flex items-center gap-2.5">
          <Button
            variant="secondary"
            onClick={onClose}
            disabled={busy}
            className="flex-1"
          >
            {t('common.cancel')}
          </Button>
          <Button
            variant="primary"
            loading={saving}
            disabled={uploadingMedia || deleting}
            onClick={() => void handleSave()}
            className="flex-[1.6]"
          >
            {isEdit ? t('common.save') : locale === 'en' ? 'Publish' : '发布'}
          </Button>
        </div>
      }
    >
      <form onSubmit={handleSave} className="space-y-4 pb-4">
        <div>
          <FieldLabel htmlFor="journal-title">
            {locale === 'en' ? 'Title' : '标题'}
          </FieldLabel>
          <Input
            id="journal-title"
            type="text"
            maxLength={80}
            required
            disabled={busy}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={
              isDining
                ? locale === 'en'
                  ? 'e.g. Winter crab noodles at Lao Jishi'
                  : '例如：冬夜再访老吉士，那一锅蟹粉粉皮'
                : locale === 'en'
                  ? 'e.g. Braised brisket heat-control notes'
                  : '例如：铸铁锅慢炖牛腩火候复盘'
            }
          />
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <FieldLabel htmlFor="journal-date">
              {isDining
                ? locale === 'en'
                  ? 'Visit date'
                  : '探访日期'
                : locale === 'en'
                  ? 'Date'
                  : '记录日期'}
            </FieldLabel>
            <Input
              id="journal-date"
              type="date"
              disabled={busy}
              value={visitedAt}
              onChange={(e) => setVisitedAt(e.target.value)}
              className="tabular-nums"
            />
          </div>
          <div>
            <FieldLabel htmlFor="journal-subtitle">
              {locale === 'en' ? 'Subtitle / summary' : '副标题 / 导语（选填）'}
            </FieldLabel>
            <Input
              id="journal-subtitle"
              type="text"
              maxLength={120}
              disabled={busy}
              value={subtitle}
              onChange={(e) => setSubtitle(e.target.value)}
              placeholder={locale === 'en' ? 'One-line takeaway' : '一句简短印象'}
            />
          </div>
        </div>

        {isDining && (
          <>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <FieldLabel htmlFor="journal-venue">
                  {locale === 'en' ? 'Venue / Restaurant' : '店铺名称'}
                </FieldLabel>
                <Input
                  id="journal-venue"
                  type="text"
                  maxLength={60}
                  disabled={busy}
                  value={venueName}
                  onChange={(e) => setVenueName(e.target.value)}
                  placeholder={locale === 'en' ? 'e.g. Bridge Noodle' : '同店可多次写'}
                />
              </div>
              <div>
                <FieldLabel htmlFor="journal-city">
                  {locale === 'en' ? 'City' : '城市'}
                </FieldLabel>
                <Input
                  id="journal-city"
                  type="text"
                  maxLength={30}
                  disabled={busy}
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  placeholder={locale === 'en' ? 'Shanghai' : '如：上海、深圳'}
                />
              </div>
              <div>
                <FieldLabel htmlFor="journal-cuisine">
                  {locale === 'en' ? 'Cuisine category' : '美食品类'}
                </FieldLabel>
                <Input
                  id="journal-cuisine"
                  type="text"
                  maxLength={30}
                  disabled={busy}
                  value={cuisineCategory}
                  onChange={(e) => setCuisineCategory(e.target.value)}
                  placeholder={locale === 'en' ? 'Noodles / Hotpot' : '如：本帮菜、火锅'}
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div>
                <FieldLabel htmlFor="journal-score">
                  {locale === 'en' ? 'Rating (0.5–5)' : '评分 (0.5–5)'}
                </FieldLabel>
                <Input
                  id="journal-score"
                  type="number"
                  min={0.5}
                  max={5}
                  step={0.1}
                  disabled={busy}
                  value={scoreStr}
                  placeholder={locale === 'en' ? 'Optional' : '选填'}
                  onChange={(e) => setScoreStr(e.target.value)}
                />
              </div>
              <div>
                <FieldLabel htmlFor="journal-cost">
                  {locale === 'en' ? 'Total (¥)' : '总消费 (元)'}
                </FieldLabel>
                <Input
                  id="journal-cost"
                  type="number"
                  min={0}
                  step={0.5}
                  disabled={busy}
                  value={costStr}
                  onChange={(e) => setCostStr(e.target.value)}
                  placeholder="268"
                />
              </div>
              <div>
                <FieldLabel htmlFor="journal-headcount">
                  {locale === 'en' ? 'Diners' : '人数'}
                </FieldLabel>
                <Input
                  id="journal-headcount"
                  type="number"
                  min={1}
                  max={50}
                  disabled={busy}
                  value={headcountStr}
                  onChange={(e) => setHeadcountStr(e.target.value)}
                  placeholder="2"
                />
              </div>
            </div>
          </>
        )}

        {!isDining && (
          <div data-journal-note-type="true">
            <NoteTypeSelect
              value={noteType}
              onChange={setNoteType}
              required={!isEdit}
              disabled={busy}
            />
          </div>
        )}

        {!isDining && availableDishes.length > 0 && (
          <div className="space-y-2">
            <div className="flex items-baseline justify-between gap-2">
              <FieldLabel htmlFor="journal-dish-search" className="mb-0">
                {locale === 'en'
                  ? 'Linked dishes (optional)'
                  : '关联菜谱（选填，可多选）'}
              </FieldLabel>
              <span
                data-journal-dish-count="true"
                className={cn(
                  'text-[12px] font-medium tabular-nums',
                  selectedDishIds.length >= MAX_JOURNAL_DISHES
                    ? 'text-danger'
                    : selectedDishIds.length > 0
                      ? 'text-brand-text'
                      : 'text-ink-muted',
                )}
              >
                {locale === 'en'
                  ? `${selectedDishIds.length} / ${MAX_JOURNAL_DISHES} selected`
                  : `已选 ${selectedDishIds.length} / ${MAX_JOURNAL_DISHES} 道`}
              </span>
            </div>
            {selectedDishIds.length >= MAX_JOURNAL_DISHES && (
              <p className="text-[12px] text-danger">
                {locale === 'en'
                  ? `Reached the limit of ${MAX_JOURNAL_DISHES} linked dishes. Deselect one to choose another.`
                  : `已达到最多关联 ${MAX_JOURNAL_DISHES} 道菜品的上限，取消勾选已有菜品后可继续选择。`}
              </p>
            )}
            <Input
              id="journal-dish-search"
              type="search"
              disabled={busy}
              value={dishSearch}
              onChange={(e) => setDishSearch(e.target.value)}
              placeholder={
                locale === 'en'
                  ? `Search all ${availableDishes.length} dishes…`
                  : `搜索全部 ${availableDishes.length} 道菜品…`
              }
            />
            <div className="flex max-h-44 flex-wrap gap-1.5 overflow-y-auto py-1">
              {filteredDishes.map((d) => {
                const active = selectedDishIds.includes(d.id);
                const limitReached = !active && selectedDishIds.length >= MAX_JOURNAL_DISHES;
                return (
                  <button
                    key={d.id}
                    type="button"
                    data-journal-dish-chip={d.id}
                    aria-pressed={active}
                    disabled={busy || limitReached}
                    onClick={() => toggleDishId(d.id)}
                    className={cn(
                      'group/dchip inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-full px-3.5 text-[13px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-45',
                      'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)]',
                      active
                        ? 'bg-action text-action-fg'
                        : 'bg-surface-muted text-ink hover:bg-surface-hover',
                    )}
                  >
                    <span
                      data-press-inner="true"
                      className="inline-flex items-center transition-[transform,scale] duration-100 ease-[var(--ease-out)] group-active/dchip:scale-[0.95] motion-reduce:transition-none motion-reduce:group-active/dchip:scale-100"
                    >
                      {d.name}
                    </span>
                  </button>
                );
              })}
              {filteredDishes.length === 0 && (
                <span className="py-2 text-[12.5px] text-ink-muted">
                  {locale === 'en' ? 'No matching dishes' : '没有匹配的菜品'}
                </span>
              )}
            </div>
          </div>
        )}

        <div>
          <FieldLabel htmlFor="journal-body">
            {locale === 'en' ? 'Story / Notes (Markdown)' : '正文（支持 Markdown 分节与列表）'}
          </FieldLabel>
          <Textarea
            id="journal-body"
            rows={6}
            disabled={busy}
            value={bodyMd}
            onChange={(e) => setBodyMd(e.target.value)}
            placeholder={
              locale === 'en'
                ? '## Highlights\nWrite tasting notes, cooking adjustments, or memories…'
                : '## 亮点与细节\n写下这道菜或这顿探店的真实感受、火候复盘…'
            }
          />
        </div>

        {/* Media & Live Photo Uploader (native focusable >=44px button triggers) */}
        <div className="space-y-3 border-t border-hairline pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <FieldLabel className="mb-0">
              {locale === 'en'
                ? 'Photos & Live Photos'
                : '配图与实况照片（支持静态图 / Android 实况原图 / 图+MOV配对）'}
            </FieldLabel>
            <input
              ref={quickFileInputRef}
              type="file"
              hidden
              tabIndex={-1}
              aria-hidden="true"
              multiple
              disabled={busy}
              accept="image/jpeg,image/png,image/webp,image/gif,image/bmp"
              onChange={(e) => {
                const files = Array.from(e.currentTarget.files ?? []);
                e.currentTarget.value = '';
                if (files.length) void handleQuickSingleUpload(files);
              }}
            />
            <div className="flex flex-wrap items-center gap-2">
              {fridge && (
                <button
                  type="button"
                  data-journal-upload-guide="true"
                  onClick={fridge.openGuide}
                  className="inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-full border border-hairline bg-surface px-3 text-[13px] font-medium text-ink-secondary transition-colors hover:border-hairline-strong hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)]"
                >
                  {locale === 'en' ? 'Upload guide' : '上传指南'}
                </button>
              )}
              <button
                type="button"
                data-journal-add-photo="true"
                disabled={busy}
                onClick={() => quickFileInputRef.current?.click()}
                className="group/jadd inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-full bg-surface-muted px-3.5 text-[13px] font-semibold text-ink transition-colors hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)]"
              >
                <span
                  data-press-inner="true"
                  className="inline-flex items-center gap-1.5 transition-[transform,scale] duration-100 ease-[var(--ease-out)] group-active/jadd:scale-[0.95] motion-reduce:transition-none motion-reduce:group-active/jadd:scale-100"
                >
                  <PlusIcon size={15} />
                  <span>
                    {locale === 'en' ? 'Add photo / Motion Photo' : '上传照片 / 实况原图'}
                  </span>
                </span>
              </button>
            </div>
          </div>

          {/* Paired Live Photo (Cover + MOV/MP4) */}
          <div className="flex flex-wrap items-center gap-2 rounded-[14px] bg-surface-muted/70 p-3 text-[12.5px]">
            <input
              ref={coverFileInputRef}
              type="file"
              hidden
              tabIndex={-1}
              aria-hidden="true"
              disabled={busy}
              accept="image/jpeg,image/png,image/webp,image/gif,image/bmp"
              onChange={(e) => {
                const picked = e.currentTarget.files?.[0] ?? null;
                e.currentTarget.value = '';
                void handlePickPairCover(picked);
              }}
            />
            <button
              type="button"
              data-journal-pick-cover="true"
              disabled={busy}
              onClick={() => coverFileInputRef.current?.click()}
              className="group/jcov inline-flex min-h-[44px] min-w-[44px] max-w-full cursor-pointer items-center justify-center rounded-lg border border-hairline bg-surface px-3 font-medium text-ink transition-colors hover:border-hairline-strong disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)]"
            >
              <span
                data-press-inner="true"
                className="truncate transition-[transform,scale] duration-100 ease-[var(--ease-out)] group-active/jcov:scale-[0.96] motion-reduce:transition-none motion-reduce:group-active/jcov:scale-100"
              >
                {pendingCover
                  ? pendingCover.name
                  : locale === 'en'
                    ? '1. Pick cover image'
                    : '1. 选封面图'}
              </span>
            </button>

            <input
              ref={videoFileInputRef}
              type="file"
              hidden
              tabIndex={-1}
              aria-hidden="true"
              disabled={busy}
              accept="video/mp4,video/quicktime,.mov,.mp4"
              onChange={(e) => {
                setPendingVideo(e.currentTarget.files?.[0] ?? null);
                e.currentTarget.value = '';
              }}
            />
            <button
              type="button"
              data-journal-pick-video="true"
              disabled={busy}
              onClick={() => videoFileInputRef.current?.click()}
              className="group/jvid inline-flex min-h-[44px] min-w-[44px] max-w-full cursor-pointer items-center justify-center rounded-lg border border-hairline bg-surface px-3 font-medium text-ink transition-colors hover:border-hairline-strong disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)]"
            >
              <span
                data-press-inner="true"
                className="truncate transition-[transform,scale] duration-100 ease-[var(--ease-out)] group-active/jvid:scale-[0.96] motion-reduce:transition-none motion-reduce:group-active/jvid:scale-100"
              >
                {pendingVideo
                  ? pendingVideo.name
                  : locale === 'en'
                    ? '2. Pick MOV / MP4'
                    : '2. 选 MOV / MP4 实况视频'}
              </span>
            </button>

            <Button
              variant="secondary"
              size="md"
              data-journal-upload-live="true"
              loading={uploadingMedia}
              disabled={!pendingCover || busy}
              onClick={() =>
                pendingCover && void handleUploadMedia(pendingCover, pendingVideo)
              }
            >
              {locale === 'en' ? 'Upload Live Photo' : '配对上传实况'}
            </Button>
          </div>

          {mediaInvalid && (
            <p
              role="alert"
              data-invalid-kind={mediaInvalid}
              className="text-[13px] font-medium text-danger"
            >
              {mediaInvalid === 'heic'
                ? heicErrorMessage
                : locale === 'en'
                  ? 'Choose a non-empty JPG, PNG, WebP, GIF or BMP image.'
                  : '请选择非空的 JPG、PNG、WebP、GIF 或 BMP 图片。'}
            </p>
          )}

          {attachedMedia.length > 0 && (
            <ul className="space-y-2">
              {attachedMedia.map((item, idx) => (
                <li
                  key={item.mediaId}
                  className="flex items-center gap-2.5 rounded-[14px] border border-hairline bg-surface p-2"
                >
                  <div className="relative size-14 shrink-0 overflow-hidden rounded-[10px] bg-surface-muted">
                    <img
                      src={uploadUrl(item.asset.thumbPath) ?? uploadUrl(item.asset.imagePath) ?? ''}
                      alt=""
                      className="size-full object-cover"
                    />
                    {item.asset.kind === 'live_photo' && (
                      <span className="absolute left-1 top-1 rounded bg-black/65 px-1 text-[9px] font-bold text-white">
                        LIVE
                      </span>
                    )}
                  </div>
                  <Input
                    type="text"
                    value={item.caption}
                    disabled={busy}
                    onChange={(e) => {
                      const val = e.target.value;
                      setAttachedMedia((prev) =>
                        prev.map((m, i) => (i === idx ? { ...m, caption: val } : m)),
                      );
                    }}
                    placeholder={
                      locale === 'en' ? 'Photo caption (optional)' : '图片说明（选填）'
                    }
                    className="min-w-0 flex-1 text-[13px]"
                  />
                  <button
                    type="button"
                    aria-label={t('common.delete')}
                    disabled={busy}
                    onClick={() =>
                      setAttachedMedia((prev) => prev.filter((_, i) => i !== idx))
                    }
                    className="inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full text-ink-muted hover:bg-danger-bg hover:text-danger"
                  >
                    <XIcon size={16} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div>
          <FieldLabel htmlFor="journal-tags">
            {locale === 'en' ? 'Tags (space separated)' : '标签（空格分隔，选填）'}
          </FieldLabel>
          <Input
            id="journal-tags"
            type="text"
            disabled={busy}
            value={tags}
            onChange={(e) => setTags(e.target.value)}
            placeholder={locale === 'en' ? 'winter noodles' : '如：二刷 冬天 下饭'}
          />
        </div>

        {isEdit && editingDetail?.journal.canDelete && (
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-hairline pt-4">
            {!confirmDelete ? (
              <Button
                variant="danger"
                size="md"
                disabled={busy}
                leadingIcon={<Trash2Icon size={15} />}
                onClick={() => setConfirmDelete(true)}
              >
                {t('common.delete')}
              </Button>
            ) : (
              <>
                <span className="text-[13px] font-medium text-danger">
                  {locale === 'en' ? 'Delete this entry?' : '确定删除这篇文章？'}
                </span>
                <Button
                  variant="secondary"
                  size="md"
                  disabled={deleting}
                  onClick={() => setConfirmDelete(false)}
                >
                  {t('common.cancel')}
                </Button>
                <Button
                  variant="danger"
                  size="md"
                  loading={deleting}
                  onClick={() => void handleDelete()}
                >
                  {t('common.confirm')}
                </Button>
              </>
            )}
          </div>
        )}
      </form>
    </DialogSheet>
  );
}
