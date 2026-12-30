import { ArrowDownToLine, Download, FileJson, Trash2 } from 'lucide-react';
import type { PlayerProfile } from '@mayhemdps/shared';
import { getAreaName } from '@mayhemdps/shared';

interface HeaderBarProps {
  profiles: PlayerProfile[];
  current: PlayerProfile | null;
  onSelect: (profileKey: string) => void;
  onDelete: () => void;
  year: number;
  onYear: (year: number) => void;
  years: number[];
  onImport: () => void;
  onExport: () => void;
  onPng: () => void;
  busy: boolean;
}

/** OP.GG 式召唤师头部：头像、名字#标签、大区，右侧切换档案与年份。 */
export function HeaderBar(props: HeaderBarProps) {
  const profile = props.current;
  const tag = profile ? profile.riotId.lastIndexOf('#') : -1;
  return (
    <header className="profile-head">
      <div className="profile-icon" aria-hidden="true">{profile ? profile.riotId.slice(0, 1) : '?'}</div>
      <div className="profile-info">
        {profile ? (
          <>
            <h1 className="profile-name">
              {tag < 0 ? profile.riotId : <>{profile.riotId.slice(0, tag)}<span>{profile.riotId.slice(tag)}</span></>}
            </h1>
            <div className="profile-meta">
              <span className="tag">{getAreaName(profile.areaId)}</span>
              <span>海克斯大乱斗 {props.year} 年</span>
            </div>
          </>
        ) : (
          <>
            <h1 className="profile-name">本地档案</h1>
            <div className="profile-meta">战绩只保存在这个浏览器里。</div>
          </>
        )}
        <div className="profile-actions">
          {profile && (
            <button className="primary" onClick={props.onPng} disabled={props.busy}>
              <Download size={15} /> 导出年终海报
            </button>
          )}
          <button className="secondary" onClick={props.onImport} disabled={props.busy}>
            <ArrowDownToLine size={15} /> 导入 JSON
          </button>
          {profile && (
            <>
              <button className="secondary" onClick={props.onExport} disabled={props.busy}>
                <FileJson size={15} /> 导出 JSON
              </button>
              <button className="secondary" onClick={props.onDelete}>
                <Trash2 size={15} /> 删除档案
              </button>
            </>
          )}
        </div>
      </div>
      {profile && (
        <div className="profile-switch">
          <select value={profile.profileKey} onChange={(event) => props.onSelect(event.target.value)} aria-label="选择档案">
            {props.profiles.map((item) => (
              <option key={item.profileKey} value={item.profileKey}>
                {item.riotId}（{getAreaName(item.areaId)}）
              </option>
            ))}
          </select>
          <select value={props.year} onChange={(event) => props.onYear(Number(event.target.value))} aria-label="统计年份">
            {props.years.map((year) => <option key={year} value={year}>{year} 年</option>)}
          </select>
        </div>
      )}
    </header>
  );
}
