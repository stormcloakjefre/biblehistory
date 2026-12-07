/**
 * AI usage and limits (4.3): what Ask has cost this month, and for the
 * owner, everyone's spending with their monthly limits to set.
 */
import { useEffect, useState } from 'react';
import {
  fetchBudgets,
  fetchMyUsage,
  type MyUsage,
  type ServiceUsage,
  setBudget,
  type UserBudget,
} from '../api.ts';
import { useSession } from '../session.ts';

const usd = (n: number) => (n > 0 && n < 0.01 ? '< $0.01' : `$${n.toFixed(2)}`);

export function AiUsage({ onClose }: { onClose: () => void }) {
  const { user } = useSession();
  const [mine, setMine] = useState<MyUsage | null>(null);
  const [all, setAll] = useState<{
    users: UserBudget[];
    services: ServiceUsage[];
    total_usd: number;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    void reload;
    fetchMyUsage()
      .then(setMine)
      .catch(() => setError('Usage needs a connection to the server.'));
    if (user.role === 'owner')
      fetchBudgets()
        .then(setAll)
        .catch(() => {});
  }, [user.role, reload]);

  return (
    <div className="ai-usage">
      <div className="search-head">
        <h3>AI use this month</h3>
        <button type="button" className="quiet" onClick={onClose}>
          Back to Ask
        </button>
      </div>
      {error && <p className="reader-notice">{error}</p>}
      {mine && (
        <>
          <Meter spent={mine.spent_usd} limit={mine.limit_usd} />
          <p className="muted">
            The free service is used first; the paid one only when it is busy or the question is too
            big for it, and only within your monthly limit
            {mine.ask_before_paid ? ', and only after you say yes' : ''}.
          </p>
          <Services services={mine.services} />
          {mine.months.length > 1 && (
            <table className="usage-table">
              <caption>Recent months</caption>
              <tbody>
                {mine.months.map((m) => (
                  <tr key={m.month}>
                    <th scope="row">{m.month}</th>
                    <td>{m.answers} answers</td>
                    <td>{usd(m.cost_usd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
      {all && (
        <>
          <h3>Everyone (owner)</h3>
          <p className="muted">
            Spending only: nobody's questions or answers are shown. Total this month:{' '}
            {usd(all.total_usd)}.
          </p>
          <table className="usage-table">
            <thead>
              <tr>
                <th>Person</th>
                <th>Answers</th>
                <th>Spent</th>
                <th>Monthly limit</th>
                <th>Ask first</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {all.users.map((u) => (
                <BudgetRow key={u.id} u={u} onSaved={() => setReload((n) => n + 1)} />
              ))}
            </tbody>
          </table>
          <Services services={all.services} title="Services, everyone" />
        </>
      )}
    </div>
  );
}

export function Meter({ spent, limit }: { spent: number; limit: number }) {
  return (
    <div className="usage-meter">
      <p>
        Paid AI: <strong>{usd(spent)}</strong> of your {usd(limit)} monthly limit
      </p>
      <meter
        className="meter"
        min={0}
        max={Math.max(limit, 0.01)}
        low={limit * 0.8}
        high={limit * 0.99}
        optimum={0}
        value={Math.min(spent, Math.max(limit, 0.01))}
        aria-label="Paid AI spending this month"
      />
    </div>
  );
}

function Services({ services, title }: { services: ServiceUsage[]; title?: string }) {
  if (services.length === 0) return <p className="muted">No questions asked this month.</p>;
  return (
    <table className="usage-table">
      {title && <caption>{title}</caption>}
      <thead>
        <tr>
          <th>Service</th>
          <th>Answers</th>
          <th>Busy</th>
          <th>Failed</th>
          <th>Tokens in / out</th>
          <th>Cost</th>
        </tr>
      </thead>
      <tbody>
        {services.map((s) => (
          <tr key={s.provider_id}>
            <th scope="row">
              {s.model}
              {s.is_free ? ' (free)' : ''}
            </th>
            <td>{s.answers}</td>
            <td>{s.rate_limited}</td>
            <td>{s.errors}</td>
            <td>
              {s.input_tokens.toLocaleString()} / {s.output_tokens.toLocaleString()}
            </td>
            <td>{s.is_free ? '—' : usd(s.cost_usd)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function BudgetRow({ u, onSaved }: { u: UserBudget; onSaved: () => void }) {
  const [limit, setLimit] = useState(u.limit_usd.toFixed(2));
  const [ask, setAsk] = useState(u.ask_before_paid);
  const [state, setState] = useState<'idle' | 'saving' | 'error'>('idle');
  const value = Number(limit);
  const valid = limit.trim() !== '' && Number.isFinite(value) && value >= 0 && value <= 1000;
  const changed = valid && (value !== u.limit_usd || ask !== u.ask_before_paid);
  const save = async () => {
    setState('saving');
    try {
      await setBudget(u.id, Math.round(value * 100) / 100, ask);
      setState('idle');
      onSaved();
    } catch {
      setState('error');
    }
  };
  return (
    <tr className={u.disabled_at ? 'muted' : undefined}>
      <th scope="row">
        {u.display_name}
        {u.role === 'owner' ? ' (owner)' : ''}
      </th>
      <td>{u.answers}</td>
      <td>{usd(u.spent_usd)}</td>
      <td>
        <span className="usage-limit">
          $
          <input
            type="number"
            min={0}
            max={1000}
            step={0.5}
            value={limit}
            aria-label={`Monthly limit for ${u.display_name}`}
            onChange={(e) => setLimit(e.target.value)}
          />
        </span>
      </td>
      <td>
        <input
          type="checkbox"
          checked={ask}
          aria-label={`Ask ${u.display_name} before using the paid model`}
          onChange={(e) => setAsk(e.target.checked)}
        />
      </td>
      <td>
        {changed && (
          <button type="button" disabled={state === 'saving'} onClick={save}>
            Save
          </button>
        )}
        {state === 'error' && <span className="badge unsupported">not saved</span>}
      </td>
    </tr>
  );
}
