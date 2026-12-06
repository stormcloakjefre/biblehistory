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
