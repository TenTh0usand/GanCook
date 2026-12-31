import React, { useMemo } from 'react';
import { useI18n } from '@/i18n';
import {
  MealPhotoVotes,
  type MealShot,
  type PhotoKey,
} from '@/kit/meal-live';
import type { MealPhotoItem } from '@/lib/types';

export interface PhotoVoteSectionProps {
  photos: MealPhotoItem[];
  shots: readonly MealShot[];
  coverKey: PhotoKey | null;
  votedKey: PhotoKey | null;
  canVote: boolean;
  onVote: (key: PhotoKey) => Promise<void>;
}

/** Cardless horizontal cover-photo voting strip backed by TableKit MealPhotoVotes */
export function PhotoVoteSection({
  photos,
  shots,
  coverKey,
  votedKey,
  canVote,
  onVote,
}: PhotoVoteSectionProps) {
  const { t } = useI18n();

  const totalVoters = useMemo(() => {
    const voterSet = new Set<string>();
    for (const p of photos) {
      for (const v of p.voters) {
        voterSet.add(v.id);
      }
    }
    return voterSet.size;
  }, [photos]);

  if (shots.length < 2) return null;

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

      <MealPhotoVotes
        photos={shots}
        cover={coverKey}
        voted={votedKey}
        canVote={canVote}
        onVote={onVote}
      />
    </section>
  );
}
