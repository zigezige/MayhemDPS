import { useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import {
  formatBeijingDateTime,
  formatDuration,
  formatInteger,
  type MatchSquadEvaluation,
  type MayhemMatch,
} from '@mayhemdps/shared';
import type { ChampionInfo } from '../services/champions';
import { ChampionBadge } from './ChampionBadge';
import { kdaInfo } from './kda';

interface MatchTableProps {
  squadEvaluations: Map<string, MatchSquadEvaluation>;
  matches: MayhemMatch[];
  champions: Record<number, ChampionInfo>;
  onToggle: (match: MayhemMatch) => void;
  onBulk: (gameIds: string[], excluded: boolean) => void;
  onBulkUpdate: (updates: Array<{ gameId: string; excluded: boolean }>) => void;
}

type SortKey = 'time' | 'damageToChampions' | 'damageTaken' | 'durationSec';

const resultOptions = [['all', '全部'], ['win', '胜利'], ['loss', '失败']] as const;

function pageItems(page: number, count: number) {
  if (count <= 7) return Array.from({ length: count }, (_, i) => i + 1);
  if (page <= 4) return [1, 2, 3, 4, 5, '…', count];
  if (page >= count - 3) return [1, '…', count - 4, count - 3, count - 2, count - 1, count];
  return [1, '…', page - 1, page, page + 1, '…', count];
}

function Mates({ evaluation }: { evaluation?: MatchSquadEvaluation }) {
  if (!evaluation?.hasTeammateData) return <span className="text-faint">缺少队友数据</span>;
  const { matchedTeammates, allTeammates, isFiveStack } = evaluation;
  return (
    <>
      {isFiveStack ? <span className="tag gold">五排</span>
        : matchedTeammates.length > 0 ? <span className="tag">好友 {matchedTeammates.length}/4</span>
          : <span>同队</span>}
      <ul>
        {allTeammates.map((tm) => (
          <li key={tm.puuid || tm.riotId} title={tm.riotId}
            className={matchedTeammates.includes(tm) ? 'friend' : undefined}>
            {tm.riotId}
          </li>
        ))}
      </ul>
    </>
  );
}

function DamageBar({ label, value, max, taken = false }: {
  label: string;
  value: number | null | undefined;
  max: number;
  taken?: boolean;
}) {
  return (
    <div>
      <span>{label}</span>
      <span className={taken ? 'bar taken' : 'bar'} aria-hidden="true">
        <i style={{ width: value == null ? 0 : `${Math.min(100, (value / max) * 100)}%` }} />
      </span>
      <b>{value == null ? '—' : formatInteger(value)}</b>
    </div>
  );
}

export function MatchTable({ squadEvaluations, matches, champions, onToggle, onBulk, onBulkUpdate }: MatchTableProps) {
  const [championFilter, setChampionFilter] = useState('all');
  const [resultFilter, setResultFilter] = useState('all');
  const [sortKey, setSortKey] = useState<SortKey>('time');
  const [ascending, setAscending] = useState(false);
  const [pageSize, setPageSize] = useState(20);
  const [page, setPage] = useState(1);
  const panel = useRef<HTMLElement>(null);

  const championIds = useMemo(() => [...new Set(matches.map((match) => match.championId))], [matches]);
  const filteredMatches = useMemo(() => matches
    .filter((match) => championFilter === 'all' || match.championId === Number(championFilter))
    .filter((match) => resultFilter === 'all' || match.win === (resultFilter === 'win'))
    .sort((left, right) => {
      const leftValue = sortKey === 'time' ? left.startTimeMs : left[sortKey] ?? 0;
      const rightValue = sortKey === 'time' ? right.startTimeMs : right[sortKey] ?? 0;
      return (Number(leftValue) - Number(rightValue)) * (ascending ? 1 : -1);
    }), [matches, championFilter, resultFilter, sortKey, ascending]);

  // 伤害条与承伤条共用全部对局的最大值作为刻度，翻页时长度可比较。
  const maxValue = useMemo(() => Math.max(1, ...matches.flatMap((match) =>
    [match.damageToChampions ?? 0, match.damageTaken ?? 0])), [matches]);

  const total = filteredMatches.length;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const currentPage = Math.min(page, pageCount);
  const start = (currentPage - 1) * pageSize;
  const visibleMatches = filteredMatches.slice(start, start + pageSize);

  function changePage(next: number) {
    setPage(next);
    if (panel.current && panel.current.getBoundingClientRect().top < 0) {
      panel.current.scrollIntoView({ block: 'start' });
    }
  }

  const pagination = total > 0 && (
    <nav aria-label="战绩分页" className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sub">第 {start + 1}–{start + visibleMatches.length} 场，共 {total} 场</span>
        <select aria-label="每页场次" value={pageSize}
          onChange={(event) => { setPageSize(Number(event.target.value)); changePage(1); }}>
          {[10, 20, 50, 100].map((size) => <option key={size} value={size}>{size} 场/页</option>)}
        </select>
      </div>
      {pageCount > 1 && (
        <div className="flex items-center gap-1">
          <button className="page-button" aria-label="上一页" disabled={currentPage === 1}
            onClick={() => changePage(currentPage - 1)}><ChevronLeft size={16} /></button>
          <select className="sm:hidden" aria-label="跳转页码" value={currentPage}
            onChange={(event) => changePage(Number(event.target.value))}>
            {Array.from({ length: pageCount }, (_, i) => (
              <option key={i} value={i + 1}>第 {i + 1} / {pageCount} 页</option>
            ))}
          </select>
          <div className="hidden items-center gap-1 sm:flex">
            {pageItems(currentPage, pageCount).map((item, index) => typeof item === 'number' ? (
              <button key={item} className="page-button" aria-label={`第 ${item} 页`}
                aria-current={item === currentPage ? 'page' : undefined} onClick={() => changePage(item)}>
                {item}
              </button>
            ) : <span className="px-1 text-faint" key={`gap-${index}`}>{item}</span>)}
          </div>
          <button className="page-button" aria-label="下一页" disabled={currentPage === pageCount}
            onClick={() => changePage(currentPage + 1)}><ChevronRight size={16} /></button>
        </div>
      )}
    </nav>
  );

  const shortCount = matches.filter((match) => match.durationSec < 300 && !match.excluded).length;
  const toggleAll = (excluded: boolean) => onBulk(filteredMatches.map((match) => match.gameId), excluded);
  const invertSelection = () => onBulkUpdate(filteredMatches.map((match) => ({
    gameId: match.gameId,
    excluded: !match.excluded,
  })));

  return (
    <section ref={panel} className="panel scroll-mt-16" aria-labelledby="match-list-title">
      <div className="box-head">
        <h2 id="match-list-title">对局记录</h2>
        <div className="seg" role="group" aria-label="按胜负筛选">
          {resultOptions.map(([value, label]) => (
            <button key={value} aria-pressed={resultFilter === value}
              onClick={() => { setResultFilter(value); setPage(1); }}>{label}</button>
          ))}
        </div>
        <select value={championFilter} onChange={(event) => { setChampionFilter(event.target.value); setPage(1); }} aria-label="按英雄筛选">
          <option value="all">全部英雄</option>
          {championIds.map((id) => <option key={id} value={id}>{champions[id]?.name ?? `英雄 ${id}`}</option>)}
        </select>
        <select value={sortKey} onChange={(event) => { setSortKey(event.target.value as SortKey); setPage(1); }} aria-label="排序方式">
          <option value="time">按时间</option><option value="damageToChampions">按对英雄伤害</option><option value="damageTaken">按总承伤</option><option value="durationSec">按时长</option>
        </select>
        <button className="secondary" onClick={() => { setAscending((value) => !value); setPage(1); }}>{ascending ? '升序' : '降序'}</button>
      </div>

      <div className="flex flex-wrap items-center gap-2 border-b border-page px-3 py-2">
        <span className="mr-1 text-xs text-sub">计入统计</span>
        <button className="secondary" onClick={() => onBulk(matches.filter((match) => match.durationSec < 300).map((match) => match.gameId), true)}>
          排除 5 分钟内的重开局（{shortCount}）
        </button>
        <button className="secondary" onClick={() => toggleAll(false)}>全选参与</button>
        <button className="secondary" onClick={() => toggleAll(true)}>取消全选</button>
        <button className="secondary" onClick={invertSelection}>反选</button>
        <button className="secondary" onClick={() => onBulk(matches.map((match) => match.gameId), false)}>恢复全部参与统计</button>
      </div>

      {pagination}
      {visibleMatches.length > 0 && (
        <div className="match-list pt-0!">
          {visibleMatches.map((match) => {
            const kda = kdaInfo(match.kills, match.deaths, match.assists);
            return (
              <article key={match.id} className={`match ${match.win ? 'win' : 'loss'}${match.excluded ? ' excluded' : ''}`}>
                <div className="match-result">
                  <strong>{match.win ? '胜利' : '失败'}</strong>
                  <span>{formatBeijingDateTime(match.startTimeMs)}</span>
                  <hr />
                  <span>{formatDuration(match.durationSec)}</span>
                  {!match.detailLoaded && <span className="text-warn">详情待补全</span>}
                </div>
                <div className="match-champ">
                  <ChampionBadge championId={match.championId} champions={champions} size={48} />
                </div>
                <div className="match-kda">
                  <div className="score" aria-label={`击杀 ${match.kills}，死亡 ${match.deaths}，助攻 ${match.assists}`}>
                    {match.kills}<i>/</i><em>{match.deaths}</em><i>/</i>{match.assists}
                  </div>
                  <div className={`ratio ${kda.className}`}>{kda.text} KDA</div>
                </div>
                <div className="match-dmg">
                  <DamageBar label="伤害" value={match.damageToChampions} max={maxValue} />
                  <DamageBar label="承伤" value={match.damageTaken} max={maxValue} taken />
                </div>
                <div className="match-mates">
                  <Mates evaluation={squadEvaluations.get(match.id)} />
                </div>
                <div className="match-pick">
                  <label>
                    <input type="checkbox" checked={!match.excluded} onChange={() => onToggle(match)} aria-label="参与统计" />
                    {match.excluded ? '已排除' : '计入'}
                  </label>
                </div>
              </article>
            );
          })}
        </div>
      )}
      {pageCount > 1 && pagination}
      {filteredMatches.length === 0 && <p className="box-body text-sub">当前筛选条件下没有对局。</p>}
    </section>
  );
}
