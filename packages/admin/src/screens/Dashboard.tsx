import { useQuery } from '@tanstack/react-query';
import { api, getWorkspace } from '../api.js';

interface Summary {
  sessions: number;
  flagged: number;
  tokensIn: number;
  tokensOut: number;
  costMicros: number;
  leads: number;
}
interface Unanswered {
  sessionId: string;
  question: string;
  at: string;
}

export function Dashboard() {
  const ws = getWorkspace();
  const summary = useQuery({
    queryKey: ['summary', ws],
    queryFn: () => api.get<{ summary: Summary }>('/reports/summary'),
  });
  const unanswered = useQuery({
    queryKey: ['unanswered', ws],
    queryFn: () => api.get<{ unanswered: Unanswered[] }>('/reports/unanswered'),
  });

  const s = summary.data?.summary;
  return (
    <div>
      <h1>Dashboard</h1>
      <div className="tiles">
        <Tile n={s?.sessions ?? 0} l="Conversations" />
        <Tile n={s?.flagged ?? 0} l="Flagged" />
        <Tile n={s?.leads ?? 0} l="Leads" />
        <Tile n={(s?.tokensIn ?? 0) + (s?.tokensOut ?? 0)} l="Tokens" />
        <Tile n={`$${((s?.costMicros ?? 0) / 1_000_000).toFixed(2)}`} l="Cost" />
      </div>
      <div className="card">
        <h2>Unanswered questions</h2>
        {unanswered.data?.unanswered.length ? (
          <table>
            <tbody>
              {unanswered.data.unanswered.map((u) => (
                <tr key={u.sessionId}>
                  <td>{u.question}</td>
                  <td className="muted">{new Date(u.at).toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="muted">No unanswered questions yet.</p>
        )}
      </div>
    </div>
  );
}

function Tile({ n, l }: { n: number | string; l: string }) {
  return (
    <div className="tile">
      <div className="n">{n}</div>
      <div className="l">{l}</div>
    </div>
  );
}
