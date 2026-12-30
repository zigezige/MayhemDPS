import { useEffect, useState } from 'react';
import type { ChampionInfo } from '../services/champions';

interface ChampionBadgeProps {
  championId: number;
  champions: Record<number, ChampionInfo>;
  compact?: boolean;
  /** 覆盖默认尺寸（compact 32 / 常规 42）。 */
  size?: number;
  /** 只显示头像，名字仅用于辅助技术。 */
  iconOnly?: boolean;
}

export function ChampionBadge({ championId, champions, compact = false, size, iconOnly = false }: ChampionBadgeProps) {
  const [imageFailed, setImageFailed] = useState(false);
  const champion = champions[championId];
  const pixels = size ?? (compact ? 32 : 42);
  const name = champion?.name ?? `英雄 ${championId}`;

  useEffect(() => {
    setImageFailed(false);
  }, [championId, champion?.image]);

  return (
    <span className="inline-flex min-w-0 items-center gap-2">
      {champion && !imageFailed ? (
        <img
          src={champion.image}
          alt={iconOnly ? name : ''}
          width={pixels}
          height={pixels}
          crossOrigin="anonymous"
          onError={() => setImageFailed(true)}
          className="shrink-0 rounded-full bg-well object-cover"
          style={{ width: pixels, height: pixels }}
        />
      ) : (
        <span
          role="img"
          aria-label={name}
          className="grid shrink-0 place-items-center rounded-full bg-well font-bold text-sub"
          style={{ width: pixels, height: pixels, fontSize: Math.round(pixels * 0.38) }}
        >
          {champion?.name.slice(0, 1) ?? championId}
        </span>
      )}
      {!iconOnly && <span className="truncate">{name}</span>}
    </span>
  );
}
