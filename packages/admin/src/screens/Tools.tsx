import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api, getWorkspace } from '../api.js';

interface Tool {
  id: string;
  name: string;
  description: string;
  kind: string;
  isEnabled: boolean;
  consecutiveFailures: number;
}

export function Tools() {
  const ws = getWorkspace();
  const qc = useQueryClient();
  const tools = useQuery({
    queryKey: ['tools', ws],
    queryFn: () => api.get<{ tools: Tool[] }>('/tools'),
  });
  const toggle = useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) =>
      api.patch(`/tools/${id}`, { isEnabled: enabled }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['tools', ws] }),
  });

  return (
    <div>
      <h1>Tools</h1>
      <p className="muted">
        Built-in and webhook tools the model may call. A tool auto-disables after 3 consecutive
        failures; re-enable it here once fixed.
      </p>
      <table>
        <thead>
          <tr>
            <th>Name</th>
            <th>Kind</th>
            <th>Description</th>
            <th>Failures</th>
            <th>Enabled</th>
          </tr>
        </thead>
        <tbody>
          {tools.data?.tools.map((t) => (
            <tr key={t.id}>
              <td>
                <code>{t.name}</code>
              </td>
              <td>{t.kind}</td>
              <td>{t.description}</td>
              <td>{t.consecutiveFailures}</td>
              <td>
                <button onClick={() => toggle.mutate({ id: t.id, enabled: !t.isEnabled })}>
                  {t.isEnabled ? 'Disable' : 'Enable'}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
