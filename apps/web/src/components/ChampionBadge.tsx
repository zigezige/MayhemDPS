import { useEffect, useState } from 'react';
import type { ChampionInfo } from '../services/champions';

interface ChampionBadgeProps {
  championId: number;
  champions: Record<number, ChampionInfo>;
  compact?: boolean;
}

export function ChampionBadge({ championId, champions, compact = false }: ChampionBadgeProps) {
  const [imageFailed, setImageFailed] = useState(false);
  const champion = champions[championId];
  const size = compact ? 32 : 42;

  useEffect(() => {
    setImageFailed(false);
  }, [championId, champion?.image]);

  return (
    <span className="inline-flex min-w-0 items-center gap-2">
      {champion && !imageFailed ? (
        <img
          src={champion.image}
          alt={champion.name}
          width={size}
          height={size}
          crossOrigin="anonymous"
          onError={() => setImageFailed(true)}
          className="rounded-full border border-[#c8aa6e]/60 object-cover"
        />
      ) : (
        <span
          aria-label={champion?.name ?? `英雄 ${championId}`}
          className="grid shrink-0 place-items-center rounded-full border border-[#c8aa6e]/60 bg-[#16253a] text-sm font-semibold text-[#e2c78b]"
          style={{ width: size, height: size }}
        >
          {champion?.name.slice(0, 1) ?? championId}
        </span>
      )}
      <span className="truncate">{champion?.name ?? `英雄 ${championId}`}</span>
    </span>
  );
}
