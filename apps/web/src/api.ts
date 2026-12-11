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
    /** The rest of the error's body (e.g. a cost estimate). */
    readonly data: Record<string, unknown> = {},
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
  if (!res.ok)
    throw new ApiError(
      res.status,
      (data as { error?: string }).error ?? 'error',
      data as Record<string, unknown>,
    );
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
  /** One of your own uploads (your private shelf). */
  uploaded?: boolean;
  author?: string | null;
  work_title: string;
  work_kind: string;
  /** The source's own cover picture is kept (GET …/editions/:id/cover). */
  has_cover?: boolean;
  /** The library shelf it stands on ('Church History' …); none for uploads. */
  shelf?: string | null;
  /** A multi-volume work it belongs to, and which volume it is. */
  series?: string | null;
  volume?: string | null;
  /** When the work was written or first published, as the catalogue gives it. */
  date_display?: string | null;
  /** The importer's key for a library book ('npnf1-01', 'pg-josephus-war'); none for uploads. */
  catalogue_key?: string | null;
}

export interface Section {
  id: string;
  parent_id: string | null;
  kind: string;
  label: string | null;
  title: string | null;
  canon_ref: string | null;
  has_text: boolean;
  /** Length of the section's text in characters (absent for offline copies). */
  chars?: number;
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
  /** The English (KJV) reference, where this Bible numbers the verse differently (Septuagint Psalms). */
  kjv_ref?: string;
  /** Where its lines sit on the original pages (PDFs, 3.1). Only from the server. */
  geometry?: import('@rlw/core').LineBox[] | null;
  /** 'ocr_unreviewed' for text recognition's unchecked text (3.2). */
  text_status?: 'as_ingested' | 'ocr_unreviewed' | 'user_corrected' | 'verified';
  /** Text recognition's confidence, 0–1. */
  ocr_confidence?: number | null;
}

export const fetchEditions = () =>
  request<{ editions: Edition[] }>('GET', '/api/library/editions').then((r) => r.editions);
export const fetchSections = (editionId: string) =>
  request<{ sections: Section[] }>('GET', `/api/library/editions/${editionId}/sections`).then(
    (r) => r.sections,
  );
export const fetchPassages = (editionId: string, sectionId: string) =>
  request<{
    passages: Passage[];
    pages: Record<string, string | null>;
    /** Page sizes in PDF points, by page index (3.1). */
    page_sizes?: Record<string, [number, number]>;
  }>('GET', `/api/library/editions/${editionId}/sections/${sectionId}/passages`);

export interface Located {
  section_id: string;
  passage_key: string | null;
  label: string;
  mapped_to: string | null;
}

/** `from`: the edition whose numbering `ref` is in, when not English (KJV) numbering. */
export const locate = (editionId: string, ref: string, from?: string) =>
  request<Located>(
    'GET',
    `/api/library/editions/${editionId}/locate?ref=${encodeURIComponent(ref)}${from ? `&from=${from}` : ''}`,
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
  /** How it was found (4.1): by its words, by meaning, or both. Absent offline. */
  match?: 'words' | 'meaning' | 'both';
  /** For a match by meaning: the last passage of the stretch it covers. */
  end_passage_key?: string | null;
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

export interface GuideEdition {
  edition_id: string;
  abbreviation: string | null;
  title: string;
  language: string;
  section_id: string;
  passages: { id: string; passage_key: string; text: string }[];
}

export interface GuideMention {
  edition_id: string;
  abbreviation: string | null;
  edition_title: string;
  work_title: string;
  work_kind: string;
  author: string | null;
  section_id: string | null;
  section_label: string | null;
  section_title: string | null;
  passage_id: string;
  passage_key: string;
  text: string;
  /** Where the citation is in the paragraph's text. */
  span_start: number;
  /** Cites these verses, not the whole chapter or more. */
  exact: boolean;
}

/** The Passage Guide for a reference (a verse, a few verses or a chapter). */
/** A related passage, from the cross-reference dataset. */
export interface GuideCrossReference {
  /** A reference the guide can open ('Prov.8.22-30'). */
  ref: string;
  label: string;
  /** How strongly readers agree the passages are related. */
  votes: number;
  /** Its text in the Bible being read, when that Bible has it. */
  text: string | null;
  /** Where it is in that Bible (null when it has no such verse). */
  edition_id: string | null;
  section_id: string | null;
  passage_id: string | null;
}

export interface PassageGuide {
  label: string;
  editions: GuideEdition[];
  discussed: GuideMention[];
  cross_references: GuideCrossReference[];
  /** Built on this device from downloads, without the server. */
  offline?: boolean;
}

export const fetchGuide = (ref: string, editionId?: string | null) =>
  request<PassageGuide>(
    'GET',
    `/api/library/guide?ref=${encodeURIComponent(ref)}${editionId ? `&edition=${editionId}` : ''}`,
  );

/** A Strong's lexicon entry. */
export interface LexiconEntry {
  strong: string;
  lemma: string;
  transliteration: string | null;
  pronunciation: string | null;
  definition: string | null;
  kjv_usage: string | null;
  derivation: string | null;
  attribution: string;
}

export interface WordStudy {
  strong: string;
  entry: LexiconEntry | null;
  /** The Bible the uses are listed from. */
  edition: { edition_id: string; abbreviation: string | null; title: string } | null;
  /** Every Bible that marks this word, with how often it is used there. */
  editions: { edition_id: string; abbreviation: string | null; title: string; count: number }[];
  count: number;
  /** How that Bible renders the word, most often first. */
  renderings: { text: string; count: number }[];
  occurrences: {
    passage_id: string;
    section_id: string;
    passage_key: string;
    label: string;
    text: string;
    /** Where the word is in the verse (code points). */
    spans: [number, number][];
  }[];
  /** Built on this device from downloads, without the server. */
  offline?: boolean;
}

export const fetchWord = (strong: string, editionId?: string | null) =>
  request<WordStudy>(
    'GET',
    `/api/library/word?strong=${encodeURIComponent(strong)}${editionId ? `&edition=${editionId}` : ''}`,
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
export const fetchPackage = <T>(editionId: string) =>
  fetchLarge<T>(`/api/library/editions/${editionId}/package`);

/** A large download (an edition, the study pack), with its size in bytes. */
async function fetchLarge<T>(url: string): Promise<{ pkg: T; bytes: number }> {
  let res: Response;
  try {
    res = await fetch(url, { credentials: 'same-origin' });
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

export interface EditionHash {
  id: string;
  content_hash: string;
  passages: number;
  package_version: string;
}
export const fetchManifest = (ids: string[]) =>
  request<{ editions: EditionHash[] }>('GET', `/api/library/manifest?ids=${ids.join(',')}`).then(
    (r) => r.editions,
  );

// ------------------------------------------------------- personal uploads

export interface Upload {
  id: string;
  title: string;
  author: string | null;
  kind: string;
  format: 'text' | 'html' | 'epub' | 'pdf_text' | 'pdf_scanned';
  status: 'ingesting' | 'ready' | 'failed' | string;
  license_status: 'personal_copy' | 'public_domain' | 'open_license' | string;
  exclude_from_ai: boolean;
  bytes: number;
  filename: string | null;
  created_at: string;
  passages: number;
  error: string | null;
  /** A scan: waiting for, partway through, or finished with text recognition (3.2). */
  ocr?: {
    status: 'queued' | 'running' | 'ocr_done' | 'succeeded' | 'failed' | string;
    done: number | null;
    pages: number | null;
    confidence: number | null;
  } | null;
  /** How well it was read (3.4); for a ready upload. */
  quality?: UploadQuality | null;
  /** Being read again: 'running', 'queued' (a scan waiting) or 'ocr_done'. */
  rereading?: string | null;
}
export interface UploadQuality {
  pages: number;
  pages_without_text: number;
  unchecked: number;
  low_confidence: number;
  corrected: number;
  checked: number;
  with_positions: number;
  confidence: number | null;
  marks_need_review: number;
  last_read: {
    at: string;
    metrics: Partial<Record<string, number | boolean>>;
    warnings: string | null;
  } | null;
  last_failure: string | null;
}
export interface Shelf {
  uploads: Upload[];
  used: number;
  quota: number;
}

export interface UploadDetails {
  title?: string;
  author?: string;
  kind: string;
  language: 'en' | 'other';
  rights: 'personal_copy' | 'public_domain' | 'open_license';
  basis?: string;
  license_name?: string;
  license_url?: string;
  attribution?: string;
  exclude_ai: boolean;
}

export function fetchShelf(): Promise<Shelf> {
  return request('GET', '/api/uploads');
}

export function updateUpload(
  id: string,
  patch: { title?: string; author?: string | null; kind?: string; exclude_from_ai?: boolean },
): Promise<void> {
  return request('PATCH', `/api/uploads/${id}`, patch);
}

export function deleteUpload(id: string): Promise<void> {
  return request('DELETE', `/api/uploads/${id}`);
}

/**
 * Send a file to your shelf, reporting progress (0–1). Resolves with the new
 * upload's id; rejects with ApiError (409 already_uploaded carries the id in
 * `existing`) or NetworkError.
 */
export function sendUpload(
  file: File,
  details: UploadDetails,
  onProgress: (done: number) => void,
): Promise<string> {
  const params = new URLSearchParams({ filename: file.name });
  for (const [k, v] of Object.entries(details))
    if (v !== undefined && v !== '') params.set(k, String(v));
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/uploads?${params}`);
    xhr.withCredentials = true;
    xhr.setRequestHeader('content-type', 'application/octet-stream');
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onerror = () => reject(new NetworkError('network'));
    xhr.onload = () => {
      let data: { id?: string; error?: string; message?: string } = {};
      try {
        data = JSON.parse(xhr.responseText);
      } catch {}
      if (xhr.status === 202 && data.id) return resolve(data.id);
      if (xhr.status >= 502 && xhr.status <= 504) return reject(new NetworkError('server'));
      const err = new UploadFailed(xhr.status, data.error ?? 'error', data.message, data.id);
      reject(err);
    };
    xhr.send(file);
  });
}

export class UploadFailed extends ApiError {
  constructor(
    status: number,
    code: string,
    readonly detail?: string,
    readonly existing?: string,
  ) {
    super(status, code);
  }
}

// ------------------------------------------------- checking text (3.3)

export interface Corrected {
  passage: Pick<
    Passage,
    'id' | 'text' | 'text_version' | 'text_status' | 'ocr_confidence' | 'geometry'
  >;
  /** Marks found again in the corrected text. */
  moved: number;
  /** Marks over words that changed: their owner decides. */
  needs_review: number;
}

/** Correct a passage of a book you uploaded, or (same text, checked) mark it checked. */
export const correctPassage = (
  passageId: string,
  body: { text: string; text_version: number; checked: boolean },
) => request<Corrected>('POST', `/api/library/passages/${passageId}/text`, body);

export interface PassageRevision {
  text_version: number;
  text: string;
  reason: 'reingest' | 'ocr_correction' | 'user_correction';
  created_at: string;
}
export const fetchPassageRevisions = (passageId: string) =>
  request<{ revisions: PassageRevision[] }>(
    'GET',
    `/api/library/passages/${passageId}/revisions`,
  ).then((r) => r.revisions);

/** Keep a mark whose words were corrected, on the corrected words. */
export const acceptAnchor = (anchorId: string) =>
  request<{ exact: string }>('POST', `/api/study/anchors/${anchorId}/accept`);

/** Read an upload again (3.4): its stored file, or `file` as a better copy. */
export async function rereadUpload(id: string, file?: File): Promise<void> {
  const qs = file ? `?${new URLSearchParams({ filename: file.name })}` : '';
  let res: Response;
  try {
    res = await fetch(`/api/uploads/${id}/reread${qs}`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: file ? { 'content-type': 'application/octet-stream' } : {},
      body: file ?? undefined,
    });
  } catch {
    throw new NetworkError('network');
  }
  if (res.status >= 502 && res.status <= 504) throw new NetworkError('server unavailable');
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
    throw new UploadFailed(res.status, data.error ?? 'error', data.message);
  }
}

// Ask (4.2): answers grounded in the library.
export interface AskEvidence {
  marker: number;
  use_kind: 'quotation' | 'paraphrase' | 'support';
  quote: string | null;
  quote_verified: boolean;
  anchor_id: string;
  edition_id: string;
  section_id: string | null;
  start_passage_id: string;
  end_passage_id: string;
  exact: string;
  abbreviation: string | null;
  edition_title: string;
  start_key: string;
  end_key: string;
  section_label: string | null;
}
export interface AskMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  provider: string | null;
  model: string | null;
  created_at: string;
  evidence: AskEvidence[];
}
export interface AskStatus {
  available: boolean;
  providers: { id: string; model: string; is_free: boolean; blocked: boolean }[];
  spent_usd: number;
  limit_usd: number;
  ask_before_paid: boolean;
}
export const fetchAskStatus = () => request<AskStatus>('GET', '/api/ai/status');
export const askQuestion = (
  question: string,
  conversationId?: string,
  edition?: string,
  allowPaid = false,
) =>
  request<{ conversation_id: string; message: AskMessage }>('POST', '/api/ai/ask', {
    question,
    allow_paid: allowPaid,
    ...(conversationId ? { conversation_id: conversationId } : {}),
    ...(edition ? { edition } : {}),
  });
/** A research tool (4.4): compare authors on a passage, or summarise a section. */
export type ResearchTask =
  | { kind: 'compare'; passage_id: string }
  | { kind: 'summarize'; section_id: string };
export const askTask = (task: ResearchTask, allowPaid = false) =>
  request<{ conversation_id: string; message: AskMessage }>('POST', '/api/ai/ask', {
    task,
    allow_paid: allowPaid,
  });
export interface Suggestion {
  passage_id: string;
  end_passage_id: string;
  edition_id: string;
  section_id: string | null;
  passage_key: string;
  abbreviation: string | null;
  edition_title: string;
  author: string | null;
  section_label: string | null;
  similarity: number;
  snippet: string;
}
export const fetchSuggestions = (documentId: string) =>
  request<{ suggestions: Suggestion[]; reason?: string }>(
    'GET',
    `/api/ai/suggestions?document_id=${documentId}`,
  );
export const fetchConversations = () =>
  request<{ conversations: { id: string; title: string | null; updated_at: string | null }[] }>(
    'GET',
    '/api/ai/conversations',
  );
export const fetchConversation = (id: string) =>
  request<{ messages: AskMessage[] }>('GET', `/api/ai/conversations/${id}`);

// AI usage and limits (4.3).
export interface ServiceUsage {
  provider_id: string;
  model: string;
  is_free: boolean;
  answers: number;
  rate_limited: number;
  errors: number;
  input_tokens: number;
  output_tokens: number;
  cost_usd: number;
}
export interface MyUsage {
  spent_usd: number;
  limit_usd: number;
  ask_before_paid: boolean;
  services: ServiceUsage[];
  months: { month: string; answers: number; cost_usd: number }[];
}
export interface UserBudget {
  id: string;
  display_name: string;
  email: string;
  role: string;
  disabled_at: string | null;
  limit_usd: number;
  ask_before_paid: boolean;
  spent_usd: number;
  answers: number;
}
export const fetchMyUsage = () => request<MyUsage>('GET', '/api/ai/usage');
export const fetchBudgets = () =>
  request<{ users: UserBudget[]; services: ServiceUsage[]; total_usd: number }>(
    'GET',
    '/api/ai/budgets',
  );
export const setBudget = (userId: string, monthlyLimitUsd: number, askBeforePaid: boolean) =>
  request('PUT', `/api/ai/budgets/${userId}`, {
    monthly_limit_usd: monthlyLimitUsd,
    ask_before_paid: askBeforePaid,
  });

/** Cross-references and lexicons for study offline (GET /api/library/study-pack). */
export interface StudyPack {
  version: string;
  datasets: { key: string; title: string; attribution_text: string }[];
  /** Flat: from, first, last, votes for each pair. */
  cross_references: number[];
  lexicon: LexiconEntry[];
}

export const fetchStudyPack = () => fetchLarge<StudyPack>('/api/library/study-pack');
export const fetchStudyPackVersion = () =>
  request<{ version: string | null }>('GET', '/api/library/study-pack?version_only=1').then(
    (r) => r.version,
  );
