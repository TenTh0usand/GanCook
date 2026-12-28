import React from 'react';
import { cn } from '@/lib/format';

export interface EmptyStateProps {
  icon?: React.ReactNode;
  illustration?: React.ReactNode;
  title: React.ReactNode;
  description?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}

/**
 * Clean, cardless empty state (no dashed border box — AGENT-DESIGN.md & shots/03.png).
 */
export function EmptyState({
  icon,
  illustration,
  title,
  description,
  action,
  className,
}: EmptyStateProps) {
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center px-4 py-12 text-center',
        className,
      )}
    >
      {illustration ? (
        <div className="mb-3.5">{illustration}</div>
      ) : icon ? (
        <div className="mb-4 flex size-14 items-center justify-center rounded-2xl bg-surface-muted text-ink-muted">
          {icon}
        </div>
      ) : null}
      <h2 className="text-balance text-[21px] font-bold leading-[28px] tracking-[-0.02em] text-ink">
        {title}
      </h2>
      {description && (
        <p className="mt-2 max-w-[280px] text-balance text-[14px] leading-[21px] text-ink-muted">
          {description}
        </p>
      )}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}
