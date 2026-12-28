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
  xs: 'size-[22px] text-[10px] leading-none',
  sm: 'size-7 text-xs leading-none',
  md: 'size-9 text-sm leading-none',
  lg: 'size-12 text-base leading-none',
  xl: 'size-16 text-xl leading-none',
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

  // On xs avatars (22px), render a single crisp initial so 2-char CJK names never clip in stacks
  const rawInitials = getInitials(name);
  const displayInitials = size === 'xs' ? Array.from(rawInitials)[0] ?? '?' : rawInitials;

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
      {displayInitials}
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
    <div
      className={cn(
        'inline-flex items-center',
        size === 'xs' ? '-space-x-1' : '-space-x-1.5',
        className,
      )}
    >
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
            size === 'xs' ? 'size-[22px] text-[10px]' : 'size-7 text-[11px]',
          )}
        >
          +{extra}
        </span>
      )}
    </div>
  );
}
