/**
 * Admin API client (spec §14.4). Uses the session cookie (credentials:include),
 * sends the double-submit CSRF token on mutations and the active workspace id on
 * workspace-scoped routes. Secrets are write-only and never returned.
 */

export interface Me {
  user: { id: string; email: string; name: string };
  csrfToken: string;
  memberships: { workspaceId: string; name: string; role: string }[];
}

let csrfToken = '';
let workspaceId = '';

export function setCsrf(token: string): void {
  csrfToken = token;
}
export function setWorkspace(id: string): void {
  workspaceId = id;
}
export function getWorkspace(): string {
  return workspaceId;
}

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (method !== 'GET') headers['x-csrf-token'] = csrfToken;
  if (workspaceId) headers['x-workspace-id'] = workspaceId;
  const res = await fetch(`/v1/admin${path}`, {
    method,
    headers,
    credentials: 'include',
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  const json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  if (!res.ok || json.ok === false) {
    throw new ApiError(
      res.status,
      String(json.error ?? 'error'),
      String(json.message ?? res.statusText),
    );
  }
  return json as T;
}

export const api = {
  get: <T>(p: string) => request<T>('GET', p),
  post: <T>(p: string, b?: unknown) => request<T>('POST', p, b ?? {}),
  patch: <T>(p: string, b?: unknown) => request<T>('PATCH', p, b ?? {}),
  del: <T>(p: string) => request<T>('DELETE', p),

  async login(email: string, password: string): Promise<Me> {
    const res = await fetch('/v1/admin/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ email, password }),
    });
    const json = (await res.json()) as { ok: boolean; user?: Me['user']; csrfToken?: string; error?: string };
    if (!res.ok || !json.ok || !json.user) {
      throw new ApiError(res.status, json.error ?? 'login_failed', 'Login failed');
    }
    csrfToken = json.csrfToken ?? '';
    const me = await request<Me>('GET', '/me');
    return me;
  },

  async me(): Promise<Me> {
    const me = await request<Me>('GET', '/me');
    csrfToken = me.csrfToken;
    return me;
  },

  async logout(): Promise<void> {
    await request('POST', '/auth/logout');
  },

  /** Provider presets (bodyTemplate + responseMap per API style). */
  async getPresets(): Promise<Record<string, { style: string; bodyTemplate: string; responseMap: unknown }>> {
    const r = await request<{ presets: Record<string, { style: string; bodyTemplate: string; responseMap: unknown }> }>(
      'GET',
      '/provider/presets',
    );
    return r.presets;
  },

  /** Store (or overwrite) a workspace secret. Write-only; never read back. */
  async putSecret(name: string, value: string): Promise<void> {
    await request('PUT', `/secrets/${name}`, { value });
  },

  /** Create a provider profile from a preset, wiring the API key as a secret
   *  header. Stores the key under `api_key` first, then references it. */
  async createProvider(input: {
    name: string;
    url: string;
    style: string;
    model: string;
    apiKey: string;
    instructions?: string;
    preset: { bodyTemplate: string; responseMap: unknown };
  }): Promise<{ profile: { id: string } }> {
    await this.putSecret('api_key', input.apiKey);
    const bodyTemplate = input.preset.bodyTemplate.replace(/MODEL_NAME/g, input.model);
    return request<{ profile: { id: string } }>('POST', '/profiles', {
      name: input.name,
      url: input.url,
      style: input.style,
      bodyTemplate,
      responseMap: input.preset.responseMap,
      headers: [
        { key: 'authorization', value: 'Bearer {{secret.api_key}}', enabled: true, is_secret: true },
      ],
      instructions: input.instructions,
    });
  },

  /** Create a new client workspace. The slug is derived from the name (with a
   *  short random suffix so same-named clients never collide). */
  async createWorkspace(name: string): Promise<{ workspace: { id: string } }> {
    const base =
      name.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'client';
    const slug = `${base}-${Math.random().toString(36).slice(2, 6)}`;
    return request<{ workspace: { id: string } }>('POST', '/workspaces', { name, slug });
  },

  /** Members of the active workspace. */
  async listMembers(): Promise<{ userId: string; email: string; name: string; role: string }[]> {
    const r = await request<{ members: { userId: string; email: string; name: string; role: string }[] }>(
      'GET',
      `/workspaces/${workspaceId}/members`,
    );
    return r.members;
  },

  /** Add an existing account (by email) to the active workspace. */
  async addMember(email: string, role: string): Promise<void> {
    await request('POST', `/workspaces/${workspaceId}/members`, { email, role });
  },

  /** Remove a member from the active workspace (refused for the sole owner). */
  async removeMember(userId: string): Promise<void> {
    await request('DELETE', `/workspaces/${workspaceId}/members/${userId}`);
  },

  /** Delete the active client (workspace) and everything it owns. Irreversible. */
  async deleteWorkspace(): Promise<void> {
    await request('DELETE', `/workspaces/${workspaceId}`);
  },

  /** Delete a login account entirely. `purgeAudit` also erases its audit trail. */
  async deleteUser(userId: string, purgeAudit: boolean): Promise<void> {
    await request('DELETE', `/users/${userId}${purgeAudit ? '?purge_audit=true' : ''}`);
  },

  /** Erase one widget visitor's data (sessions, messages, leads) by any of
   *  session id / email / IP hash, scoped to the active workspace. */
  async erasePrivacy(selector: {
    session_public_id?: string;
    email?: string;
    ip_hash?: string;
  }): Promise<{ sessionsDeleted: number; leadsDeleted: number }> {
    return request<{ sessionsDeleted: number; leadsDeleted: number }>(
      'POST',
      '/privacy/erase',
      selector,
    );
  },

  /** Upload a document via multipart (not JSON). */
  async uploadDocument(file: File, title?: string): Promise<{ documentId: string; duplicate: boolean }> {
    const form = new FormData();
    form.append('file', file);
    if (title) form.append('title', title);
    const res = await fetch('/v1/admin/documents', {
      method: 'POST',
      headers: { 'x-csrf-token': csrfToken, 'x-workspace-id': workspaceId },
      credentials: 'include',
      body: form,
    });
    const json = (await res.json()) as { ok: boolean; documentId?: string; duplicate?: boolean; error?: string };
    if (!res.ok || !json.ok) throw new ApiError(res.status, json.error ?? 'upload_failed', 'Upload failed');
    return { documentId: json.documentId!, duplicate: Boolean(json.duplicate) };
  },
};
