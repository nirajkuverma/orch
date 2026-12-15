import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, getWorkspace } from '../api.js';

interface WidgetKey {
  id: string;
  publicKey: string;
  allowedOriginsJson: string[];
  isActive: boolean;
}

export function Install() {
  const ws = getWorkspace();
  const qc = useQueryClient();
  const keys = useQuery({
    queryKey: ['widget-keys', ws],
    queryFn: () => api.get<{ keys: WidgetKey[] }>('/widget-keys'),
  });
  const [origins, setOrigins] = useState('');

  const create = useMutation({
    mutationFn: () =>
      api.post('/widget-keys', {
        allowedOrigins: origins.split(',').map((s) => s.trim()).filter(Boolean),
      }),
    onSuccess: () => {
      setOrigins('');
      void qc.invalidateQueries({ queryKey: ['widget-keys', ws] });
    },
  });

  const base = location.origin;
  return (
    <div>
      <h1>Install</h1>
      <div className="card">
        <h2>Create a widget key</h2>
        <div className="field">
          <label>Allowed origins (comma-separated, e.g. https://example.com)</label>
          <input value={origins} onChange={(e) => setOrigins(e.target.value)} placeholder="https://example.com" />
        </div>
        <button className="primary" onClick={() => create.mutate()} disabled={create.isPending}>
          Create key
        </button>
      </div>

      {keys.data?.keys.map((k) => (
        <div className="card" key={k.id}>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <code>{k.publicKey}</code>
            <span className={`pill ${k.isActive ? '' : 'flagged'}`}>{k.isActive ? 'active' : 'disabled'}</span>
          </div>
          <p className="muted">Origins: {k.allowedOriginsJson.join(', ') || '(none)'}</p>
          <h3>Snippet</h3>
          <pre>{`<script src="${base}/widget/v1/orc-chat.js" async
  data-orc-key="${k.publicKey}"
  data-orc-base="${base}"></script>`}</pre>
        </div>
      ))}
    </div>
  );
}
