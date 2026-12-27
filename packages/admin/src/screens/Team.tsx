import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { api, getWorkspace, ApiError, type Me } from '../api.js';

/**
 * Team & privacy: manage who can sign in to this client (workspace members),
 * delete login accounts entirely, erase a single visitor's data, and — in the
 * danger zone — delete the whole client. All destructive actions confirm first.
 */
export function Team({ me }: { me: Me }) {
  const ws = getWorkspace();
  const qc = useQueryClient();
  const current = me.memberships.find((m) => m.workspaceId === ws);
  const canManage = current?.role === 'owner' || current?.role === 'admin';

  const members = useQuery({
    queryKey: ['members', ws],
    queryFn: () => api.listMembers(),
  });

  // ── Add member ────────────────────────────────────────────────────────────
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('viewer');
  const addMember = useMutation({
    mutationFn: () => api.addMember(email.trim(), role),
    onSuccess: () => {
      setEmail('');
      void qc.invalidateQueries({ queryKey: ['members', ws] });
    },
  });

  const removeMember = useMutation({
    mutationFn: (userId: string) => api.removeMember(userId),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['members', ws] }),
  });

  const deleteUser = useMutation({
    mutationFn: (v: { userId: string; purgeAudit: boolean }) =>
      api.deleteUser(v.userId, v.purgeAudit),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['members', ws] }),
  });

  // ── Erase a visitor ─────────────────────────────────────────────────────
  const [selKind, setSelKind] = useState<'email' | 'session_public_id' | 'ip_hash'>('email');
  const [selVal, setSelVal] = useState('');
  const [eraseMsg, setEraseMsg] = useState<string | null>(null);
  const erase = useMutation({
    mutationFn: () => api.erasePrivacy({ [selKind]: selVal.trim() }),
    onSuccess: (r) => {
      setEraseMsg(`Erased ${r.sessionsDeleted} session(s) and ${r.leadsDeleted} lead(s).`);
      setSelVal('');
      void qc.invalidateQueries({ queryKey: ['conversations', ws] });
      void qc.invalidateQueries({ queryKey: ['leads', ws] });
    },
    onError: (e) => setEraseMsg(e instanceof ApiError ? e.message : 'Erase failed'),
  });

  // ── Delete client ─────────────────────────────────────────────────────────
  const [confirmName, setConfirmName] = useState('');
  const deleteWs = useMutation({
    mutationFn: () => api.deleteWorkspace(),
    onSuccess: () => {
      // The active workspace is gone; reload so the app picks another.
      location.reload();
    },
  });

  function errText(e: unknown): string | null {
    if (!e) return null;
    return e instanceof ApiError ? e.message : 'Something went wrong';
  }

  return (
    <div>
      <h1>Team &amp; privacy</h1>

      {/* Members */}
      <div className="card" style={{ maxWidth: 680 }}>
        <h2 style={{ marginTop: 0 }}>Members of this client</h2>
        <p className="muted" style={{ fontSize: 13 }}>
          People who can sign in to the dashboard for <b>{current?.name}</b>. Clients themselves
          don’t sign in — they only embed the widget.
        </p>
        {members.isLoading ? (
          <div>Loading…</div>
        ) : (
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <tbody>
              {members.data?.map((m) => (
                <tr key={m.userId} style={{ borderTop: '1px solid var(--border, #eee)' }}>
                  <td style={{ padding: '8px 6px' }}>
                    <div>{m.name}</div>
                    <div className="muted" style={{ fontSize: 12 }}>{m.email}</div>
                  </td>
                  <td style={{ padding: '8px 6px' }}>{m.role}</td>
                  <td style={{ padding: '8px 6px', textAlign: 'right' }}>
                    {m.userId === me.user.id ? (
                      <span className="muted" style={{ fontSize: 12 }}>you</span>
                    ) : canManage ? (
                      <>
                        <button
                          onClick={() => {
                            if (confirm(`Remove ${m.email} from this client?`)) {
                              removeMember.mutate(m.userId);
                            }
                          }}
                        >
                          Remove
                        </button>{' '}
                        <button
                          style={{ color: '#b91c1c' }}
                          onClick={() => {
                            const purge = confirm(
                              `Delete the account ${m.email} ENTIRELY?\n\nOK = also erase their audit-log activity.\nCancel the next prompt to keep the audit trail.`,
                            );
                            if (
                              confirm(
                                `This permanently deletes the login account ${m.email}. Continue?`,
                              )
                            ) {
                              deleteUser.mutate({ userId: m.userId, purgeAudit: purge });
                            }
                          }}
                        >
                          Delete account
                        </button>
                      </>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {(errText(removeMember.error) || errText(deleteUser.error)) && (
          <div style={{ color: '#b91c1c', fontSize: 13, marginTop: 8 }}>
            {errText(removeMember.error) ?? errText(deleteUser.error)}
          </div>
        )}

        {canManage && (
          <form
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              if (email.trim()) addMember.mutate();
            }}
            style={{ display: 'flex', gap: 8, marginTop: 12, alignItems: 'center' }}
          >
            <input
              type="email"
              placeholder="existing account email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              style={{ flex: 1 }}
            />
            <select value={role} onChange={(e) => setRole(e.target.value)}>
              <option value="viewer">viewer</option>
              <option value="editor">editor</option>
              <option value="admin">admin</option>
              <option value="owner">owner</option>
            </select>
            <button className="primary" type="submit" disabled={addMember.isPending}>
              Add
            </button>
          </form>
        )}
        {errText(addMember.error) && (
          <div style={{ color: '#b91c1c', fontSize: 13, marginTop: 6 }}>{errText(addMember.error)}</div>
        )}
      </div>

      {/* Erase a visitor */}
      {canManage && (
        <div className="card" style={{ maxWidth: 680 }}>
          <h2 style={{ marginTop: 0 }}>Erase a visitor’s data</h2>
          <p className="muted" style={{ fontSize: 13 }}>
            A GDPR-style “forget me”. Deletes the matching chat sessions (and their messages,
            traces and tool runs) plus any leads, within this client only.
          </p>
          <form
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              setEraseMsg(null);
              if (selVal.trim()) erase.mutate();
            }}
            style={{ display: 'flex', gap: 8, alignItems: 'center' }}
          >
            <select value={selKind} onChange={(e) => setSelKind(e.target.value as typeof selKind)}>
              <option value="email">by email</option>
              <option value="session_public_id">by session id</option>
              <option value="ip_hash">by IP hash</option>
            </select>
            <input
              placeholder="value"
              value={selVal}
              onChange={(e) => setSelVal(e.target.value)}
              style={{ flex: 1 }}
            />
            <button type="submit" style={{ color: '#b91c1c' }} disabled={erase.isPending}>
              Erase
            </button>
          </form>
          {eraseMsg && <div style={{ fontSize: 13, marginTop: 8 }}>{eraseMsg}</div>}
        </div>
      )}

      {/* Danger zone */}
      {current?.role === 'owner' && (
        <div className="card" style={{ maxWidth: 680, borderColor: '#f3b4b4' }}>
          <h2 style={{ marginTop: 0, color: '#b91c1c' }}>Danger zone</h2>
          <p className="muted" style={{ fontSize: 13 }}>
            Delete the client <b>{current?.name}</b> and <b>everything</b> it owns — knowledge,
            conversations, leads, API keys, provider and settings — including the uploaded files.
            This cannot be undone. Type the client’s name to confirm.
          </p>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <input
              placeholder={current?.name}
              value={confirmName}
              onChange={(e) => setConfirmName(e.target.value)}
              style={{ flex: 1 }}
            />
            <button
              style={{ background: '#b91c1c', color: '#fff' }}
              disabled={confirmName.trim() !== current?.name || deleteWs.isPending}
              onClick={() => deleteWs.mutate()}
            >
              {deleteWs.isPending ? 'Deleting…' : 'Delete this client'}
            </button>
          </div>
          {errText(deleteWs.error) && (
            <div style={{ color: '#b91c1c', fontSize: 13, marginTop: 8 }}>{errText(deleteWs.error)}</div>
          )}
        </div>
      )}
    </div>
  );
}
