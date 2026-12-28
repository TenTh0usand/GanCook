import React from 'react';
import { CameraIcon, ImageIcon } from '@/components/icons';
import { cn } from '@/lib/format';
import { useT } from '@/i18n';

export interface FileTriggerProps {
  accept?: string;
  capture?: 'user' | 'environment';
  multiple?: boolean;
  disabled?: boolean;
  ariaLabel?: string;
  className?: string;
  onFiles: (files: File[]) => void;
  children: React.ReactNode;
}

/**
 * CRITICAL Mobile Chrome / iOS Safari reliable file picker:
 * - Uses a transparent opacity-0 <input type="file"> directly overlaid inside <label>
 *   (NEVER display:none + ref.click(), which Mobile Chrome blocks inside <dialog>!)
 * - Snapshots Array.from(e.target.files) BEFORE clearing e.target.value = ''
 *   (Chromium mutates the live FileList to empty when value is reset!)
 */
export function FileTrigger({
  accept = 'image/*',
  capture,
  multiple,
  disabled,
  ariaLabel,
  className,
  onFiles,
  children,
}: FileTriggerProps) {
  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    if (picked.length > 0) {
      onFiles(picked);
    }
  };

  return (
    <label
      className={cn(
        'relative inline-flex min-h-[var(--ctl-h-md)] cursor-pointer select-none items-center justify-center',
        'transition-[transform,opacity] duration-150 ease-[var(--ease-out)] active:scale-[0.96]',
        disabled && 'pointer-events-none opacity-45',
        className,
      )}
    >
      {children}
      <input
        type="file"
        accept={accept}
        capture={capture}
        multiple={multiple}
        disabled={disabled}
        aria-label={ariaLabel}
        onChange={handleChange}
        className="absolute inset-0 z-10 h-full w-full cursor-pointer opacity-0 [&::file-selector-button]:h-full [&::file-selector-button]:w-full [&::file-selector-button]:cursor-pointer [&::file-selector-button]:border-0"
      />
    </label>
  );
}

export interface PhotoPickerPairProps {
  onFiles: (files: File[]) => void;
  multiple?: boolean;
  disabled?: boolean;
  className?: string;
}

/**
 * Ready-to-use Camera (capture="environment") + Album dual trigger for dishes, prep & meal photos.
 */
export function PhotoPickerPair({
  onFiles,
  multiple = false,
  disabled = false,
  className,
}: PhotoPickerPairProps) {
  const t = useT();
  const pillBase =
    'gap-1.5 rounded-lg border border-hairline bg-gradient-to-b from-[var(--btn-sec-top)] to-[var(--btn-sec-bottom)] px-3.5 text-sm font-medium text-[var(--btn-sec-fg)] shadow-[var(--sheen-top)] hover:border-hairline-strong';

  return (
    <div className={cn('inline-flex items-center gap-2', className)}>
      <FileTrigger
        accept="image/*"
        capture="environment"
        disabled={disabled}
        ariaLabel={t('photo.camera')}
        onFiles={onFiles}
        className={pillBase}
      >
        <CameraIcon size={16} />
        <span>{t('photo.camera')}</span>
      </FileTrigger>
      <FileTrigger
        accept="image/*"
        multiple={multiple}
        disabled={disabled}
        ariaLabel={t('photo.library')}
        onFiles={onFiles}
        className={pillBase}
      >
        <ImageIcon size={16} />
        <span>{t('photo.library')}</span>
      </FileTrigger>
    </div>
  );
}
