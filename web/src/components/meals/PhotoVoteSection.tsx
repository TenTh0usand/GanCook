import React, { useMemo, useState } from 'react';
import { m, useReducedMotion } from 'motion/react';
import { CameraIcon, CrownIcon, HeartIcon } from '@/components/icons';
import { AvatarStack, useToast } from '@/components/ui';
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

/** Cardless horizontal cover-photo voting strip (V2 Editorial) */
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
  const [brokenPhotoIds, setBrokenPhotoIds] = useState<ReadonlySet<string>>(() => new Set());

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
    <section className="space-y-3.5 border-t border-hairline pt-6">
      <div className="flex items-baseline justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-[21px] font-bold leading-[28px] tracking-[-0.025em] text-ink">
            {t('vote.title')}
          </h2>
          <p className="mt-0.5 text-[13px] text-ink-muted">{t('vote.hint')}</p>
        </div>

        {totalVoters > 0 && (
          <span className="shrink-0 text-[13px] font-medium tabular-nums text-brand-text">
            {t('vote.voters', { n: totalVoters })}
          </span>
        )}
      </div>

      {/* Horizontal Scrollable Voting Strip */}
      <div className="gc-scroll-x gc-scroll-x-fade -mx-1 gap-3 px-1 py-1 snap-x snap-proximity">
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
                'group relative flex w-[152px] shrink-0 snap-start cursor-pointer flex-col overflow-hidden rounded-[18px] bg-surface-muted/75 text-left',
                'transition-[transform,box-shadow] duration-150 ease-[var(--ease-out)]',
                'not-disabled:active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)]',
                isVoted && 'ring-2 ring-brand-indicator',
              )}
            >
              <div className="relative aspect-[4/3] w-full overflow-hidden bg-surface-muted">
                {src && !brokenPhotoIds.has(photo.id) ? (
                  <img
                    src={src}
                    alt=""
                    loading="lazy"
                    onError={() =>
                      setBrokenPhotoIds((prev) => new Set(prev).add(photo.id))
                    }
                    className="size-full object-cover transition-transform duration-300 ease-[var(--ease-out)] group-hover:scale-[1.03]"
                  />
                ) : (
                  <div className="flex size-full items-center justify-center text-ink-muted/70">
                    <CameraIcon size={22} />
                  </div>
                )}

                {isWinner && (
                  <m.span
                    key={`winner-${photo.id}-${photo.votes}`}
                    initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.72, y: -4 }}
                    animate={reduce ? { opacity: 1 } : { opacity: 1, scale: 1, y: 0 }}
                    transition={SPRINGS.bouncy}
                    className="absolute left-2 top-2 inline-flex items-center gap-1 rounded-full bg-[#fffefa]/92 px-2 py-0.5 text-[10px] font-bold text-[#201f1b] backdrop-blur-sm"
                  >
                    <CrownIcon size={11} strokeWidth={2.3} className="text-[var(--gc-orange-light)]" />
                    <span className="tabular-nums">TOP</span>
                  </m.span>
                )}

                <span
                  aria-hidden="true"
                  className={cn(
                    'absolute right-2 top-2 inline-flex size-7 items-center justify-center rounded-full backdrop-blur-sm transition-colors duration-150',
                    isVoted
                      ? 'bg-[var(--gc-orange-light)] text-white'
                      : 'bg-hero-dark/45 text-white/90 group-hover:bg-hero-dark/65',
                  )}
                >
                  <HeartIcon size={14} strokeWidth={isVoted ? 2.4 : 1.9} />
                </span>
              </div>

              <div className="flex min-h-[42px] items-center justify-between gap-1.5 px-3 py-2">
                <span
                  className={cn(
                    'text-[13px] font-semibold tabular-nums',
                    isVoted ? 'text-brand-text' : 'text-ink-secondary',
                  )}
                >
                  {t('vote.count', { n: photo.votes })}
                </span>
                {photo.voters.length > 0 ? (
                  <AvatarStack users={photo.voters} max={3} size="xs" />
                ) : (
                  <span className="text-[12px] text-ink-subtle">—</span>
                )}
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
}
