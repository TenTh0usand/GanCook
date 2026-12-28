import React from 'react';
import { cn } from '@/lib/format';

export function Skeleton({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={cn('rounded-lg bg-surface-muted animate-pulse', className)}
    />
  );
}

export function CardSkeleton({ rows = 2 }: { rows?: number }) {
  return (
    <div className="gc-card rounded-[20px] border border-transparent bg-surface p-4 shadow-[var(--shadow-elev-1)] space-y-3">
      <div className="flex items-center justify-between gap-3">
        <Skeleton className="h-5 w-32" />
        <Skeleton className="h-6 w-16 rounded-full" />
      </div>
      {Array.from({ length: rows }).map((_, i) => (
        <Skeleton key={i} className={cn('h-4', i % 2 === 0 ? 'w-3/4' : 'w-1/2')} />
      ))}
    </div>
  );
}

export function PageSkeleton() {
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between pt-1">
        <Skeleton className="h-7 w-28" />
        <Skeleton className="h-9 w-24 rounded-full" />
      </div>
      <CardSkeleton rows={3} />
      <CardSkeleton rows={2} />
    </div>
  );
}
