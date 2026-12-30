import { useRef, useState, useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { MemberInvitation } from '@mayhemdps/shared';
import type { AdminMember } from '../services/team-api';
import { date, Grid, Load, useTeam } from './common';
function Invitation({ value, close }: { value: MemberInvitation; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [notice, set] = useState('');
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog ref={ref} className="panel invitation" aria-label="一次性邀请" onCancel={close}>
      <h2>{value.member.riotId} 的一次性邀请</h2>
      <p className="text-amber-200">关闭后无法再查看明文。请先复制并仅发送给该成员。</p>
      {(['邀请链接', '个人密钥'] as const).map((label, i) => {
        const text = i ? value.token : value.inviteUrl;
        return (
          <div key={label}>
            <label>
              {label}
              <input readOnly value={text} onFocus={(e) => e.currentTarget.select()} />
            </label>
            <button
              className="secondary"
              onClick={async () => {
                if (navigator.clipboard?.writeText) {
                  try {
                    await navigator.clipboard.writeText(text);
                    set(label + '已复制');
                    return;
                  } catch {
                    // 浏览器拒绝剪贴板访问时尝试传统复制。
                  }
                }
                const textarea = document.createElement('textarea');
                textarea.value = text;
                textarea.readOnly = true;
                textarea.style.cssText = 'position: fixed; left: -9999px';
                (ref.current ?? document.body).appendChild(textarea);
                try {
                  textarea.focus({ preventScroll: true });
                  textarea.select();
                  if (!document.execCommand('copy')) throw new Error();
                  set(label + '已复制');
                } catch {
                  set('复制失败，请选中内容后手动复制');
                } finally {
                  textarea.remove();
                }
              }}
            >
              复制{label}
            </button>
          </div>
        );
      })}
      <p role="status">{notice}</p>
      <button className="primary" onClick={close}>
        关闭
      </button>
    </dialog>
  );
}
export function Admin({ self }: { self: number }) {
  const { api } = useTeam();
  const cache = useQueryClient();
  const query = useQuery({ queryKey: ['admin'], queryFn: api.admins, refetchOnWindowFocus: false });
  const [invitation, setInvitation] = useState<MemberInvitation>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<number>();
  const [reset, setReset] = useState<number>();
  async function act(fn: () => Promise<unknown>, refresh = true) {
    setBusy(true);
    setError('');
    try {
      await fn();
      setEditing(undefined);
      setReset(undefined);
      if (refresh) await cache.invalidateQueries();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function form(m?: AdminMember) {
    return (
      <form
        className="tools member-form"
        onSubmit={(e) => {
          e.preventDefault();
          const el = e.currentTarget,
            data = new FormData(el);
          const input = {
            riotId: String(data.get('riotId')).trim(),
            displayName: String(data.get('displayName')).trim() || null,
            syncEnabled: data.has('syncEnabled'),
          };
          void act(async () => {
            if (m) await api.edit(m.id, input);
            else {
              setInvitation(await api.add(input));
              el.reset();
            }
          });
        }}
      >
        <input
          required
          pattern=".*\S.*"
          maxLength={160}
          name="riotId"
          placeholder="昵称#标签"
          aria-label="Riot ID"
          defaultValue={m?.riotId}
        />
        <input
          name="displayName"
          maxLength={160}
          placeholder="备注名（选填）"
          aria-label="备注名"
          defaultValue={m?.displayName ?? ''}
        />
        <label>
          <input type="checkbox" name="syncEnabled" defaultChecked={m?.syncEnabled ?? true} /> 纳入代查
        </label>
        <button className="primary">{m ? '保存' : '添加成员'}</button>
        {m && (
          <button type="button" className="secondary" onClick={() => setEditing(undefined)}>
            取消
          </button>
        )}
      </form>
    );
  }
  return (
    <>
      {invitation && (
        <Invitation
          value={invitation}
          close={() => {
            setInvitation(undefined);
            void cache.invalidateQueries();
          }}
        />
      )}
      <fieldset disabled={busy} className="member-admin min-w-0 disabled:opacity-60">
        <div className="panel px-4">{form()}</div>
        <h2>成员与密钥</h2>
        {error && (
          <p role="alert" className="problem">
            {error}
          </p>
        )}
        <Load query={query} />
        {query.data && (
          <Grid headers={['成员', '权限与状态', '绑定与代查', '活跃密钥前缀', '最近活跃 / 上传', '操作']}>
            {query.data.members.map((m) => (
              <tr key={m.id}>
                <td>
                  <strong>{m.displayName ?? m.riotId}</strong>
                  {m.displayName && <div>{m.riotId}</div>}
                </td>
                <td>
                  {m.role === 'admin' ? '管理员' : '成员'}
                  <br />
                  {m.status === 'active' ? '已启用' : '已停用'}
                </td>
                <td>
                  {m.puuid ? '已绑定 PUUID' : '未绑定 PUUID'}
                  <br />
                  <label>
                    <input
                      type="checkbox"
                      checked={m.syncEnabled}
                      onChange={() => void act(() => api.edit(m.id, { syncEnabled: !m.syncEnabled }))}
                    />{' '}
                    纳入代查
                  </label>
                </td>
                <td>{m.tokenPrefixes.join('、') || '—'}</td>
                <td>
                  {date(m.lastActiveAt)}
                  <br />
                  {date(m.lastUploadAt)}
                </td>
                <td>
                  {editing === m.id ? (
                    form(m)
                  ) : reset === m.id ? (
                    <form
                      className="row-actions"
                      onSubmit={(e) => {
                        e.preventDefault();
                        const revokeExisting = new FormData(e.currentTarget).has('revoke');
                        // A self-reset invalidates this session. Keep the one-time secret visible until dismissal.
                        void act(async () => setInvitation(await api.tokens(m.id, revokeExisting)), false);
                      }}
                    >
                      <label>
                        <input type="checkbox" defaultChecked name="revoke" /> 吊销旧密钥和会话
                      </label>
                      {m.id === self && <small>吊销后需用新密钥重新登录，请务必先复制。</small>}
                      <button className="cloud-link">确认签发</button>
                      <button type="button" onClick={() => setReset(undefined)}>
                        取消
                      </button>
                    </form>
                  ) : (
                    <div className="row-actions">
                      <button
                        onClick={() => {
                          setEditing(m.id);
                          setReset(undefined);
                        }}
                      >
                        编辑
                      </button>
                      <button
                        onClick={() => {
                          setReset(m.id);
                          setEditing(undefined);
                        }}
                      >
                        重置密钥
                      </button>
                      {m.status === 'active' ? (
                        <button
                          className="text-rose-300"
                          disabled={m.id === self}
                          title={m.id === self ? '无法停用当前管理员' : undefined}
                          onClick={() => {
                            if (
                              confirm(
                                '确定停用 ' +
                                  m.riotId +
                                  '？仅吊销其本人登录与上传密钥，历史战绩保留且其他人仍可查看与代查。',
                              )
                            )
                              void act(() => api.revoke(m.id));
                          }}
                        >
                          停用
                        </button>
                      ) : (
                        <button onClick={() => void act(() => api.edit(m.id, { status: 'active' }))}>
                          恢复启用
                        </button>
                      )}
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </Grid>
        )}
      </fieldset>
    </>
  );
}
