import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, getWorkspace } from '../api.js';

interface Profile {
  id: string;
  name: string;
  isActive: boolean;
  style: string;
  url: string;
  lastSendOkAt: string | null;
  version: number;
}

export function Provider() {
  const ws = getWorkspace();
  const qc = useQueryClient();
  const profiles = useQuery({
    queryKey: ['profiles', ws],
    queryFn: () => api.get<{ profiles: Profile[] }>('/profiles'),
  });
  const [sample, setSample] = useState('How much is the Business plan?');
  const [result, setResult] = useState<string>('');

  const presets = useQuery({ queryKey: ['presets'], queryFn: () => api.getPresets() });

  // New-provider form (DeepSeek defaults; DeepSeek is OpenAI-compatible → Chat).
  const [showNew, setShowNew] = useState(false);
  const [np, setNp] = useState({
    name: 'DeepSeek',
    style: 'chat',
    url: 'https://api.deepseek.com/chat/completions',
    model: 'deepseek-chat',
    apiKey: '',
    instructions:
      'You are a helpful assistant for this website. Answer using the knowledge base and cite sources. If the answer is not in the knowledge base, say you do not know.',
  });

  const invalidate = () => qc.invalidateQueries({ queryKey: ['profiles', ws] });

  const createProfile = useMutation({
    mutationFn: () => {
      const preset = presets.data?.[np.style];
      if (!preset) throw new Error('presets not loaded yet');
      return api.createProvider({
        name: np.name,
        url: np.url,
        style: np.style,
        model: np.model,
        apiKey: np.apiKey,
        instructions: np.instructions,
        preset: { bodyTemplate: preset.bodyTemplate, responseMap: preset.responseMap },
      });
    },
    onSuccess: () => {
      setShowNew(false);
      setNp((s) => ({ ...s, apiKey: '' }));
      setResult('Provider created. Click “Send once” on its row to test, then “Activate”.');
      void invalidate();
    },
    onError: (e: Error) => setResult(`Error: ${e.message}`),
  });

  const sendOnce = useMutation({
    mutationFn: (id: string) =>
      api.post<{ ok: boolean; response: { text?: string; error?: string } }>(`/profiles/${id}/send`, {
        message: sample,
      }),
    onSuccess: (r) => {
      setResult(r.response.text ?? r.response.error ?? '(no text)');
      void invalidate();
    },
    onError: (e: Error) => setResult(`Error: ${e.message}`),
  });
  const activate = useMutation({
    mutationFn: (id: string) => api.post(`/profiles/${id}/activate`),
    onSuccess: invalidate,
    onError: (e: Error) => setResult(`Error: ${e.message}`),
  });

  return (
    <div>
      <h1>Provider</h1>
      <p className="muted">
        The AI provider is a generic HTTP request. Run “Send once” successfully before activating a
        profile. Editing the request/body/response map lives in the full editor; this view manages
        activation and a quick test.
      </p>
      <div className="field" style={{ maxWidth: 480 }}>
        <label>Sample message for “Send once”</label>
        <input value={sample} onChange={(e) => setSample(e.target.value)} />
      </div>

      {showNew ? (
        <form
          className="card"
          style={{ maxWidth: 560, display: 'grid', gap: 10 }}
          onSubmit={(e) => {
            e.preventDefault();
            if (!createProfile.isPending) createProfile.mutate();
          }}
        >
          <h3 style={{ margin: 0 }}>Add provider</h3>
          <div className="field">
            <label>Name</label>
            <input value={np.name} onChange={(e) => setNp({ ...np, name: e.target.value })} />
          </div>
          <div className="field">
            <label>API style</label>
            <select value={np.style} onChange={(e) => setNp({ ...np, style: e.target.value })}>
              <option value="chat">Chat Completions (OpenAI-compatible — DeepSeek, Groq, …)</option>
              <option value="responses">Responses (OpenAI)</option>
              <option value="messages">Messages (Anthropic)</option>
            </select>
          </div>
          <div className="field">
            <label>Endpoint URL</label>
            <input value={np.url} onChange={(e) => setNp({ ...np, url: e.target.value })} />
          </div>
          <div className="field">
            <label>Model</label>
            <input value={np.model} onChange={(e) => setNp({ ...np, model: e.target.value })} />
          </div>
          <div className="field">
            <label>API key (stored write-only as a secret)</label>
            <input
              type="password"
              autoComplete="off"
              placeholder="sk-…"
              value={np.apiKey}
              onChange={(e) => setNp({ ...np, apiKey: e.target.value })}
            />
          </div>
          <div className="field">
            <label>System instructions</label>
            <textarea
              rows={3}
              value={np.instructions}
              onChange={(e) => setNp({ ...np, instructions: e.target.value })}
            />
          </div>
          <div className="row">
            <button
              type="submit"
              className="primary"
              disabled={createProfile.isPending || !np.name || !np.url || !np.model || !np.apiKey}
            >
              {createProfile.isPending ? 'Creating…' : 'Create provider'}
            </button>
            <button type="button" onClick={() => setShowNew(false)}>
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <button onClick={() => setShowNew(true)}>+ Add provider</button>
      )}

      {result && <pre>{result}</pre>}
      {profiles.data?.profiles.length ? (
        <table>
          <thead>
            <tr>
              <th>Name</th>
              <th>Style</th>
              <th>Status</th>
              <th>Send ok?</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {profiles.data.profiles.map((p) => (
              <tr key={p.id}>
                <td>{p.name}</td>
                <td>{p.style}</td>
                <td>{p.isActive ? <span className="pill">active</span> : '—'}</td>
                <td>{p.lastSendOkAt ? <span className="ok">yes</span> : <span className="muted">no</span>}</td>
                <td className="row">
                  <button onClick={() => sendOnce.mutate(p.id)}>Send once</button>
                  <button
                    className="primary"
                    disabled={!p.lastSendOkAt || p.isActive}
                    onClick={() => activate.mutate(p.id)}
                  >
                    Activate
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="muted">No provider profiles yet. Create one via the API or seed script.</p>
      )}
    </div>
  );
}
