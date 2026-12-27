import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api, getWorkspace } from '../api.js';

type Settings = Record<string, unknown>;

/** A pragmatic settings editor: the key fields a workspace owner touches most. */
const FIELDS: {
  key: string;
  label: string;
  type: 'text' | 'bool' | 'number' | 'color' | 'select';
  options?: { value: string; label: string }[];
}[] = [
  { key: 'enabled', label: 'Chat enabled', type: 'bool' },
  { key: 'title', label: 'Title', type: 'text' },
  { key: 'greeting', label: 'Greeting', type: 'text' },
  { key: 'placeholder', label: 'Input placeholder', type: 'text' },
  {
    key: 'theme',
    label: 'Theme',
    type: 'select',
    options: [
      { value: 'auto', label: 'Auto (follow visitor’s system)' },
      { value: 'light', label: 'Light' },
      { value: 'dark', label: 'Dark' },
    ],
  },
  { key: 'primary_color', label: 'Primary colour', type: 'color' },
  { key: 'consent_enabled', label: 'Consent card', type: 'bool' },
  { key: 'consent_text', label: 'Consent text', type: 'text' },
  { key: 'max_messages_per_session', label: 'Max messages / session', type: 'number' },
  { key: 'session_retention_days', label: 'Session retention (days)', type: 'number' },
  { key: 'store_ip_hash', label: 'Store hashed IP', type: 'bool' },
];

export function Settings() {
  const ws = getWorkspace();
  const qc = useQueryClient();
  const settings = useQuery({
    queryKey: ['settings', ws],
    queryFn: () => api.get<{ settings: Settings }>('/settings'),
  });
  const [draft, setDraft] = useState<Settings>({});
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (settings.data) setDraft(settings.data.settings);
  }, [settings.data]);

  const save = useMutation({
    mutationFn: () => {
      const patch: Settings = {};
      for (const f of FIELDS) patch[f.key] = draft[f.key];
      return api.patch('/settings', patch);
    },
    onSuccess: () => {
      setSaved(true);
      void qc.invalidateQueries({ queryKey: ['settings', ws] });
      setTimeout(() => setSaved(false), 2000);
    },
  });

  function set(key: string, value: unknown) {
    setDraft((d) => ({ ...d, [key]: value }));
  }

  return (
    <div>
      <h1>Settings</h1>
      <div className="card" style={{ maxWidth: 560 }}>
        {FIELDS.map((f) => (
          <div className="field" key={f.key}>
            <label>{f.label}</label>
            {f.type === 'bool' ? (
              <input
                type="checkbox"
                checked={Boolean(draft[f.key])}
                onChange={(e) => set(f.key, e.target.checked)}
                style={{ width: 'auto' }}
              />
            ) : f.type === 'number' ? (
              <input
                type="number"
                value={Number(draft[f.key] ?? 0)}
                onChange={(e) => set(f.key, Number(e.target.value))}
              />
            ) : f.type === 'color' ? (
              <input
                type="color"
                value={String(draft[f.key] ?? '#2563eb')}
                onChange={(e) => set(f.key, e.target.value)}
                style={{ width: 60, height: 36, padding: 2 }}
              />
            ) : f.type === 'select' ? (
              <select
                value={String(draft[f.key] ?? f.options?.[0]?.value ?? '')}
                onChange={(e) => set(f.key, e.target.value)}
              >
                {f.options?.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            ) : (
              <input value={String(draft[f.key] ?? '')} onChange={(e) => set(f.key, e.target.value)} />
            )}
          </div>
        ))}
        <button className="primary" onClick={() => save.mutate()} disabled={save.isPending}>
          Save
        </button>
        {saved && <span className="ok" style={{ marginLeft: 8 }}>Saved</span>}
      </div>
    </div>
  );
}
