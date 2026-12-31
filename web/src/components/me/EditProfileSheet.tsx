import React, { useEffect, useState } from 'react';
import {
  Avatar,
  Button,
  DialogSheet,
  FieldLabel,
  Input,
  PhotoPickerPair,
  isEnterSubmit,
  useToast,
} from '@/components/ui';
import { useI18n } from '@/i18n';
import { ApiError, api } from '@/lib/api';
import {
  compressImage,
  isUnsupportedContainerImage,
  tryTranscodeStillToJpeg,
} from '@/lib/compress-image';
import type { UserSummary } from '@/lib/types';

export interface EditProfileSheetProps {
  open: boolean;
  onClose: () => void;
  user: UserSummary;
  onUpdated: (user: UserSummary) => void;
}

/**
 * Center-crops an image file to a crisp 1:1 square on canvas and compresses to <= 2MB.
 */
async function cropSquareAvatar(file: File): Promise<File> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('DECODE_FAILED'));
      el.src = url;
    });

    const sw = img.naturalWidth || img.width;
    const sh = img.naturalHeight || img.height;
    if (!sw || !sh) {
      return compressImage(file, {
        preset: 'avatar',
        maxSide: 1024,
        maxBytes: 2 * 1024 * 1024,
        preserveMotionPhoto: false,
      });
    }

    const side = Math.min(sw, sh);
    const sx = Math.floor((sw - side) / 2);
    const sy = Math.floor((sh - side) / 2);
    const outSide = Math.min(side, 1024);

    const canvas = document.createElement('canvas');
    canvas.width = outSide;
    canvas.height = outSide;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return compressImage(file, {
        preset: 'avatar',
        maxSide: 1024,
        maxBytes: 2 * 1024 * 1024,
        preserveMotionPhoto: false,
      });
    }

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, sx, sy, side, side, 0, 0, outSide, outSide);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/webp', 0.88),
    );
    if (!blob) {
      return compressImage(file, {
        preset: 'avatar',
        maxSide: 1024,
        maxBytes: 2 * 1024 * 1024,
        preserveMotionPhoto: false,
      });
    }

    const croppedFile = new File([blob], 'avatar.webp', {
      type: blob.type || 'image/webp',
      lastModified: Date.now(),
    });
    return compressImage(croppedFile, {
      preset: 'avatar',
      maxSide: 1024,
      maxBytes: 2 * 1024 * 1024,
      preserveMotionPhoto: false,
    });
  } catch {
    return compressImage(file, {
      preset: 'avatar',
      maxSide: 1024,
      maxBytes: 2 * 1024 * 1024,
      preserveMotionPhoto: false,
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function EditProfileSheet({
  open,
  onClose,
  user,
  onUpdated,
}: EditProfileSheetProps) {
  const { locale, t } = useI18n();
  const toast = useToast();

  const [name, setName] = useState(user.name);
  const [nameErr, setNameErr] = useState<string | null>(null);
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [processing, setProcessing] = useState(false);
  const [saving, setSaving] = useState(false);

  // Reset form when opened
  useEffect(() => {
    if (!open) return;
    setName(user.name);
    setNameErr(null);
    setAvatarFile(null);
    setPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
  }, [open, user.name]);

  // Revoke object URL on unmount / change
  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const handlePickFiles = async (files: File[]) => {
    const first = files[0];
    if (!first) return;
    setProcessing(true);
    try {
      let source = first;
      if (isUnsupportedContainerImage(first)) {
        const transcoded = await tryTranscodeStillToJpeg(first);
        if (!transcoded) {
          toast.error(
            locale === 'en'
              ? 'HEIC/HEIF/AVIF originals are not supported directly. Please convert to JPG or PNG first.'
              : '暂不支持直接上传 HEIC/HEIF/AVIF 原图，请先转为 JPG/PNG 后再上传。',
          );
          return;
        }
        source = transcoded;
      }
      const cropped = await cropSquareAvatar(source);
      const nextUrl = URL.createObjectURL(cropped);
      setPreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return nextUrl;
      });
      setAvatarFile(cropped);
    } catch {
      toast.error(t('photo.err.BAD_FILE'));
    } finally {
      setProcessing(false);
    }
  };

  const handleSave = async () => {
    const trimmed = name.trim();
    if (!trimmed) {
      setNameErr(t('err.nameRequired'));
      return;
    }
    if (Array.from(trimmed).length > 12) {
      setNameErr(t('err.nameTooLong'));
      return;
    }

    setSaving(true);
    setNameErr(null);
    try {
      const { user: updated } = await api.me.updateProfile({
        name: trimmed,
        avatar: avatarFile,
      });
      onUpdated(updated);
      toast.success(t('common.saved'));
      onClose();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : t('err.network');
      setNameErr(msg);
    } finally {
      setSaving(false);
    }
  };

  return (
    <DialogSheet
      open={open}
      onClose={onClose}
      title={t('profile.title')}
      footer={
        <div className="flex items-center justify-end gap-2.5">
          <Button variant="secondary" disabled={saving} onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="primary"
            loading={saving}
            disabled={processing}
            onClick={() => void handleSave()}
          >
            {t('common.save')}
          </Button>
        </div>
      }
    >
      <div className="space-y-5">
        {/* Live Circular Avatar Preview + PhotoPickerPair */}
        <div className="flex flex-col items-center gap-3">
          <div className="relative">
            {previewUrl ? (
              <img
                src={previewUrl}
                alt={name || user.name}
                className="size-24 rounded-full bg-surface-muted object-cover outline outline-1 -outline-offset-1 outline-black/10 dark:outline-white/10"
              />
            ) : (
              <Avatar
                name={name || user.name}
                avatarPath={user.avatarPath}
                size="xl"
                className="size-24 text-2xl"
              />
            )}
            {processing && (
              <div className="absolute inset-0 flex items-center justify-center rounded-full bg-hero-dark/45 backdrop-blur-[2px]">
                <span className="inline-block size-6 rounded-full border-2 border-white border-t-transparent animate-spin" />
              </div>
            )}
          </div>

          <p className="text-xs text-ink-muted">{t('profile.tapPhoto')}</p>

          <PhotoPickerPair
            onFiles={(files) => void handlePickFiles(files)}
            disabled={processing || saving}
          />
        </div>

        {/* Nickname Field */}
        <div>
          <FieldLabel htmlFor="profile-nickname">{t('login.nickname')}</FieldLabel>
          <Input
            id="profile-nickname"
            value={name}
            maxLength={12}
            placeholder={t('setup.yourNamePh')}
            onChange={(e) => {
              setName(e.target.value);
              if (nameErr) setNameErr(null);
            }}
            onKeyDown={(e) => {
              if (isEnterSubmit(e)) void handleSave();
            }}
          />
          {nameErr && (
            <p className="mt-1.5 text-xs font-medium text-danger">{nameErr}</p>
          )}
        </div>
      </div>
    </DialogSheet>
  );
}
