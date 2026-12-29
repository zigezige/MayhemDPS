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
    <section className="panel mb-5 space-y-4 p-5 text-sm">
      <div className="flex flex-wrap items-center gap-3">
        <button aria-pressed={!fiveStackOnly} className={fiveStackOnly ? 'secondary' : 'primary'} onClick={() => props.onMode(false)}>全部对局（{props.total} 场）</button>
        <button aria-pressed={fiveStackOnly} className={fiveStackOnly ? 'primary' : 'secondary'} onClick={() => props.onMode(true)}>仅好友 5 排（{props.fiveStackCount} 场）</button>
        <span className="text-[#e2c78b]">辅 ID · {friendIds.length} 位</span>
      </div>
      {props.missingTeammatesCount > 0 && <p className="rounded-lg border border-amber-500/40 bg-amber-950/20 p-3 text-amber-200">
        本年 {props.missingTeammatesCount} 场缺队友数据，未计入五排。请用 SGP 重新同步。
      </p>}
      <div className="flex flex-wrap items-center gap-3">
        <textarea aria-label="好友辅 ID" rows={2} className="min-w-0 flex-auto rounded-lg border border-[#294056] bg-[#081322] p-3"
          placeholder="昵称#标签，多个好友用换行或逗号分隔" value={draft} onChange={(e) => setDraft(e.target.value)} />
        <button className="primary disabled:opacity-50" disabled={!parsed.valid.length} onClick={() => {
          add(parsed.valid);
          setDraft(parsed.invalid.join('\n'));
        }}>添加好友</button>
        {friendIds.length > 0 && <button className="secondary" onClick={() => onUpdate([])}>清空好友</button>}
      </div>
      {parsed.invalid.length > 0 && <p className="break-all text-amber-200">请补全昵称#标签 · {parsed.invalid.join('、')}</p>}
      {parsed.ignoredSelf.length > 0 && <p className="text-amber-200">已忽略主 ID · {selfRiotId}</p>}
      {friendIds.length > 0 && <div className="flex flex-wrap gap-2">
        {friendIds.map((id) => {
          const aliases = props.linkedAliases.get(normalizeRiotId(id));
          return <button key={id} className="rounded-full border border-teal-700/60 bg-teal-950/40 px-3 py-1 break-all text-teal-200"
            aria-label={`移除 ${id}`} title={aliases?.join('、')} onClick={() => onUpdate(friendIds.filter((item) => item !== id))}>
            {id}{aliases && ' · 已关联'} ×
          </button>;
        })}
      </div>}
      {frequent.length > 0 && <details>
        <summary className="cursor-pointer text-[#e2c78b]">常玩同队队友快捷勾选</summary>
        <div className="mt-3 grid gap-2 md:grid-cols-2 xl:grid-cols-3">
          {(expanded ? frequent : frequent.slice(0, 12)).map((tm) => {
            const names = new Set(tm.allRiotIds.map(normalizeRiotId));
            const selected = friendIds.some((id) => names.has(normalizeRiotId(id)));
            const candidate = [...tm.allRiotIds].reverse().find(isValidRiotId);
            return <label key={tm.puuid || tm.latestRiotId} className="flex items-center gap-2 rounded-lg bg-[#101d30] p-2">
              <input type="checkbox" checked={selected} disabled={!candidate} className="accent-teal-400"
                onChange={() => selected ? onUpdate(friendIds.filter((id) => !names.has(normalizeRiotId(id)))) : add([candidate!])} />
              <span className="break-all">{tm.latestRiotId}</span>
              <span className="muted ml-auto shrink-0">{tm.coPlayCount} 场</span>
            </label>;
          })}
        </div>
        {frequent.length > 12 && <button className="secondary mt-3" onClick={() => setExpanded(!expanded)}>{expanded ? '收起' : '展开更多'}</button>}
      </details>}
    </section>
  );
}
