/**
 * Citing a source outside the library (2.1): a book on your shelf at home,
 * a journal article, a web page, a sermon you heard. You describe it once;
 * it is kept with your other sources and can be cited again. The footnote is
 * generated from what you entered, in the same house format as library
 * citations, so your writing stays honest about where every word came from.
 */
import { type CitationKind, formatCitation, SOURCE_KINDS, type SourceKind } from '@rlw/core';
import type { Editor } from '@tiptap/react';
import { type FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import type { Citation, Source, SourceInput } from '../local/study.ts';
import { useSession, useStoreQuery } from '../session.ts';
import { insertCitation } from './activeEditor.ts';
import { Runs } from './citations.tsx';

export const SOURCE_KIND_LABELS: Record<SourceKind, string> = {
  book: 'Book',
  chapter: 'Chapter in a book',
  article: 'Journal or magazine article',
  web: 'Web page',
  sermon: 'Sermon',
  lecture: 'Lecture or talk',
  thesis: 'Thesis or dissertation',
  other: 'Other',
};

const KIND_LABELS: Record<CitationKind, string> = {
  quotation: 'Quotation',
  paraphrase: 'Paraphrase',
  reference: 'Reference',
};

const EMPTY: SourceInput = {
  kind: 'book',
  title: '',
  author: '',
  editor: '',
  translator: '',
  container_title: '',
  publisher: '',
  place: '',
  issued: '',
  edition: '',
  volume: '',
  issue: '',
  pages: '',
  url: '',
  accessed: '',
  doi: '',
  isbn: '',
  note: '',
};

/** What the "container" is called for each kind, when it has one. */
const CONTAINER: Partial<Record<SourceKind, string>> = {
  chapter: 'Book title',
  article: 'Journal or magazine',
  web: 'Website',
  sermon: 'Church or event',
  lecture: 'Event or institution',
  other: 'Part of',
};

const sourceLine = (s: Source) =>
  [s.author, s.title, s.issued].filter((x) => x && String(x).trim()).join(' · ');

export function CiteSource({
  editor,
  citation,
  onClose,
}: {
  /** Where to insert a new citation. */
  editor: Editor | null;
  /** An existing citation of a source, to edit instead. */
  citation?: Citation | null;
  onClose: () => void;
}) {
  const { store } = useSession();
  const dialog = useRef<HTMLDialogElement>(null);
  const sources = useStoreQuery(() => store.study.sources(), []) ?? [];
  const use = useStoreQuery(() => store.sourceUse(), []);
  const [sourceId, setSourceId] = useState<string | null>(citation?.source_id ?? null);
  const [form, setForm] = useState<SourceInput | null>(citation ? null : null);
  const [filter, setFilter] = useState('');
  const [kind, setKind] = useState<CitationKind>(citation?.kind ?? 'quotation');
  const [quoted, setQuoted] = useState(citation?.quoted_text ?? '');
  const [locator, setLocator] = useState(citation?.locator ?? '');
  const [leadIn, setLeadIn] = useState(citation?.lead_in ?? '');
  const [comment, setComment] = useState(citation?.comment ?? '');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  const chosen = sources.find((s) => s.id === sourceId) ?? null;
  // Editing a citation opens its source's details for correction too.
  useEffect(() => {
    if (citation && chosen && form === null) setForm({ ...EMPTY, ...strip(chosen) });
  }, [citation, chosen, form]);

  const shown = useMemo(() => {
    const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
    return sources.filter((s) => words.every((w) => sourceLine(s).toLowerCase().includes(w)));
  }, [sources, filter]);

  const details: SourceInput | null = form ?? (chosen ? { ...EMPTY, ...strip(chosen) } : null);
  const preview = details
    ? formatCitation({
        kind,
        lead_in: leadIn,
        comment,
        locator,
        target: { type: 'source', source: details },
      })
    : null;

  const set = (k: keyof SourceInput, v: string) =>
    setForm((f) => ({ ...(f ?? details ?? EMPTY), [k]: v }) as SourceInput);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!details?.title?.trim()) return setError('A source needs at least a title.');
    if (kind === 'quotation' && !quoted.trim())
      return setError('Enter the words you are quoting, exactly as printed.');
    let id = sourceId;
    if (form) {
      if (id) await store.study.updateSource(id, form);
      else id = await store.study.createSource(form);
    }
    if (!id) return;
    const fields = {
      kind,
      quoted_text: kind === 'quotation' ? quoted : null,
      locator,
      lead_in: leadIn,
      comment,
    };
    if (citation) {
      await store.study.updateCitation(citation.id, {
        kind,
        quoted_text: fields.quoted_text?.trim() || null,
        locator: locator.trim() || null,
        lead_in: leadIn.trim() || null,
        comment: comment.trim() || null,
      });
    } else if (editor) {
      const citationId = await store.study.citeSource(id, fields);
      insertCitation(editor, citationId, kind, kind === 'quotation' ? quoted.trim() : null);
    }
    dialog.current?.close();
  };

  const field = (k: keyof SourceInput, label: string, extra: Record<string, unknown> = {}) => (
    <label className="cite-field">
      <span>{label}</span>
      <input
        value={String(details?.[k] ?? '')}
        onChange={(e) => set(k, e.target.value)}
        {...extra}
      />
    </label>
  );
  const k = details?.kind ?? 'book';

  return (
    <dialog ref={dialog} className="cite-source" onClose={onClose} aria-label="Cite a source">
      <form onSubmit={submit}>
        <h2>{citation ? 'Edit citation' : 'Cite a source outside the library'}</h2>

        {!citation && !form && (
          <fieldset>
            <legend>Your sources</legend>
            {sources.length > 0 && (
              <input
                type="search"
                placeholder="Find a source you have cited before"
                aria-label="Find a source"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
            )}
            <ul className="source-list">
              {shown.map((s) => (
                <li key={s.id}>
                  <label>
                    <input
                      type="radio"
                      name="source"
                      checked={sourceId === s.id}
                      onChange={() => setSourceId(s.id)}
                    />{' '}
                    {sourceLine(s)}
                    {use?.get(s.id) && (
                      <span className="muted cited-in" title={use.get(s.id)?.join('\n')}>
                        {' '}
                        · cited in{' '}
                        {use.get(s.id)?.length === 1
                          ? (use.get(s.id)?.[0] ?? '')
                          : `${use.get(s.id)?.length} documents`}
                      </span>
                    )}
                  </label>
                </li>
              ))}
            </ul>
            <button
              type="button"
              onClick={() => {
                setSourceId(null);
                setForm({ ...EMPTY });
              }}
            >
              New source…
            </button>{' '}
            {chosen && (
              <button
                type="button"
                className="quiet"
                onClick={() => setForm({ ...EMPTY, ...strip(chosen) })}
              >
                Correct its details…
              </button>
            )}
          </fieldset>
        )}

        {form && (
          <fieldset>
            <legend>{sourceId ? 'The source' : 'New source'}</legend>
            <label className="cite-field">
              <span>Kind</span>
              <select value={k} onChange={(e) => set('kind', e.target.value)}>
                {SOURCE_KINDS.map((x) => (
                  <option key={x} value={x}>
                    {SOURCE_KIND_LABELS[x]}
                  </option>
                ))}
              </select>
            </label>
            {field(
              'title',
              k === 'chapter' ? 'Chapter title' : k === 'web' ? 'Page title' : 'Title',
              {
                required: true,
              },
            )}
            {field('author', k === 'sermon' || k === 'lecture' ? 'Speaker' : 'Author', {
              placeholder: 'Separate several with ;',
            })}
            {CONTAINER[k] && field('container_title', CONTAINER[k] as string)}
            {(k === 'book' || k === 'chapter') && field('editor', 'Editor')}
            {k === 'article' && field('volume', 'Volume')}
            {k === 'article' && field('issue', 'Issue')}
            {k !== 'web' &&
              k !== 'article' &&
              field('publisher', k === 'thesis' ? 'University' : 'Publisher')}
            {k !== 'web' &&
              k !== 'article' &&
              field(
                'place',
                k === 'sermon' || k === 'lecture' ? 'Where it was given' : 'Place of publication',
              )}
            {field('issued', k === 'sermon' || k === 'lecture' ? 'Date' : 'Year or date', {
              placeholder: k === 'sermon' ? '1996-03-10' : '1986',
            })}
            {(k === 'web' || k === 'other') && field('url', 'Web address', { type: 'url' })}
            {k === 'web' && field('accessed', 'Read on', { type: 'date' })}
            <details>
              <summary>More details</summary>
              {field('translator', 'Translator')}
              {field('edition', 'Edition', { placeholder: '2nd ed.' })}
              {k !== 'article' && field('volume', 'Volume')}
              {k === 'article' && field('pages', 'Pages of the article')}
              {k !== 'web' && k !== 'other' && field('url', 'Web address', { type: 'url' })}
              {field('doi', 'DOI')}
              {field('isbn', 'ISBN')}
              {field('note', 'Your note (where you read it, a call number)')}
            </details>
          </fieldset>
        )}

        {details && (
          <fieldset>
            <legend>This citation</legend>
            <div className="kind-choice" role="radiogroup" aria-label="Kind of citation">
              {(['quotation', 'paraphrase', 'reference'] as const).map((x) => (
                <label key={x}>
                  <input
                    type="radio"
                    name="kind"
                    checked={kind === x}
                    onChange={() => setKind(x)}
                  />{' '}
                  {KIND_LABELS[x]}
                </label>
              ))}
            </div>
            {kind === 'quotation' && (
              <label className="cite-field">
                <span>The words, exactly as printed</span>
                <textarea rows={4} value={quoted} onChange={(e) => setQuoted(e.target.value)} />
              </label>
            )}
            <label className="cite-field">
              <span>Page or place</span>
              <input
                value={locator}
                placeholder="p. 34, pp. 12–15, ch. 3, 12:40"
                onChange={(e) => setLocator(e.target.value)}
              />
            </label>
            <label className="cite-field">
              <span>Lead-in</span>
              <select value={leadIn} onChange={(e) => setLeadIn(e.target.value)}>
                <option value="">None</option>
                <option value="See">See</option>
                <option value="See also">See also</option>
                <option value="Cf.">Cf.</option>
                <option value="Quoted in">Quoted in</option>
              </select>
            </label>
            <label className="cite-field">
              <span>Comment</span>
              <input
                value={comment}
                placeholder="emphasis added"
                onChange={(e) => setComment(e.target.value)}
              />
            </label>
            {preview && (
              <p className="cite-preview">
                <span className="muted">Footnote: </span>
                <Runs runs={preview} />
              </p>
            )}
          </fieldset>
        )}

        {error && <p role="alert">{error}</p>}
        <div className="dialog-actions">
          <button type="submit" disabled={!details}>
            {citation ? 'Save' : 'Insert'}
          </button>
          <button type="button" className="quiet" onClick={() => dialog.current?.close()}>
            Cancel
          </button>
        </div>
      </form>
    </dialog>
  );
}

function strip(s: Source): SourceInput {
  const { id: _id, updated_at: _u, ...rest } = s as Source & { deleted_at?: unknown };
  delete (rest as Record<string, unknown>).deleted_at;
  const out: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(rest)) out[key] = v ?? '';
  return out as unknown as SourceInput;
}
