import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api, getWorkspace } from '../api.js';

interface Lead {
  id: string;
  name: string | null;
  email: string | null;
  phone: string | null;
  note: string | null;
  status: string;
  createdAt: string;
}

export function Leads() {
  const ws = getWorkspace();
  const qc = useQueryClient();
  const leads = useQuery({
    queryKey: ['leads', ws],
    queryFn: () => api.get<{ leads: Lead[] }>('/leads'),
  });
  const setStatus = useMutation({
    mutationFn: ({ id, status }: { id: string; status: string }) => api.patch(`/leads/${id}`, { status }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['leads', ws] }),
  });

  return (
    <div>
      <h1>Leads</h1>
      <table>
        <thead>
          <tr>
            <th>Name</th>
            <th>Email</th>
            <th>Phone</th>
            <th>Note</th>
            <th>Status</th>
            <th>When</th>
          </tr>
        </thead>
        <tbody>
          {leads.data?.leads.map((l) => (
            <tr key={l.id}>
              <td>{l.name}</td>
              <td>{l.email}</td>
              <td>{l.phone}</td>
              <td className="muted">{l.note}</td>
              <td>
                <select
                  value={l.status}
                  onChange={(e) => setStatus.mutate({ id: l.id, status: e.target.value })}
                >
                  <option value="new">new</option>
                  <option value="contacted">contacted</option>
                  <option value="closed">closed</option>
                </select>
              </td>
              <td className="muted">{new Date(l.createdAt).toLocaleString()}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {!leads.data?.leads.length && <p className="muted">No leads yet.</p>}
    </div>
  );
}
