import { ArrowDownToLine, FileJson, Trash2, WandSparkles } from 'lucide-react';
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

export function HeaderBar(props: HeaderBarProps) {
  return (
    <header className="mb-5 flex flex-wrap items-center gap-3 py-5">
      <strong className="mr-auto inline-flex items-center gap-2 text-2xl text-[#e2c78b]">
        <WandSparkles size={23} /> MayhemDPS
      </strong>
      {props.current && (
        <>
          <select
            value={props.current.profileKey}
            onChange={(event) => props.onSelect(event.target.value)}
            aria-label="选择档案"
          >
            {props.profiles.map((profile) => (
              <option key={profile.profileKey} value={profile.profileKey}>
                {profile.riotId} · {getAreaName(profile.areaId)}
              </option>
            ))}
          </select>
          <select value={props.year} onChange={(event) => props.onYear(Number(event.target.value))} aria-label="统计年份">
            {props.years.map((year) => <option key={year} value={year}>{year}</option>)}
          </select>
          <button className="secondary inline-flex items-center gap-2" onClick={props.onDelete}>
            <Trash2 size={16} /> 删除档案
          </button>
        </>
      )}
      <button className="secondary inline-flex items-center gap-2" onClick={props.onImport} disabled={props.busy}>
        <ArrowDownToLine size={16} /> 导入 JSON
      </button>
      {props.current && (
        <>
          <button className="secondary inline-flex items-center gap-2" onClick={props.onExport} disabled={props.busy}>
            <FileJson size={16} /> 导出 JSON
          </button>
          <button className="primary" onClick={props.onPng} disabled={props.busy}>
            导出年终 PNG
          </button>
        </>
      )}
    </header>
  );
}
