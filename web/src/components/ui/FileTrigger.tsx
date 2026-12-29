import React from 'react';
import { CameraIcon, ImageIcon, useIconHover } from '@/components/icons';
import { cn } from '@/lib/format';
import { useLiveReducedMotion } from '@/lib/motion';
import { useT } from '@/i18n';

export interface FileTriggerProps {
  accept?: string;
  capture?: 'user' | 'environment';
  multiple?: boolean;
  disabled?: boolean;
  ariaLabel?: string;
  className?: string;
  onFiles: (files: File[]) => void;
  onActivate?: () => void;
  onPointerEnter?: React.PointerEventHandler<HTMLLabelElement>;
  onPointerLeave?: React.PointerEventHandler<HTMLLabelElement>;
  children: React.ReactNode;
}

/**
 * CRITICAL Mobile Chrome / iOS Safari reliable file picker:
 * - Uses a transparent opacity-0 <input type="file"> directly overlaid inside <label>
 *   (NEVER display:none + ref.click(), which Mobile Chrome blocks inside <dialog>!)
 * - Snapshots Array.from(e.target.files) BEFORE clearing e.target.value = ''
 *   (Chromium mutates the live FileList to empty when value is reset!)
 * - Outer <label> stays >=44x44 without scaling; press feedback scales inner span only.
 */
export function FileTrigger({
  accept = 'image/*',
  capture,
  multiple,
  disabled,
  ariaLabel,
  className,
  onFiles,
  onActivate,
  onPointerEnter,
  onPointerLeave,
  children,
}: FileTriggerProps) {
  const reduce = useLiveReducedMotion();

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    if (picked.length > 0) {
      onFiles(picked);
    }
  };

  return (
    <label
      data-file-trigger="true"
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
      onPointerDown={(e) => {
        if (disabled) return;
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        onActivate?.();
      }}
      className={cn(
        'group/ft relative inline-flex min-h-[var(--ctl-h-md)] min-w-[44px] cursor-pointer select-none items-center justify-center',
        'transition-[background-color,color,opacity] duration-150 ease-[var(--ease-out)] motion-reduce:transition-none',
        'has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[var(--border-focus)]',
        disabled && 'pointer-events-none opacity-45',
        className,
      )}
    >
      <span
        data-press-inner="true"
        className={cn(
          'inline-flex items-center justify-center gap-[inherit]',
          'transition-[transform,scale] duration-100 ease-[var(--ease-out)] motion-reduce:transition-none',
          !disabled &&
            !reduce &&
            'group-active/ft:scale-[0.94] motion-reduce:group-active/ft:scale-100',
        )}
      >
        {children}
      </span>
      <input
        type="file"
        accept={accept}
        capture={capture}
        multiple={multiple}
        disabled={disabled}
        aria-label={ariaLabel}
        onKeyDown={(e) => {
          if (disabled) return;
          if (e.key === 'Enter' || e.key === ' ') {
            onActivate?.();
          }
        }}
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
  const cameraHover = useIconHover<HTMLLabelElement>(disabled);
  const libraryHover = useIconHover<HTMLLabelElement>(disabled);
  const pillBase =
    'min-h-[44px] min-w-[44px] gap-1.5 rounded-full bg-surface-muted px-4 text-[13px] font-medium text-ink transition-colors duration-150 hover:bg-surface-hover';

  return (
    <div className={cn('inline-flex items-center gap-2', className)}>
      <FileTrigger
        accept="image/*"
        capture="environment"
        disabled={disabled}
        ariaLabel={t('photo.camera')}
        onFiles={onFiles}
        onActivate={cameraHover.trigger}
        onPointerEnter={cameraHover.triggerProps.onPointerEnter}
        onPointerLeave={cameraHover.triggerProps.onPointerLeave}
        className={pillBase}
      >
        <CameraIcon ref={cameraHover.ref} size={15} disabled={disabled} />
        <span>{t('photo.camera')}</span>
      </FileTrigger>
      <FileTrigger
        accept="image/*"
        multiple={multiple}
        disabled={disabled}
        ariaLabel={t('photo.library')}
        onFiles={onFiles}
        onActivate={libraryHover.trigger}
        onPointerEnter={libraryHover.triggerProps.onPointerEnter}
        onPointerLeave={libraryHover.triggerProps.onPointerLeave}
        className={pillBase}
      >
        <ImageIcon ref={libraryHover.ref} size={15} disabled={disabled} />
        <span>{t('photo.library')}</span>
      </FileTrigger>
    </div>
  );
}
