import { NavLink, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { api, type Me } from '../api.js';
import type { ReactNode } from 'react';

const NAV = [
  ['/', 'Dashboard'],
  ['/install', 'Install'],
  ['/provider', 'Provider'],
  ['/knowledge', 'Knowledge'],
  ['/tools', 'Tools'],
  ['/conversations', 'Conversations'],
  ['/leads', 'Leads'],
  ['/settings', 'Settings'],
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

  async function logout() {
    await api.logout();
    await qc.invalidateQueries();
    nav('/');
    location.reload();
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
