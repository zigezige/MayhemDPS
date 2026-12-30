import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  formatBeijingDateTime,
  formatDuration,
  type PlayerMatch,
  type TeamRankingQuery,
  type TeammateSearchResult,
} from '@mayhemdps/shared';
import { ChampionBadge } from '../components/ChampionBadge';
import { winRateClass } from '../components/kda';
import { Coverage, Grid, Load, memberName, number, percent, useTeam, years } from './common';

function MatchList({ matches, target }: { matches: PlayerMatch[]; target?: string }) {
  const { champions } = useTeam();
  const [limit, setLimit] = useState(20);
  return (
    <>
      {matches.slice(0, limit).map((g) => {
        const team = g.participants.filter((p) => p.memberId);
        const others = g.participants.filter((p) => !p.memberId);
        const focus = target ? g.participants.filter((p) => p.puuid === target) : team;
        const win = focus[0]?.win;
        return (
          <article className={'game ' + (win ? 'win' : 'loss')} key={g.id}>
            <header>
              <b>{win ? '胜利' : '失败'}</b>
              {formatBeijingDateTime(g.startTimeMs)}
              <span>{formatDuration(g.durationSec)}</span>
              <span>{team.length} 人同队</span>
              {g.excludedByMe && <span className="tag">个人已剔除</span>}
            </header>
            {focus.map((p) => (
              <div className="player-line" key={p.puuid}>
                <ChampionBadge championId={p.championId} champions={champions} compact />
                <strong>{p.riotId}</strong>
                <span>
                  KDA　{p.kills} / {p.deaths} / {p.assists}
                </span>
                <span>伤害 {number(p.damageToChampions)}</span>
                <span>承伤 {number(p.damageTaken)}</span>
              </div>
            ))}
            {target ? (
              <p>车队成员　{team.map((p) => p.riotId).join('、')}</p>
            ) : (
              others.length > 0 && <p>同队路人　{others.map((p) => p.riotId).join('、')}</p>
            )}
          </article>
        );
      })}
      {matches.length > limit && (
        <button className="secondary" onClick={() => setLimit((n) => n + 20)}>
          继续显示（剩余 {matches.length - limit} 场）
        </button>
      )}
    </>
  );
}
const sizes = [2, 3, 4, 5];
export function Joint() {
  const { api, year, members } = useTeam();
  const [selected, set] = useState(sizes);
  const query = useQuery({ queryKey: ['stats', year, selected], queryFn: () => api.stats(year, selected) });
  const data = query.data;
  return (
    <>
      <div className="squad-options">
        {sizes.map((n) => {
          const active = selected.includes(n);
          const group = data?.bySquadSize.find((g) => g.squadSize === n);
          return (
            <button
              key={n}
              aria-pressed={active}
              onClick={() =>
                set(
                  active
                    ? selected.length === 1
                      ? sizes
                      : selected.filter((i) => i !== n)
                    : [...selected, n].sort(),
                )
              }
            >
              <strong>{n} 排</strong>
              <span>{active && data ? (group?.games ?? 0) + ' 场' : '—'}</span>
              <span>{active && group ? percent(group.winRate) : '—'}</span>
            </button>
          );
        })}
      </div>
      <Load query={query} />
      {data && (
        <>
          <div className="score-line">
            <div>
              共同对局 <b>{data.games} 场</b>
            </div>
            <div>
              胜场 <b className="text-win-ink">{data.wins}</b>
            </div>
            <div>
              胜率 <b className={winRateClass(data.winRate)}>{data.games ? percent(data.winRate) : '—'}</b>
            </div>
          </div>
          {data.games ? (
            <>
              <h2>常见组合</h2>
              <Grid headers={['同队成员', '场次', '胜场', '胜率']}>
                {[...data.combinations]
                  .sort((a, b) => b.games - a.games)
                  .map((group) => (
                    <tr key={group.memberIds.join(',')}>
                      <td>
                        {group.memberIds
                          .map((id) => {
                            const m = members.find((m) => m.id === id);
                            return m?.displayName || m?.riotId || '#' + id;
                          })
                          .join('、')}
                      </td>
                      <td>{group.games}</td>
                      <td>{group.wins}</td>
                      <td>{percent(group.winRate)}</td>
                    </tr>
                  ))}
              </Grid>
              <h2>共同对局明细</h2>
              <MatchList key={year + ':' + selected} matches={data.matches} />
            </>
          ) : (
            <p className="panel p-5">当前年份和人数下没有共同对局。</p>
          )}
        </>
      )}
    </>
  );
}
export function Ranking({ open }: { open: (id: number) => void }) {
  const { api, year } = useTeam();
  const [squad, setSquad] = useState(false);
  const [selected, setSelected] = useState(sizes);
  const [minimum, setMinimum] = useState('');
  const [sortBy, setSort] = useState<TeamRankingQuery['sortBy']>('contribution');
  const filters = {
    scope: squad ? 'squad' : 'all',
    squadSize: squad ? selected.join(',') : undefined,
    minGames: Number(minimum),
    sortBy,
  } as const;
  const query = useQuery({ queryKey: ['ranking', year, filters], queryFn: () => api.ranking(year, filters) });
  return (
    <>
      <div className="panel mb-4 flex flex-wrap items-center gap-4 p-4 text-sm">
        <label>
          统计范围　
          <select value={squad ? 'squad' : 'all'} onChange={(e) => setSquad(e.target.value === 'squad')}>
            <option value="all">全部对局</option>
            <option value="squad">车队共同对局</option>
          </select>
        </label>
        {squad && (
          <fieldset className="flex gap-3">
            <legend className="sr-only">同队人数</legend>
            {sizes.map((n) => (
              <label key={n}>
                <input
                  type="checkbox"
                  checked={selected.includes(n)}
                  disabled={selected.length === 1 && selected.includes(n)}
                  onChange={(e) =>
                    setSelected(e.target.checked ? [...selected, n].sort() : selected.filter((i) => i !== n))
                  }
                />{' '}
                {n} 排
              </label>
            ))}
          </fieldset>
        )}
        <label>
          最少场次　
          <input
            className="w-24"
            inputMode="numeric"
            placeholder="不限"
            value={minimum}
            onChange={(e) => {
              if (/^\d*$/.test(e.target.value) && Number.isSafeInteger(Number(e.target.value)))
                setMinimum(e.target.value);
            }}
          />
        </label>
        <label>
          排序　
          <select value={sortBy} onChange={(e) => setSort(e.target.value as TeamRankingQuery['sortBy'])}>
            <option value="contribution">综合贡献</option>
            <option value="winRate">胜率</option>
            <option value="avgDamage">场均伤害</option>
            <option value="avgDamageTaken">场均承伤</option>
            <option value="games">场次</option>
          </select>
        </label>
      </div>
      {query.data?.ranking.length === 0 && <p className="muted mb-3">没有符合当前条件的成员。</p>}
      <Load query={query} />
      {query.data && (
        <>
          <Grid className="ranking" headers={['排名', '成员', '数据覆盖', '场次', '胜率', '场均伤害', '场均承伤', '综合贡献']}>
            {query.data.ranking.map((m, i) => (
              <tr key={m.memberId}>
                <td>{i + 1}</td>
                <td>
                  <button className="cloud-link" onClick={() => open(m.memberId)}>
                    {memberName(m)}
                  </button>
                </td>
                <td>
                  <Coverage status={m.coverageStatus} />
                </td>
                <td>{m.games}</td>
                <td className={m.games ? winRateClass(m.winRate) : ''}>{m.games ? percent(m.winRate) : '—'}</td>
                <td>{number(m.avgDamage)}</td>
                <td>{number(m.avgDamageTaken)}</td>
                <td className="font-bold">{number(m.contribution)}</td>
              </tr>
            ))}
          </Grid>
          <p className="muted mt-3 text-sm">综合贡献为场均对英雄伤害与场均承伤之和。点击成员查看个人战绩。</p>
        </>
      )}
    </>
  );
}
function Hit({ result: r }: { result: TeammateSearchResult }) {
  const [expanded, set] = useState(false);
  const team = r.matches.some((g) => g.participants.some((p) => p.puuid === r.puuid && p.memberId));
  return (
    <section className="panel hit">
      <button aria-expanded={expanded} onClick={() => set(!expanded)}>
        <strong>{r.aliases.join('、') || r.puuid}</strong>
        <span className="coverage">{team ? '车队成员' : '同队路人'}</span>
        <span>{r.games} 场</span>
        <span>胜率 {percent(r.winRate)}</span>
        <span className="cloud-link">{expanded ? '收起' : '展开对局'}</span>
      </button>
      {expanded && (
        <>
          <p className="muted break-all text-sm">PUUID　{r.puuid}</p>
          <MatchList matches={r.matches} target={r.puuid} />
        </>
      )}
    </section>
  );
}
export function Search() {
  const { api } = useTeam();
  const [year, setYear] = useState<number>();
  const [term, setTerm] = useState('');
  const query = useQuery({
    queryKey: ['search', term, year],
    queryFn: () => api.search(term, year),
    enabled: !!term,
  });
  return (
    <>
      <form
        className="tools"
        onSubmit={(e) => {
          e.preventDefault();
          const value = String(new FormData(e.currentTarget).get('term')).trim();
          if (value && value === term) void query.refetch();
          else setTerm(value);
        }}
      >
        <input
          className="min-w-0 flex-1 basis-52"
          type="search"
          name="term"
          required
          maxLength={160}
          placeholder="昵称关键词或完整 PUUID"
          aria-label="队友昵称或 PUUID"
        />
        <select
          aria-label="检索年份"
          value={year ?? ''}
          onChange={(e) => setYear(Number(e.target.value) || undefined)}
        >
          <option value="">全部年份</option>
          {years.map((y) => (
            <option key={y} value={y}>
              {y} 年
            </option>
          ))}
        </select>
        <button className="primary">查找队友</button>
      </form>
      {!term ? (
        <p className="muted">查找曾与车队成员同队的玩家，包括改名前的昵称。</p>
      ) : (
        <>
          <Load query={query} />
          {query.data && (
            <p className="muted">
              “{term}” 匹配到 {query.data.results.length} 位队友
            </p>
          )}
          {query.data?.results.map((r) => <Hit key={term + ':' + year + ':' + r.puuid} result={r} />)}
        </>
      )}
    </>
  );
}
