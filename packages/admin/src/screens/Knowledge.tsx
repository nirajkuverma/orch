import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { api, getWorkspace } from '../api.js';

interface Doc {
  id: string;
  title: string;
  filename: string;
  status: string;
  chunkCount: number;
  isPublished: boolean;
  error: string | null;
}
interface SearchHit {
  documentTitle: string;
  excerpt: string;
  score: number;
}

export function Knowledge() {
  const ws = getWorkspace();
  const qc = useQueryClient();
  const docs = useQuery({
    queryKey: ['docs', ws],
    queryFn: () => api.get<{ documents: Doc[] }>('/documents'),
  });
  const fileRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [decision, setDecision] = useState('');

  const upload = useMutation({
    mutationFn: (file: File) => api.uploadDocument(file),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['docs', ws] }),
  });

  const search = useMutation({
    mutationFn: () => api.post<{ decision: string; hits: SearchHit[] }>('/knowledge/search', { query }),
    onSuccess: (r) => {
      setHits(r.hits);
      setDecision(r.decision);
    },
  });

  return (
    <div>
      <h1>Knowledge</h1>
      <div className="card">
        <h2>Upload a document</h2>
        <input ref={fileRef} type="file" />
        <button
          className="primary"
          style={{ marginLeft: 8 }}
          disabled={upload.isPending}
          onClick={() => {
            const f = fileRef.current?.files?.[0];
            if (f) upload.mutate(f);
          }}
        >
          Upload
        </button>
      </div>

      <div className="card">
        <h2>Search tester</h2>
        <div className="row">
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Ask something…" />
          <button onClick={() => search.mutate()}>Search</button>
        </div>
        {decision && <p className="muted">decision: {decision}</p>}
        {hits.map((hitr, i) => (
          <div className="card" key={i}>
            <strong>{hitr.documentTitle}</strong> <span className="muted">({hitr.score})</span>
            <p>{hitr.excerpt}</p>
          </div>
        ))}
      </div>

      <div className="card">
        <h2>Documents</h2>
        <table>
          <thead>
            <tr>
              <th>Title</th>
              <th>Status</th>
              <th>Chunks</th>
              <th>Published</th>
            </tr>
          </thead>
          <tbody>
            {docs.data?.documents.map((d) => (
              <tr key={d.id}>
                <td>{d.title}</td>
                <td>
                  {d.status === 'failed' ? (
                    <span className="pill flagged" title={d.error ?? ''}>
                      failed
                    </span>
                  ) : (
                    <span className="pill">{d.status}</span>
                  )}
                </td>
                <td>{d.chunkCount}</td>
                <td>{d.isPublished ? 'yes' : 'no'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
