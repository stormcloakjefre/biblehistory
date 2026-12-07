/**
 * Ask (4.2) with stand-in providers: no request leaves the test. The real
 * adapters are tried once keys are configured (operations.md §9).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type Adapter,
  type AskRequest,
  checkEvidence,
  locateQuote,
  RateLimited,
} from '../src/ask.ts';
import type { Embedder } from '../src/embeddings.ts';
import { indexUploads } from '../src/embeddings.ts';
import { ingesting } from '../src/uploads.ts';
import { type Harness, integrationEnabled, MEMBER, OWNER, startHarness } from './harness.ts';

describe('locateQuote', () => {
  it('finds words verbatim, allowing only white-space differences', () => {
    const text = 'In the beginning was the Word,\nand the Word was with God.';
    expect(locateQuote(text, 'the Word was with God')).toEqual({ start: 35, end: 56 });
    expect(locateQuote(text, '"Word, and the Word"')).toEqual({ start: 25, end: 43 });
    expect(locateQuote(text, 'the Word was God')).toBeNull();
    expect(locateQuote(text, 'xy')).toBeNull();
  });
  it('counts code points', () => {
    expect(locateQuote('𝔄 αβγ δε', 'γ δε')).toEqual({ start: 4, end: 8 });
  });
});

describe('checkEvidence', () => {
  const src = (handle: string, text: string) => ({
    handle,
    title: handle,
    text,
    edition_id: 'e',
    start_passage_id: 'a',
    end_passage_id: 'b',
    score: 1,
  });
  const sources = [src('P1', 'Alpha beta gamma.'), src('P2', 'Delta epsilon zeta.')];

  it('marks evidence the text left unmarked at the end', () => {
    const r = checkEvidence(
      { text: 'Alpha comes first.', evidence: [{ handle: 'P1', quote: 'Alpha beta' }] },
      sources,
    );
    expect(r.text).toBe('Alpha comes first. [1]');
    expect(r.evidence[0]?.verified).toBe(true);
  });

  it('numbers evidence in order of use and checks quotations', () => {
    const r = checkEvidence(
      {
        text: 'Delta comes first [P2]. Then alpha [P1, P2]. A guess [P9].',
        evidence: [
          { handle: 'P2', quote: 'Delta epsilon' },
          { handle: 'P1', quote: 'alpha omega' },
          { handle: 'P9', quote: null },
        ],
      },
      sources,
    );
    expect(r.text).toBe('Delta comes first [1]. Then alpha [2][1]. A guess.');
    expect(r.unknown).toEqual(['P9']);
    expect(r.evidence.map((e) => [e.marker, e.source.handle, e.verified])).toEqual([
      [1, 'P2', true],
      [2, 'P1', false],
    ]);
  });
});

const MEANINGS: Record<string, number> = { baptism: 1, washing: 1, regeneration: 1 };
const fake: Embedder = {
  modelId: 1,
  dims: 384,
  async embed(texts) {
    return texts.map((t) => {
      const v = new Array(384).fill(0);
      for (const w of t.toLowerCase().match(/\p{L}+/gu) ?? []) {
        const d = MEANINGS[w];
        if (d) v[d] += 1;
      }
      v[0] = 0.01;
      const n = Math.hypot(...v);
      return v.map((x) => x / n);
    });
  },
};

describe.skipIf(!integrationEnabled)('Ask (integration)', () => {
  let h: Harness;
  let owner: string;
  let member: string;
  const seen: { provider: string; req: AskRequest }[] = [];
  let groqLimited = true;

  const groq: Adapter = {
    async complete(_model, req) {
      seen.push({ provider: 'groq', req });
      if (groqLimited) throw new RateLimited(120);
      return {
        text: 'Free answer [P1].',
        evidence: [{ handle: 'P1' }],
        inputTokens: 10,
        outputTokens: 5,
      };
    },
  };
  const claude: Adapter = {
    async complete(_model, req) {
      seen.push({ provider: 'claude', req });
      const p = req.sources[0]?.handle as string;
      return {
        text: `It renews the soul [${p}], as the writers tell [${p}]. Also [P42].`,
        evidence: [
          { handle: p, quote: 'washing of regeneration renews the soul' },
          { handle: 'P42', quote: 'nothing' },
        ],
        inputTokens: 2_000_000,
        outputTokens: 1_000_000,
      };
    },
  };

  beforeAll(async () => {
    h = await startHarness({
      embedder: fake,
      adapters: { 'openai-compatible': groq, anthropic: claude },
    });
    owner = await h.signIn(OWNER);
    member = await h.signIn(MEMBER);
    const up = await h.app.inject({
      method: 'POST',
      url: `/api/uploads?${new URLSearchParams({ filename: 'ages.txt', rights: 'personal_copy' })}`,
      headers: { cookie: owner, 'content-type': 'application/octet-stream' },
      payload: Buffer.from(
        'The washing of regeneration renews the soul.\n\nShepherds keep watch over their flocks.',
      ),
    });
    await ingesting.get(up.json().id as string);
    await indexUploads(h.db, fake, console);
  });
  afterAll(() => h?.close());

  const ask = (cookie: string, payload: object) =>
    h.app.inject({ method: 'POST', url: '/api/ai/ask', headers: { cookie }, payload });

  it('answers from the library, verifying and anchoring the evidence', async () => {
    const res = await ask(owner, { question: 'What does baptism do?' });
    expect(res.statusCode, res.body).toBe(200);
    const { conversation_id, message } = res.json();
    // Groq was rate-limited, so Claude answered; Groq is blocked for a while.
    expect(seen.map((s) => s.provider)).toEqual(['groq', 'claude']);
    expect(seen[1]?.req.sources[0]?.text).toContain('washing of regeneration');
    expect(message).toMatchObject({
      role: 'assistant',
      provider: 'claude-haiku',
      model: 'claude-haiku-5-5',
      content: 'It renews the soul [1], as the writers tell [1]. Also.',
    });
    expect(message.evidence).toHaveLength(1);
    expect(message.evidence[0]).toMatchObject({
      marker: 1,
      use_kind: 'quotation',
      quote_verified: true,
      exact: 'washing of regeneration renews the soul',
    });
    const blocked = await h.admin.query(
      "select blocked_until > now() + interval '1 minute' as b from ai.provider where id = 'groq-free'",
    );
    expect(blocked.rows[0].b).toBe(true);
    const usage = await h.admin.query(
      'select provider_id, outcome, cost_usd::float as cost from ai.usage order by created_at',
    );
    expect(usage.rows).toEqual([
      { provider_id: 'groq-free', outcome: 'rate_limited', cost: 0 },
      { provider_id: 'claude-haiku', outcome: 'ok', cost: 0.7 },
    ]);
    const anchor = await h.admin.query('select origin from study.anchor where id = $1', [
      message.evidence[0].anchor_id,
    ]);
    expect(anchor.rows[0].origin).toBe('ai');

    // A follow-up in the same conversation carries the history.
    await h.admin.query("update ai.provider set blocked_until = null where id = 'groq-free'");
    groqLimited = false;
    const next = await ask(owner, { question: 'And the washing?', conversation_id });
    expect(next.json().message.provider).toBe('groq-free');
    expect(seen.at(-1)?.req.history.map((m) => m.role)).toEqual(['user', 'assistant']);
    const conv = await h.app.inject({
      url: `/api/ai/conversations/${conversation_id}`,
      headers: { cookie: owner },
    });
    expect(conv.json().messages).toHaveLength(4);
    const list = await h.app.inject({ url: '/api/ai/conversations', headers: { cookie: owner } });
    expect(list.json().conversations).toHaveLength(1);
    // Not someone else's.
    const other = await h.app.inject({
      url: `/api/ai/conversations/${conversation_id}`,
      headers: { cookie: member },
    });
    expect(other.statusCode).toBe(404);
  });

  it('says so when nothing in the library bears on the question', async () => {
    const n = seen.length;
    const res = await ask(member, { question: 'What does baptism do?' });
    expect(res.json().message.content).toMatch(/No passage in your library/);
    expect(res.json().message.evidence).toEqual([]);
    expect(seen.length).toBe(n);
  });

  it('keeps paid models within the monthly limit', async () => {
    groqLimited = true;
    await h.admin.query(
      "update ai.provider set blocked_until = now() + interval '1 hour' where id = 'groq-free'",
    );
    // 0.70 spent of the default 2.00; the next answer would go past a 0.50 limit.
    await h.admin.query('insert into ai.budget (user_id, monthly_limit_usd) values ($1, 0.50)', [
      h.ownerId,
    ]);
    const res = await ask(owner, { question: 'What does baptism do?' });
    expect(res.statusCode).toBe(402);
    const status = await h.app.inject({ url: '/api/ai/status', headers: { cookie: owner } });
    expect(status.json()).toMatchObject({ available: true, spent_usd: 0.7, limit_usd: 0.5 });
  });
});

describe.skipIf(!integrationEnabled)('Ask without keys (integration)', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await startHarness();
  });
  afterAll(() => h?.close());

  it('reports that it is not set up', async () => {
    const cookie = await h.signIn(OWNER);
    const res = await h.app.inject({
      method: 'POST',
      url: '/api/ai/ask',
      headers: { cookie },
      payload: { question: 'Anything at all?' },
    });
    expect(res.statusCode).toBe(503);
    const status = await h.app.inject({ url: '/api/ai/status', headers: { cookie } });
    expect(status.json().available).toBe(false);
  });
});
