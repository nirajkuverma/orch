import { useQuery } from '@tanstack/react-query';
import { Routes, Route, Navigate } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { api, setWorkspace, type Me } from './api.js';
import { Login } from './screens/Login.js';
import { Layout } from './components/Layout.js';
import { Dashboard } from './screens/Dashboard.js';
import { Install } from './screens/Install.js';
import { Provider } from './screens/Provider.js';
import { Knowledge } from './screens/Knowledge.js';
import { Tools } from './screens/Tools.js';
import { Conversations } from './screens/Conversations.js';
import { Leads } from './screens/Leads.js';
import { Settings } from './screens/Settings.js';
import { Team } from './screens/Team.js';

export function App() {
  const me = useQuery<Me>({ queryKey: ['me'], queryFn: () => api.me() });

  if (me.isLoading) return <div className="main">Loading…</div>;
  if (me.isError || !me.data) return <Login onDone={() => me.refetch()} />;
  return <Shell me={me.data} />;
}

function Shell({ me }: { me: Me }) {
  const first = me.memberships[0]?.workspaceId ?? '';
  const [ws, setWs] = useState(first);
  // Set synchronously so child screen queries carry the workspace header on
  // their first fetch; the effect keeps module state in step on changes.
  if (ws) setWorkspace(ws);
  useEffect(() => {
    if (ws) setWorkspace(ws);
  }, [ws]);

  if (me.memberships.length === 0) {
    return (
      <div className="main">
        <div className="card">You are not a member of any workspace yet.</div>
      </div>
    );
  }

  return (
    <Layout me={me} ws={ws} onWorkspace={setWs}>
      <Routes>
        <Route path="/" element={<Dashboard />} />
        <Route path="/install" element={<Install />} />
        <Route path="/provider" element={<Provider />} />
        <Route path="/knowledge" element={<Knowledge />} />
        <Route path="/tools" element={<Tools />} />
        <Route path="/conversations" element={<Conversations />} />
        <Route path="/leads" element={<Leads />} />
        <Route path="/settings" element={<Settings />} />
        <Route path="/team" element={<Team me={me} />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Layout>
  );
}
