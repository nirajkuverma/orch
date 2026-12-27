import { NavLink, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { api, ApiError, type Me } from '../api.js';
import { useState, type FormEvent, type ReactNode } from 'react';

const NAV = [
  ['/', 'Dashboard'],
  ['/install', 'Install'],
  ['/provider', 'Provider'],
  ['/knowledge', 'Knowledge'],
  ['/tools', 'Tools'],
  ['/conversations', 'Conversations'],
  ['/leads', 'Leads'],
  ['/settings', 'Settings'],
  ['/team', 'Team & privacy'],
] as const;

export function Layout({
  me,
  ws,
  onWorkspace,
  children,
}: {
  me: Me;
  ws: string;
  onWorkspace: (id: string) => void;
  children: ReactNode;
}) {
  const nav = useNavigate();
  const qc = useQueryClient();

  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function logout() {
    await api.logout();
    await qc.invalidateQueries();
    nav('/');
    location.reload();
  }

  async function createClient(e: FormEvent) {
    e.preventDefault();
    const name = newName.trim();
    if (!name || busy) return;
    setBusy(true);
    setErr(null);
    try {
      const res = await api.createWorkspace(name);
      // Refresh the membership list so the new client appears in the switcher,
      // then switch to it.
      await qc.refetchQueries({ queryKey: ['me'] });
      onWorkspace(res.workspace.id);
      void qc.invalidateQueries();
      setNewName('');
      setAdding(false);
      nav('/');
    } catch (e2) {
      setErr(e2 instanceof ApiError ? e2.message : 'Could not create client');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="layout">
      <aside className="sidebar">
        <h1>Orc Admin</h1>
        <select
          className="wsselect"
          value={ws}
          onChange={(e) => {
            onWorkspace(e.target.value);
            void qc.invalidateQueries();
          }}
        >
          {me.memberships.map((m) => (
            <option key={m.workspaceId} value={m.workspaceId}>
              {m.name} ({m.role})
            </option>
          ))}
        </select>

        {adding ? (
          <form onSubmit={(e) => void createClient(e)} style={{ margin: '6px 0 2px' }}>
            <input
              autoFocus
              placeholder="New client name"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              style={{ width: '100%', boxSizing: 'border-box', marginBottom: 6 }}
            />
            <div style={{ display: 'flex', gap: 6 }}>
              <button type="submit" disabled={busy}>
                {busy ? 'Creating…' : 'Create'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setAdding(false);
                  setErr(null);
                  setNewName('');
                }}
              >
                Cancel
              </button>
            </div>
            {err && (
              <div style={{ color: '#b91c1c', fontSize: 12, marginTop: 6 }}>{err}</div>
            )}
          </form>
        ) : (
          <button
            type="button"
            onClick={() => setAdding(true)}
            style={{ margin: '6px 0 2px', width: '100%' }}
          >
            + New client
          </button>
        )}

        <nav>
          {NAV.map(([to, label]) => (
            <NavLink key={to} to={to} end={to === '/'}>
              {label}
            </NavLink>
          ))}
        </nav>
        <div style={{ marginTop: 24 }}>
          <div className="muted" style={{ fontSize: 13, marginBottom: 6 }}>
            {me.user.email}
          </div>
          <button onClick={() => void logout()}>Log out</button>
        </div>
      </aside>
      <main className="main">{children}</main>
    </div>
  );
}
