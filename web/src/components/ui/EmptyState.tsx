import React from 'react';
import { cn } from '@/lib/format';

export interface EmptyStateProps {
  icon?: React.ReactNode;
  title: React.ReactNode;
  description?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
}: EmptyStateProps) {
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center rounded-[20px] border border-dashed border-hairline-strong bg-surface/60 px-6 py-10 text-center',
        className,
      )}
    >
      {icon && (
        <div className="mb-3.5 inline-flex rounded-[18px] bg-surface-muted/70 p-1.5 ring-1 ring-hairline">
          <div className="flex size-11 items-center justify-center rounded-[13px] border border-hairline bg-surface text-ink-secondary shadow-[var(--sheen-top),var(--shadow-elev-1)]">
            {icon}
          </div>
        </div>
      )}
      <h3 className="text-balance text-[16px] font-semibold text-ink">{title}</h3>
      {description && (
        <p className="mt-1.5 max-w-xs text-balance text-sm leading-relaxed text-ink-muted">
          {description}
        </p>
      )}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
