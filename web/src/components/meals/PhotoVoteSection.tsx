import React, { useMemo, useState } from 'react';
import { m, useReducedMotion } from 'motion/react';
import { CrownIcon, HeartIcon } from '@/components/icons';
import { AvatarStack, Badge, Card, useToast } from '@/components/ui';
import { useI18n } from '@/i18n';
import { ApiError, api } from '@/lib/api';
import { cn, uploadUrl } from '@/lib/format';
import { SPRINGS } from '@/lib/motion';
import type { MealPhotoItem } from '@/lib/types';

export interface PhotoVoteSectionProps {
  mealId: string;
  photos: MealPhotoItem[];
  coverPhotoId: string | null;
  myVotePhotoId: string | null;
  onOptimisticVote: (photoId: string) => void;
  onVoteSettled: (res: { myVotePhotoId: string | null; coverPhotoId: string | null }) => void;
  onVoteFailed: () => void;
}

export function PhotoVoteSection({
  mealId,
  photos,
  coverPhotoId,
  myVotePhotoId,
  onOptimisticVote,
  onVoteSettled,
  onVoteFailed,
}: PhotoVoteSectionProps) {
  const { t } = useI18n();
  const toast = useToast();
  const reduce = useReducedMotion();
  const [busyPhotoId, setBusyPhotoId] = useState<string | null>(null);

  const { maxVotes, totalVoters } = useMemo(() => {
    let max = 0;
    const voterSet = new Set<string>();
    for (const p of photos) {
      if (p.votes > max) max = p.votes;
      for (const v of p.voters) {
        voterSet.add(v.id);
      }
    }
    return { maxVotes: max, totalVoters: voterSet.size };
  }, [photos]);

  if (photos.length < 2) return null;

  const handleVote = async (photoId: string) => {
    if (busyPhotoId) return;
    setBusyPhotoId(photoId);
    onOptimisticVote(photoId);
    try {
      const res = await api.meals.votePhoto(mealId, photoId);
      onVoteSettled(res);
    } catch (err) {
      onVoteFailed();
      const msg = err instanceof ApiError ? err.message : t('err.network');
      toast.error(msg);
    } finally {
      setBusyPhotoId(null);
    }
  };

  return (
    <Card className="space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <CrownIcon size={18} className="shrink-0 text-brand-text" />
            <h2 className="text-[16px] font-semibold leading-6 tracking-[-0.015em] text-ink">
              {t('vote.title')}
            </h2>
          </div>
          <p className="mt-0.5 text-xs text-ink-muted">{t('vote.hint')}</p>
        </div>

        {totalVoters > 0 && (
          <Badge tone="brand" size="xs" className="font-mono tabular-nums">
            {t('vote.voters', { n: totalVoters })}
          </Badge>
        )}
      </div>

      {/* Horizontal Scrollable Voting Cards with Scroll-Driven Edge Fade */}
      <div className="gc-scroll-x gc-scroll-x-fade -mx-1 gap-2.5 px-1 pb-1 snap-x snap-proximity">
        {photos.map((photo) => {
          const isVoted = photo.id === myVotePhotoId;
          const isWinner = maxVotes > 0 && photo.id === coverPhotoId;
          const src = uploadUrl(photo.thumbPath) ?? uploadUrl(photo.path);

          return (
            <button
              key={photo.id}
              type="button"
              disabled={busyPhotoId !== null}
              aria-pressed={isVoted}
              onClick={() => void handleVote(photo.id)}
              className={cn(
                'group relative flex w-[148px] shrink-0 snap-start cursor-pointer flex-col overflow-hidden rounded-2xl border bg-surface text-left',
                'transition-[transform,border-color,box-shadow] duration-150 ease-[var(--ease-out)]',
                'not-disabled:active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)]',
                isVoted
                  ? 'border-brand-strong ring-2 ring-brand/45 shadow-[var(--shadow-elev-1)]'
                  : 'border-hairline hover:border-hairline-strong',
              )}
            >
              {/* Photo Thumb */}
              <div className="relative aspect-[4/3] w-full overflow-hidden bg-surface-muted">
                {src && (
                  <img
                    src={src}
                    alt=""
                    loading="lazy"
                    className="h-full w-full object-cover outline outline-1 -outline-offset-1 outline-black/10 dark:outline-white/10"
                  />
                )}

                {/* Animated Winning Crown Badge with Magpie One-Shot Golden Glint */}
                {isWinner && (
                  <m.span
                    key={`winner-${photo.id}-${photo.votes}`}
                    initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.72, y: -4 }}
                    animate={reduce ? { opacity: 1 } : { opacity: 1, scale: 1, y: 0 }}
                    transition={SPRINGS.bouncy}
                    className="gc-glint absolute left-1.5 top-1.5 inline-flex items-center gap-1 rounded-full bg-brand px-2 py-0.5 text-[10px] font-bold text-brand-fg shadow-sm"
                  >
                    <CrownIcon size={12} strokeWidth={2.2} />
                    <span className="font-mono tabular-nums">TOP</span>
                  </m.span>
                )}

                {/* Active Voted Pill */}
                <span
                  aria-hidden="true"
                  className={cn(
                    'absolute right-1.5 top-1.5 inline-flex size-7 items-center justify-center rounded-full backdrop-blur-sm transition-colors duration-150',
                    isVoted
                      ? 'bg-brand text-brand-fg shadow-sm'
                      : 'bg-hero-dark/45 text-white/85 group-hover:bg-hero-dark/65',
                  )}
                >
                  <HeartIcon size={14} strokeWidth={isVoted ? 2.4 : 1.9} />
                </span>
              </div>

              {/* Vote Count & Voter Avatars */}
              <div className="flex min-h-[40px] items-center justify-between gap-1.5 px-2.5 py-2">
                <span
                  className={cn(
                    'font-mono text-xs font-semibold tabular-nums',
                    isVoted ? 'text-brand-text' : 'text-ink-secondary',
                  )}
                >
                  {t('vote.count', { n: photo.votes })}
                </span>
                {photo.voters.length > 0 ? (
                  <AvatarStack users={photo.voters} max={3} size="xs" />
                ) : (
                  <span className="text-[11px] text-ink-subtle">—</span>
                )}
              </div>
            </button>
          );
        })}
      </div>
    </Card>
  );
}
