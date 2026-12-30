import type { ActiveSyncRun } from '@mayhemdps/shared';
import { Attempt, Coverage, date, Grid, memberName, range, useTeam } from './common';
import { isDesktopRuntime } from '../services/desktop-bridge';
import { DesktopPanel } from './DesktopPanel';
export function SyncView({ active }: { active: ActiveSyncRun | null }) {
  const { members } = useTeam();
  return (
    <>
      {active && (
        <p className="panel mb-2 border-l-[6px] border-brand px-4 py-3 text-win-ink">
          {active.riotId} 正在同步，租约至 {date(active.leaseExpiresAt)}
        </p>
      )}
      {isDesktopRuntime() ? (
        <DesktopPanel />
      ) : (
        <p className="muted mb-4">
          请在 Windows 桌面端登录英雄联盟客户端后点击「同步车队」。此页每 30 秒刷新一次。
        </p>
      )}
      <Grid headers={['成员', 'PUUID', '覆盖状态', '覆盖区间', '最近个人同步', '最近尝试', '结果与错误']}>
        {members.map((m) => (
          <tr key={m.id}>
            <td>
              {memberName(m)}
              {!m.syncEnabled && ' · 暂停代查'}
            </td>
            <td>{m.puuid ? '已绑定' : '未绑定'}</td>
            <td>
              <Coverage status={m.cursor.coverageStatus} />
            </td>
            <td>{range(m.cursor)}</td>
            <td>{date(m.cursor.lastPersonalSyncAt)}</td>
            <td>{date(m.cursor.lastAttemptAt)}</td>
            <td>
              <Attempt cursor={m.cursor} />
            </td>
          </tr>
        ))}
      </Grid>
    </>
  );
}
