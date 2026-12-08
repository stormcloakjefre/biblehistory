/**
 * Ask (4.2): a question answered from passages in the library, each claim
 * pointing at the words it rests on. Answers are set apart from the user's
 * own writing, and go into a document only by Insert, marked as written by AI.
 */
import { useEffect, useRef, useState } from 'react';
import {
  ApiError,
  type AskEvidence,
  type AskMessage,
  type AskStatus,
  askQuestion,
  askTask,
  fetchAskStatus,
  fetchConversation,
  fetchConversations,
  type ResearchTask,
} from '../api.ts';
import { EmptyState } from '../EmptyState.tsx';
import { PanelHeader } from '../PanelHeader.tsx';
import { useActiveEditor } from '../writing/activeEditor.ts';
import { AiUsage } from './AiUsage.tsx';
import { openInReader } from './navigate.ts';
import { setPanel } from './panels.ts';

/**
 * Research tools (4.4) run in the Ask panel: the reader asks for one, the
 * panel opens and runs it. A request made before the panel is there waits.
 */
let pendingTask: { task: ResearchTask; label: string } | null = null;
const taskBus = new EventTarget();
export function runResearch(task: ResearchTask, label: string) {
  pendingTask = { task, label };
  setPanel('ask');
  taskBus.dispatchEvent(new Event('task'));
}

const ERRORS: Record<string, string> = {
  not_configured: 'Ask is not set up on this server yet: no AI service key is configured.',
  limit_reached:
    'The free AI service is busy and your monthly AI limit is reached. Try again later.',
  unavailable: 'The AI service could not answer just now. Try again in a minute.',
};

export function Ask({
  editionId,
  editionLabel,
  onClose,
}: {
  editionId: string | undefined;
  editionLabel: string | undefined;
  onClose: () => void;
}) {
  const [status, setStatus] = useState<AskStatus | null>(null);
  const [question, setQuestion] = useState('');
  const [scope, setScope] = useState<'edition' | 'library'>('library');
  const [conversation, setConversation] = useState<string | null>(null);
  const [messages, setMessages] = useState<AskMessage[]>([]);
  const [past, setPast] = useState<{ id: string; title: string | null }[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The paid model is needed and this person asked to be asked first (4.3). */
  const [confirm, setConfirm] = useState<{ model: string; estimate: number } | null>(null);
  const [usageOpen, setUsageOpen] = useState(false);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    fetchAskStatus()
      .then(setStatus)
      .catch(() => setError('Ask needs a connection to the server.'));
    fetchConversations()
      .then((r) => setPast(r.conversations))
      .catch(() => {});
  }, []);
  const count = messages.length;
  useEffect(() => {
    if (count) end.current?.scrollIntoView({ block: 'end' });
  }, [count]);

  /** The research tool being run, kept for "Yes, answer" after a cost question. */
  const [task, setTask] = useState<{ task: ResearchTask; label: string } | null>(null);
  const submitRef = useRef<(allowPaid?: boolean, run?: typeof task) => Promise<void>>(
    async () => {},
  );
  useEffect(() => {
    const take = () => {
      const t = pendingTask;
      pendingTask = null;
      if (!t) return;
      // Each tool starts its own conversation.
      setConversation(null);
      setMessages([]);
      void submitRef.current(false, t);
    };
    take();
    taskBus.addEventListener('task', take);
    return () => taskBus.removeEventListener('task', take);
  }, []);
  const submit = async (allowPaid = false, run = task) => {
    const q = run ? run.label : question.trim();
    if ((!run && q.length < 3) || busy) return;
    setBusy(true);
    setError(null);
    setConfirm(null);
    setMessages((m) => [
      ...m,
      {
        id: `pending-${m.length}`,
        role: 'user',
        content: q,
        provider: null,
        model: null,
        created_at: '',
        evidence: [],
      },
    ]);
    try {
      const r = run
        ? await askTask(run.task, allowPaid)
        : await askQuestion(
            q,
            conversation ?? undefined,
            scope === 'edition' ? editionId : undefined,
            allowPaid,
          );
      setConversation(r.conversation_id);
      setMessages((m) => [...m, r.message]);
      setTask(null);
      if (!run) setQuestion('');
      fetchAskStatus()
        .then(setStatus)
        .catch(() => {});
    } catch (err) {
      setMessages((m) => m.slice(0, -1));
      if (err instanceof ApiError && err.code === 'confirm_paid') {
        setTask(run);
        setConfirm({
          model: String(err.data.model ?? 'the paid model'),
          estimate: Number(err.data.estimate_usd ?? 0),
        });
        return;
      }
      setError(
        err instanceof ApiError
          ? (ERRORS[err.code] ?? 'Something went wrong.')
          : 'Ask needs a connection to the server.',
      );
    } finally {
      setBusy(false);
    }
  };

  submitRef.current = submit;

  const open = async (id: string) => {
    setError(null);
    try {
      setMessages((await fetchConversation(id)).messages);
      setConversation(id);
    } catch {
      setError('That conversation could not be opened.');
    }
  };

  if (usageOpen)
    return (
      <div className="reader-text ask">
        <AiUsage
          onClose={() => {
            setUsageOpen(false);
            fetchAskStatus()
              .then(setStatus)
              .catch(() => {});
          }}
        />
      </div>
    );
  const share = status && status.limit_usd > 0 ? status.spent_usd / status.limit_usd : 0;

  return (
    <div className="reader-text ask">
      <PanelHeader title="Ask" onClose={onClose}>
        {status?.available !== false && (
          <fieldset className="segmented" aria-label="Ask about">
            <button
              type="button"
              aria-pressed={scope === 'edition'}
              disabled={!editionId}
              onClick={() => setScope('edition')}
            >
              {editionLabel ?? 'This book'}
            </button>
            <button
              type="button"
              aria-pressed={scope === 'library'}
              onClick={() => setScope('library')}
            >
              Whole library
            </button>
          </fieldset>
        )}
        {conversation && (
          <button
            type="button"
            className="quiet"
            onClick={() => {
              setConversation(null);
              setMessages([]);
            }}
          >
            New question
          </button>
        )}
        {status?.available !== false && (
          <button
            type="button"
            className="quiet ask-usage"
            title="What the AI has cost this month, and your limit"
            onClick={() => setUsageOpen(true)}
          >
            Usage
          </button>
        )}
      </PanelHeader>

      {status && !status.available && (
        <EmptyState title="Ask isn’t set up yet">
          Ask answers questions from the passages in your library once the server has an AI service.
          Reading, searching, highlighting and writing all work without it.
        </EmptyState>
      )}
      {messages.length === 0 && past.length > 0 && (
        <details className="ask-past">
          <summary>Earlier questions</summary>
          <ul>
            {past.slice(0, 20).map((c) => (
              <li key={c.id}>
                <button type="button" className="link" onClick={() => open(c.id)}>
                  {c.title ?? 'Untitled'}
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}

      <div className="ask-thread">
        {messages.map((m) =>
          m.role === 'user' ? (
            <p key={m.id} className="ask-question">
              {m.content}
            </p>
          ) : (
            <Answer key={m.id} message={m} />
          ),
        )}
        {busy && <p className="muted">Looking through the library…</p>}
        <div ref={end} />
      </div>

      {confirm && (
        <div
          className="reader-notice ask-confirm"
          role="alertdialog"
          aria-label="Use the paid model?"
        >
          <p>
            The free AI service is busy or the question is too big for it. Answer with{' '}
            {confirm.model} for at most about $
            {confirm.estimate < 0.01 ? '0.01' : confirm.estimate.toFixed(2)}?
          </p>
          <button type="button" onClick={() => void submit(true)}>
            Yes, answer
          </button>{' '}
          <button
            type="button"
            className="quiet"
            onClick={() => {
              setConfirm(null);
              setTask(null);
            }}
          >
            Not now
          </button>
        </div>
      )}
      {status?.available && share >= 0.8 && (
        <p className="reader-notice" role="status">
          {share >= 1
            ? 'Your monthly limit for the paid AI is used up; only the free service can answer until next month.'
            : `You have used ${Math.round(share * 100)}% of your monthly limit for the paid AI.`}
        </p>
      )}
      {error && (
        <p className="reader-notice" role="alert">
          {error}
        </p>
      )}
      {status?.available !== false && (
        <form
          className="ask-form"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <textarea
            value={question}
            rows={2}
            maxLength={2000}
            placeholder={conversation ? 'Ask a follow-up…' : 'Ask a question of your library…'}
            aria-label="Question"
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void submit();
              }
            }}
          />
          <button type="submit" disabled={busy || question.trim().length < 3 || !status?.available}>
            Ask
          </button>
        </form>
      )}
      {status && status.spent_usd > 0 && share < 0.8 && (
        <p className="muted ask-spend">
          Paid AI this month: ${status.spent_usd.toFixed(2)} of ${status.limit_usd.toFixed(2)}
        </p>
      )}
    </div>
  );
}

const where = (e: AskEvidence) => {
  const book = e.abbreviation ?? e.edition_title;
  const key = (k: string) => k.split('.').slice(1).join(':') || k;
  if (e.start_key && /\.\d+$/.test(e.start_key))
    return `${book} ${key(e.start_key)}${e.end_key !== e.start_key ? `–${key(e.end_key).split(':').at(-1)}` : ''}`;
  return [book, e.section_label].filter(Boolean).join(' › ');
};

function Answer({ message }: { message: AskMessage }) {
  const editor = useActiveEditor();
  const [focus, setFocus] = useState<number | null>(null);
  const byMarker = new Map(message.evidence.map((e) => [e.marker, e]));
  const parts = message.content.split(/(\[\d+\])/);
  const go = (e: AskEvidence) =>
    openInReader({
      editionId: e.edition_id,
      sectionId: e.section_id,
      passageId: e.start_passage_id,
    });
  const insert = () => {
    if (!editor) return;
    const text = message.content.replace(/\s*\[\d+\]/g, '').trim();
    editor
      .chain()
      .focus()
      .insertContent([
        { type: 'text', text, marks: [{ type: 'aiText' }] },
        { type: 'text', text: ' ' },
      ])
      .run();
  };
  return (
    <section className="ask-answer" aria-label="Answer written by AI">
      <p className="ask-label">
        AI answer from your library{message.model ? ` · ${message.model}` : ''}
      </p>
      <p className="ask-text">
        {parts.map((p, i) => {
          const m = /^\[(\d+)\]$/.exec(p);
          const ev = m ? byMarker.get(Number(m[1])) : undefined;
          if (!ev)
            // biome-ignore lint/suspicious/noArrayIndexKey: fixed split of one string
            return <span key={i}>{p}</span>;
          return (
            <button
              // biome-ignore lint/suspicious/noArrayIndexKey: fixed split of one string
              key={i}
              type="button"
              className={`ask-marker${ev.quote_verified ? '' : ' unsupported'}`}
              onClick={() => setFocus(ev.marker)}
              title={where(ev)}
            >
              {ev.marker}
            </button>
          );
        })}
      </p>
      {message.evidence.length > 0 && (
        <ol className="ask-evidence">
          {message.evidence.map((e) => (
            <li key={e.marker} className={focus === e.marker ? 'focused' : undefined}>
              <button type="button" className="hit" onClick={() => go(e)}>
                <span className="hit-where">
                  <strong>[{e.marker}]</strong> {where(e)}
                  {!e.quote_verified && (
                    <span
                      className="badge unsupported"
                      title="The quoted words were not found in this passage"
                    >
                      unsupported
                    </span>
                  )}
                </span>
                <span className="hit-text">
                  {e.quote_verified && e.use_kind === 'quotation'
                    ? `“${e.exact}”`
                    : e.quote
                      ? `Claimed: “${e.quote}”`
                      : e.exact.slice(0, 240) + (e.exact.length > 240 ? '…' : '')}
                </span>
              </button>
            </li>
          ))}
        </ol>
      )}
      {editor && (
        <button type="button" className="quiet" onClick={insert}>
          Insert into document
        </button>
      )}
    </section>
  );
}
