import React, { useState } from 'react';
import { cn, uploadUrl } from '@/lib/format';
import { getAvatarToneClass, getInitials } from '@/lib/roles';

export interface AvatarProps {
  name: string;
  avatarPath?: string | null;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
}

const SIZE_CLASSES = {
  xs: 'size-5 text-[10px]',
  sm: 'size-7 text-xs',
  md: 'size-9 text-sm',
  lg: 'size-12 text-base',
  xl: 'size-16 text-xl',
} as const;

export function Avatar({ name, avatarPath, size = 'md', className }: AvatarProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const src = !imgFailed ? uploadUrl(avatarPath) : null;

  if (src) {
    return (
      <img
        src={src}
        alt={name}
        loading="lazy"
        onError={() => setImgFailed(true)}
        className={cn(
          'shrink-0 rounded-full object-cover bg-surface-muted',
          'outline outline-1 -outline-offset-1 outline-black/10 dark:outline-white/10',
          SIZE_CLASSES[size],
          className,
        )}
      />
    );
  }

  return (
    <span
      aria-label={name}
      className={cn(
        'inline-flex shrink-0 select-none items-center justify-center rounded-full font-semibold',
        'outline outline-1 -outline-offset-1 outline-black/10 dark:outline-white/10',
        getAvatarToneClass(name),
        SIZE_CLASSES[size],
        className,
      )}
    >
      {getInitials(name)}
    </span>
  );
}

export function AvatarStack({
  users,
  max = 4,
  size = 'xs',
  className,
}: {
  users: ReadonlyArray<{ id: string; name: string; avatarPath?: string | null }>;
  max?: number;
  size?: 'xs' | 'sm';
  className?: string;
}) {
  const shown = users.slice(0, max);
  const extra = users.length - shown.length;
  return (
    <div className={cn('inline-flex items-center -space-x-1.5', className)}>
      {shown.map((u) => (
        <Avatar
          key={u.id}
          name={u.name}
          avatarPath={u.avatarPath}
          size={size}
          className="ring-2 ring-surface"
        />
      ))}
      {extra > 0 && (
        <span
          className={cn(
            'inline-flex items-center justify-center rounded-full bg-surface-muted font-mono font-semibold text-ink-secondary ring-2 ring-surface',
            size === 'xs' ? 'size-5 text-[10px]' : 'size-7 text-[11px]',
          )}
        >
          +{extra}
        </span>
      )}
    </div>
  );
}
