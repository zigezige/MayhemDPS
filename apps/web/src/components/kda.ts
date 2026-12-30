/** OP.GG 式 KDA：(击杀 + 助攻) / 死亡，零死亡记为完美，并按 3 / 4 / 5 分档着色。 */
export function kdaInfo(kills: number, deaths: number, assists: number) {
  if (deaths === 0) return { text: '完美', className: 'kda-5' };
  const ratio = (kills + assists) / deaths;
  const className = ratio >= 5 ? 'kda-5' : ratio >= 4 ? 'kda-4' : ratio >= 3 ? 'kda-3' : 'kda-0';
  return { text: `${ratio.toFixed(2)}:1`, className };
}

/** 胜率 ≥ 60% 时标红。 */
export const winRateClass = (rate: number) => (rate >= 0.6 ? 'wr-hot' : '');
