import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import type { AuthResponse } from '@mayhemdps/shared';
import type { TeamApi } from '../services/team-api';
import { getChampions } from '../services/champions';
import { CloudContext, currentYear, years, Load, memberName } from './common';
import { Personal } from './Personal';
import { Joint, Ranking, Search } from './Reports';
import { SyncView } from './SyncView';
import { Admin } from './Admin';
import { checkDesktopUpdate, isDesktopRuntime } from '../services/desktop-bridge';
const tabs = ['成员战绩', '共同对局', '车队排行', '历史队友', '同步状态', '车队管理'] as const;
export function TeamHome({ api, identity }: { api: TeamApi; identity: AuthResponse }) {
  const [tab, setTab] = useState<(typeof tabs)[number]>('成员战绩');
  const [year, setYear] = useState(currentYear);
  const [selected, setSelected] = useState(identity.member.id);
  const cache = useQueryClient();
  const version = useQuery({
    queryKey: ['desktop-version'],
    queryFn: checkDesktopUpdate,
    enabled: isDesktopRuntime(),
    staleTime: 3600000,
    refetchOnWindowFocus: false,
  });
  const status = useQuery({
    queryKey: ['status', year],
    queryFn: () => api.status(year),
    refetchInterval: tab === '同步状态' ? 30000 : false,
    refetchOnWindowFocus: tab !== '车队管理',
  });
  const { data: champions = {} } = useQuery({
    queryKey: ['champions'],
    queryFn: getChampions,
    staleTime: Infinity,
  });
  const members = status.data?.members ?? [];
  const subject = members.find((m) => m.id === selected);
  return (
    <CloudContext.Provider value={{ api, year, members, champions }}>
      <nav className="team-tabs" aria-label="车队导航">
        {tabs
          .filter((t) => t !== '车队管理' || identity.isAdmin)
          .map((t) => (
            <button key={t} aria-current={tab === t ? 'page' : undefined} onClick={() => setTab(t)}>
              {t}
            </button>
          ))}
      </nav>
      {tab !== '同步状态' && version.data?.available && (
        <button className="cloud-link mt-4 text-sm" onClick={() => setTab('同步状态')}>
          发现桌面端新版 {version.data.version}，查看更新
        </button>
      )}
      <div className="tools">
        {tab === '成员战绩' ? (
          <select
            aria-label="选择成员"
            value={selected}
            onChange={(e) => setSelected(Number(e.target.value))}
          >
            {members.map((m) => (
              <option key={m.id} value={m.id}>
                {memberName(m)}
              </option>
            ))}
          </select>
        ) : (
          <h1>{tab}</h1>
        )}
        {tab !== '历史队友' && tab !== '车队管理' && (
          <select aria-label="统计年份" value={year} onChange={(e) => setYear(Number(e.target.value))}>
            {years.map((y) => (
              <option key={y} value={y}>
                {y} 年
              </option>
            ))}
          </select>
        )}
        <button
          aria-label="刷新数据"
          className="secondary ml-auto"
          onClick={() => void cache.invalidateQueries()}
        >
          <RefreshCw size={17} className={status.isFetching ? 'animate-spin' : ''} />
        </button>
      </div>
      <Load query={status} />
      {tab === '成员战绩' && subject && <Personal key={selected + ':' + year} member={subject} />}
      {tab === '共同对局' && <Joint />}
      {tab === '车队排行' && (
        <Ranking
          open={(id) => {
            setSelected(id);
            setTab('成员战绩');
          }}
        />
      )}
      {tab === '历史队友' && <Search />}
      {tab === '同步状态' && status.data && <SyncView active={status.data.activeRun} />}
      {tab === '车队管理' && identity.isAdmin && <Admin self={identity.member.id} />}
    </CloudContext.Provider>
  );
}
