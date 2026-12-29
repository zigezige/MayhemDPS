import { useMemo, useState } from 'react';
import {
  formatBeijingDateTime,
  formatDuration,
  formatInteger,
  formatWan,
  type MatchSquadEvaluation,
  type MayhemMatch,
} from '@mayhemdps/shared';
import type { ChampionInfo } from '../services/champions';
import { ChampionBadge } from './ChampionBadge';

interface MatchTableProps {
  squadEvaluations: Map<string, MatchSquadEvaluation>;
  matches: MayhemMatch[];
  champions: Record<number, ChampionInfo>;
  onToggle: (match: MayhemMatch) => void;
  onBulk: (gameIds: string[], excluded: boolean) => void;
  onBulkUpdate: (updates: Array<{ gameId: string; excluded: boolean }>) => void;
}

type SortKey = 'time' | 'damageToChampions' | 'damageTaken' | 'durationSec';

function SquadCell({ evaluation }: { evaluation?: MatchSquadEvaluation }) {
  if (!evaluation?.hasTeammateData) return <span className="muted">缺少队友数据</span>;
  const { matchedTeammates, allTeammates, isFiveStack } = evaluation;
  return (
    <div className="space-y-1 text-sm">
      {isFiveStack ? <span className="rounded bg-teal-900/50 px-2 py-0.5 text-teal-200">5排</span>
        : matchedTeammates.length > 0 && <span className="rounded bg-slate-800 px-2 py-0.5">命中 {matchedTeammates.length}/4</span>}
      <div className="grid grid-cols-2 gap-x-3">
        {allTeammates.map((tm) => <span key={tm.puuid || tm.riotId} className={matchedTeammates.includes(tm) ? 'break-all text-teal-200' : 'muted break-all'}>
          {tm.riotId}
        </span>)}
      </div>
    </div>
  );
}

export function MatchTable({ squadEvaluations, matches, champions, onToggle, onBulk, onBulkUpdate }: MatchTableProps) {
  const [championFilter, setChampionFilter] = useState('all');
  const [resultFilter, setResultFilter] = useState('all');
  const [sortKey, setSortKey] = useState<SortKey>('time');
  const [ascending, setAscending] = useState(false);

  const championIds = useMemo(() => [...new Set(matches.map((match) => match.championId))], [matches]);
  const filteredMatches = useMemo(() => matches
    .filter((match) => championFilter === 'all' || match.championId === Number(championFilter))
    .filter((match) => resultFilter === 'all' || match.win === (resultFilter === 'win'))
    .sort((left, right) => {
      const leftValue = sortKey === 'time' ? left.startTimeMs : left[sortKey] ?? 0;
      const rightValue = sortKey === 'time' ? right.startTimeMs : right[sortKey] ?? 0;
      return (Number(leftValue) - Number(rightValue)) * (ascending ? 1 : -1);
    }), [matches, championFilter, resultFilter, sortKey, ascending]);

  const shortCount = matches.filter((match) => match.durationSec < 300 && !match.excluded).length;
  const toggleAll = (excluded: boolean) => onBulk(filteredMatches.map((match) => match.gameId), excluded);
  const invertSelection = () => onBulkUpdate(filteredMatches.map((match) => ({
    gameId: match.gameId,
    excluded: !match.excluded,
  })));

  return (
    <section className="panel mt-5 space-y-4 overflow-x-auto p-4">
      <div className="flex min-w-max flex-wrap items-center gap-2">
        <button className="primary" onClick={() => onBulk(matches.filter((match) => match.durationSec < 300).map((match) => match.gameId), true)}>
          一键排除重开/极短局（&lt;5分钟） · {shortCount}
        </button>
        <select value={championFilter} onChange={(event) => setChampionFilter(event.target.value)} aria-label="按英雄筛选">
          <option value="all">全部英雄</option>
          {championIds.map((id) => <option key={id} value={id}>{champions[id]?.name ?? `英雄 ${id}`}</option>)}
        </select>
        <select value={resultFilter} onChange={(event) => setResultFilter(event.target.value)} aria-label="按胜负筛选">
          <option value="all">全部结果</option><option value="win">仅胜</option><option value="loss">仅负</option>
        </select>
        <select value={sortKey} onChange={(event) => setSortKey(event.target.value as SortKey)} aria-label="排序方式">
          <option value="time">按时间</option><option value="damageToChampions">按对英雄伤害</option><option value="damageTaken">按总承伤</option><option value="durationSec">按时长</option>
        </select>
        <button className="secondary" onClick={() => setAscending((value) => !value)}>{ascending ? '升序' : '降序'}</button>
        <button className="secondary" onClick={() => toggleAll(false)}>全选参与</button>
        <button className="secondary" onClick={() => toggleAll(true)}>取消全选</button>
        <button className="secondary" onClick={invertSelection}>反选</button>
        <button className="secondary" onClick={() => onBulk(matches.map((match) => match.gameId), false)}>恢复全部参与统计</button>
      </div>

      <table className="min-w-[1320px]">
        <thead><tr>
          <th>统计</th><th>英雄</th><th>胜负</th><th>日期时间</th><th>时长</th><th>KDA</th><th>对英雄总伤害</th><th>承受总伤害</th><th className="min-w-[340px]">同队好友</th><th>详情</th>
        </tr></thead>
        <tbody>
          {filteredMatches.map((match) => (
            <tr key={match.id} className={match.excluded ? 'opacity-45 line-through' : ''}>
              <td><input type="checkbox" checked={!match.excluded} onChange={() => onToggle(match)} aria-label="参与统计" /></td>
              <td><ChampionBadge championId={match.championId} champions={champions} compact /></td>
              <td><span className={match.win ? 'text-teal-300' : 'text-rose-300'}>{match.win ? '胜' : '负'}</span></td>
              <td>{formatBeijingDateTime(match.startTimeMs)}</td>
              <td>{formatDuration(match.durationSec)}</td>
              <td>{match.kills}/{match.deaths}/{match.assists}</td>
              <td>{match.damageToChampions == null ? '—' : <>{formatInteger(match.damageToChampions)}<span className="muted ml-2">{formatWan(match.damageToChampions)}</span></>}</td>
              <td>{match.damageTaken == null ? '—' : <>{formatInteger(match.damageTaken)}<span className="muted ml-2">{formatWan(match.damageTaken)}</span></>}</td>
              <td><SquadCell evaluation={squadEvaluations.get(match.id)} /></td>
              <td>{match.detailLoaded ? '完整' : <span className="text-amber-300">待补全</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {filteredMatches.length === 0 && <p className="muted p-3">当前筛选条件下没有对局。</p>}
    </section>
  );
}
