import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api, getWorkspace } from '../api.js';

interface Session {
  id: string;
  status: string;
  turnCount: number;
  tokensIn: number;
  tokensOut: number;
  lastActivityAt: string;
}
interface Item {
  id: string;
  itemType: string;
  role: string | null;
  toolName: string | null;
  content: string | null;
}
interface Round {
  id: string;
  turnNo: number;
  roundNo: number;
  httpStatus: number | null;
  latencyMs: number | null;
  tokensIn: number | null;
  tokensOut: number | null;
  requestJson: unknown;
}

export function Conversations() {
  const ws = getWorkspace();
  const [selected, setSelected] = useState<string | null>(null);
  const [showTrace, setShowTrace] = useState(false);

  const list = useQuery({
    queryKey: ['conversations', ws],
    queryFn: () => api.get<{ sessions: Session[] }>('/conversations'),
  });
  const detail = useQuery({
    queryKey: ['conversation', ws, selected],
    queryFn: () => api.get<{ items: Item[]; rounds: Round[] }>(`/conversations/${selected}`),
    enabled: Boolean(selected),
  });

  return (
    <div>
      <h1>Conversations</h1>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.4fr', gap: 16 }}>
        <div className="card">
          <table>
            <tbody>
              {list.data?.sessions.map((s) => (
                <tr key={s.id} style={{ cursor: 'pointer' }} onClick={() => setSelected(s.id)}>
                  <td>
                    <span className={`pill ${s.status === 'flagged' ? 'flagged' : ''}`}>{s.status}</span>
                  </td>
                  <td>{s.turnCount} turns</td>
                  <td className="muted">{s.tokensIn + s.tokensOut} tok</td>
                  <td className="muted">{new Date(s.lastActivityAt).toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="card">
          {!selected && <p className="muted">Select a conversation.</p>}
          {detail.data && (
            <>
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <h2>Timeline</h2>
                <button onClick={() => setShowTrace((v) => !v)}>
                  {showTrace ? 'Hide trace' : 'Show trace'}
                </button>
              </div>
              <div className="timeline">
                {detail.data.items.map((i) => (
                  <div key={i.id} className={`item ${i.itemType} ${i.role ?? ''}`}>
                    <div className="muted" style={{ fontSize: 12 }}>
                      {i.role ?? i.itemType}
                      {i.toolName ? ` · ${i.toolName}` : ''}
                    </div>
                    <div>{i.content ?? <em className="muted">(no text)</em>}</div>
                  </div>
                ))}
              </div>

              <h3>Rounds</h3>
              <table>
                <thead>
                  <tr>
                    <th>Turn/Round</th>
                    <th>HTTP</th>
                    <th>Latency</th>
                    <th>Tokens</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.data.rounds.map((r) => (
                    <tr key={r.id}>
                      <td>
                        {r.turnNo}/{r.roundNo}
                      </td>
                      <td>{r.httpStatus}</td>
                      <td>{r.latencyMs}ms</td>
                      <td>
                        {r.tokensIn ?? 0}↑ {r.tokensOut ?? 0}↓
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {showTrace && (
                <pre>{JSON.stringify(detail.data.rounds.map((r) => r.requestJson), null, 2)}</pre>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
