export interface User {
  id: string;
  email: string;
  display_name: string;
  role: 'owner' | 'member';
}

/** The server could not be reached at all (offline, or the server is down). */
export class NetworkError extends Error {}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new NetworkError('network');
  }
  if (res.status >= 502 && res.status <= 504) throw new NetworkError('server unavailable');
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, (data as { error?: string }).error ?? 'error');
  return data as T;
}

/** The signed-in user, or null when there is no valid session. */
export async function fetchMe(): Promise<User | null> {
  try {
    return (await request<{ user: User }>('GET', '/api/me')).user;
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) return null;
    throw e;
  }
}

export async function login(email: string, password: string): Promise<User> {
  return (await request<{ user: User }>('POST', '/api/auth/login', { email, password })).user;
}

export function logout(): Promise<void> {
  return request('POST', '/api/auth/logout');
}

// ------------------------------------------------------------ library (reader)

export interface Edition {
  id: string;
  title: string;
  abbreviation: string | null;
  language: string;
  versification: string | null;
  license_status: string;
  license_name: string | null;
  license_url: string | null;
  rights_note: string | null;
  attribution_text: string | null;
  text_locked: boolean;
  source_url: string | null;
  private: boolean;
  work_title: string;
  work_kind: string;
}

export interface Section {
  id: string;
  parent_id: string | null;
  kind: string;
  label: string | null;
  title: string | null;
  canon_ref: string | null;
  has_text: boolean;
}

export interface Markup {
  start: number;
  end: number;
  type: string;
  attrs?: Record<string, string>;
}

export interface Passage {
  id: string;
  passage_key: string;
  kind: 'verse' | 'paragraph' | 'heading' | 'line' | 'note' | 'block';
  text: string;
  markup: Markup[];
  text_version: number;
  page_start: number | null;
  page_end: number | null;
  page_breaks: { offset: number; page_index: number }[];
  canon_ref: string | null;
}

export const fetchEditions = () =>
  request<{ editions: Edition[] }>('GET', '/api/library/editions').then((r) => r.editions);
export const fetchSections = (editionId: string) =>
  request<{ sections: Section[] }>('GET', `/api/library/editions/${editionId}/sections`).then(
    (r) => r.sections,
  );
export const fetchPassages = (editionId: string, sectionId: string) =>
  request<{ passages: Passage[]; pages: Record<string, string | null> }>(
    'GET',
    `/api/library/editions/${editionId}/sections/${sectionId}/passages`,
  );

export interface Located {
  section_id: string;
  passage_key: string | null;
  label: string;
  mapped_to: string | null;
}

export const locate = (editionId: string, ref: string) =>
  request<Located>(
    'GET',
    `/api/library/editions/${editionId}/locate?ref=${encodeURIComponent(ref)}`,
  );

export interface SearchHit {
  id: string;
  edition_id: string;
  section_id: string;
  passage_key: string;
  kind: string;
  abbreviation: string | null;
  edition_title: string;
  section_label: string | null;
  section_ref: string | null;
  parent_label: string | null;
  snippet: string;
}

export const searchLibrary = (q: string, editionId?: string) =>
  request<{ hits: SearchHit[]; counts: Record<string, number> }>(
    'GET',
    `/api/library/search?q=${encodeURIComponent(q)}${editionId ? `&edition=${editionId}` : ''}`,
  );

export interface ExternalResource {
  id: string;
  collection: string | null;
  author: string;
  tradition: string | null;
  themes: string | null;
  works: string | null;
  rights_status: 'in_copyright' | 'unverified' | 'public_domain_candidate';
  rights_note: string | null;
  provider: string | null;
  url: string | null;
  priority: string | null;
}

export const fetchElsewhere = () =>
  request<{ resources: ExternalResource[] }>('GET', '/api/library/elsewhere').then(
    (r) => r.resources,
  );

// ------------------------------------------------------------ document versions
export interface Revision {
  id: string;
  version: number;
  reason:
    | 'autosnapshot'
    | 'manual'
    | 'before_restore'
    | 'before_merge'
    | 'before_ai_accept'
    | 'import';
  label: string | null;
  created_at: string;
  words: number;
  preview: string;
}
export const fetchRevisions = (docId: string) =>
  request<{ revisions: Revision[] }>('GET', `/api/docs/${docId}/revisions`).then(
    (r) => r.revisions,
  );
export const fetchRevision = (docId: string, revisionId: string) =>
  request<{ content: Record<string, unknown>; content_text: string }>(
    'GET',
    `/api/docs/${docId}/revisions/${revisionId}`,
  );
export const saveRevision = (docId: string, reason: 'manual' | 'before_restore', label?: string) =>
  request<{ ok: true }>('POST', `/api/docs/${docId}/revisions`, { reason, label });

// ------------------------------------------------------------ offline downloads
/** A whole edition for the device (local/offline.ts), and its size as downloaded. */
export async function fetchPackage<T>(editionId: string): Promise<{ pkg: T; bytes: number }> {
  let res: Response;
  try {
    res = await fetch(`/api/library/editions/${editionId}/package`, { credentials: 'same-origin' });
  } catch {
    throw new NetworkError('network');
  }
  if (res.status >= 502 && res.status <= 504) throw new NetworkError('server unavailable');
  if (!res.ok) throw new ApiError(res.status, 'error');
  const text = await res.text();
  return { pkg: JSON.parse(text) as T, bytes: new TextEncoder().encode(text).length };
}
export const fetchPackageVersions = (ids: string[]) =>
  request<{ versions: Record<string, string> }>(
    'GET',
    `/api/library/package-versions?ids=${ids.join(',')}`,
  ).then((r) => r.versions);
