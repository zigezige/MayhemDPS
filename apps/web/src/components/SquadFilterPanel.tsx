import { useState } from 'react';
import { isValidRiotId, normalizeRiotId, parseFriendIdsInput, type FrequentTeammate } from '@mayhemdps/shared';

interface SquadFilterProps {
  selfRiotId: string;
  friendIds: string[];
  linkedAliases: Map<string, string[]>;
  frequent: FrequentTeammate[];
  total: number;
  fiveStackCount: number;
  missingTeammatesCount: number;
  fiveStackOnly: boolean;
  onMode: (enabled: boolean) => void;
  onUpdate: (ids: string[]) => void;
}

export function SquadFilterPanel(props: SquadFilterProps) {
  const [draft, setDraft] = useState('');
  const [expanded, setExpanded] = useState(false);
  const { friendIds, frequent, fiveStackOnly, onUpdate, selfRiotId } = props;
  const parsed = parseFriendIdsInput(draft, selfRiotId);
  function add(ids: string[]) {
    onUpdate(parseFriendIdsInput([...friendIds, ...ids].join('\n'), selfRiotId).valid);
  }

  return (
    <section className="panel" aria-labelledby="squad-title">
      <div className="box-head">
        <h2 id="squad-title">好友五排</h2>
        <span className="text-xs text-sub">已添加 {friendIds.length} 位好友</span>
      </div>
      <div className="box-body grid gap-3">
        <div className="seg flex! w-full" role="group" aria-label="统计范围">
          <button className="flex-1" aria-pressed={!fiveStackOnly} onClick={() => props.onMode(false)}>全部对局 {props.total}</button>
          <button className="flex-1" aria-pressed={fiveStackOnly} onClick={() => props.onMode(true)}>仅好友五排 {props.fiveStackCount}</button>
        </div>
        {props.missingTeammatesCount > 0 && <p className="notice text-xs">
          本年 {props.missingTeammatesCount} 场缺队友数据，未计入五排。请用 SGP 重新同步。
        </p>}
        <textarea aria-label="好友辅 ID" rows={2} className="w-full resize-y"
          placeholder="昵称#标签，多个好友用换行或逗号分隔" value={draft} onChange={(e) => setDraft(e.target.value)} />
        <div className="flex gap-2">
          <button className="primary flex-1" disabled={!parsed.valid.length} onClick={() => {
            add(parsed.valid);
            setDraft(parsed.invalid.join('\n'));
          }}>添加好友</button>
          {friendIds.length > 0 && <button className="secondary" onClick={() => onUpdate([])}>清空好友</button>}
        </div>
        {parsed.invalid.length > 0 && <p className="notice text-xs break-all">请补全昵称#标签：{parsed.invalid.join('、')}</p>}
        {parsed.ignoredSelf.length > 0 && <p className="notice text-xs">已忽略主 ID：{selfRiotId}</p>}
        {friendIds.length > 0 && <div className="flex flex-wrap gap-1.5">
          {friendIds.map((id) => {
            const aliases = props.linkedAliases.get(normalizeRiotId(id));
            return <button key={id} className="rounded bg-win-deep px-2 py-0.5 text-xs break-all text-[#c9d8f8] hover:bg-[#3a5288]"
              aria-label={`移除 ${id}`} title={aliases?.join('、')} onClick={() => onUpdate(friendIds.filter((item) => item !== id))}>
              {id}{aliases && '（已关联）'} ×
            </button>;
          })}
        </div>}
        {frequent.length > 0 && <details>
          <summary className="text-xs text-sub">从常见队友里勾选</summary>
          <div className="mt-2 grid gap-1">
            {(expanded ? frequent : frequent.slice(0, 12)).map((tm) => {
              const names = new Set(tm.allRiotIds.map(normalizeRiotId));
              const selected = friendIds.some((id) => names.has(normalizeRiotId(id)));
              const candidate = [...tm.allRiotIds].reverse().find(isValidRiotId);
              return <label key={tm.puuid || tm.latestRiotId} className="flex cursor-pointer items-center gap-2 rounded bg-well px-2 py-1.5 text-xs hover:bg-raise">
                <input type="checkbox" checked={selected} disabled={!candidate}
                  onChange={() => selected ? onUpdate(friendIds.filter((id) => !names.has(normalizeRiotId(id)))) : add([candidate!])} />
                <span className="min-w-0 break-all">{tm.latestRiotId}</span>
                <span className="ml-auto shrink-0 text-sub">同队 {tm.coPlayCount} 场</span>
              </label>;
            })}
          </div>
          {frequent.length > 12 && <button className="secondary mt-2 w-full" onClick={() => setExpanded(!expanded)}>{expanded ? '收起' : `显示全部 ${frequent.length} 位`}</button>}
        </details>}
      </div>
    </section>
  );
}
