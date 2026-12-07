/**
 * Ask: answers grounded in the library (milestone 4.2, architecture §6.6–6.7).
 *
 *   POST /api/ai/ask                  ask a question (optionally in a conversation, or one book)
 *   GET  /api/ai/status               whether Ask is available, and this month's spending
 *   GET  /api/ai/conversations        the user's conversations
 *   GET  /api/ai/conversations/:id    one conversation, with each answer's evidence
 *
 * The passages most related to the question (semantic search, else full-text)
 * are given to the model with handles like [P3]. The model may only answer
 * from them and must say which it used. The server then checks every claim of
 * evidence: the handle must be one it gave, and a quotation must occur word
 * for word in that passage. Each piece of evidence is kept as an anchor on
 * the exact words (origin 'ai'), so the reader can open it; one that fails the
 * check is kept with quote_verified false and shown as unsupported.
 *
 * Providers are tried in the order ai.routes gives: the free tier first, a
 * paid model only within the user's monthly limit. A rate-limited provider is
 * blocked until it may be tried again. Every call is metered in ai.usage.
 */
import Anthropic from '@anthropic-ai/sdk';
import { chunkPassages } from '@rlw/core';
import { type Db, sql, type Tx, withUser } from '@rlw/db';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Embedder } from './embeddings.ts';
import { semanticHits } from './embeddings.ts';

type Guard = (req: FastifyRequest, reply: FastifyReply) => Promise<unknown>;

/** One retrieved source as the model sees it. */
export interface Source {
  handle: string;
  title: string;
  text: string;
}

export interface AskRequest {
  system: string;
  question: string;
  history: { role: 'user' | 'assistant'; content: string }[];
  sources: Source[];
  maxTokens: number;
}

export interface AskResult {
  /** The answer, with [P3]-style handles where evidence supports it. */
  text: string;
  evidence: { handle: string; quote?: string | null }[];
  inputTokens: number;
  outputTokens: number;
}

/** A provider's API, by ai.provider.api; null when its key is not configured. */
export interface Adapter {
  complete(model: string, req: AskRequest): Promise<AskResult>;
}
export type Adapters = Partial<Record<string, Adapter | null>>;

/** The provider refused for its rate limit; try again after this many seconds. */
export class RateLimited extends Error {
  constructor(readonly retryAfter: number) {
    super('rate limited');
  }
}

const SYSTEM = `You answer questions for a researcher using only the numbered sources given with the question, which are passages from books in their library.

Rules:
- Use only what the sources say. Do not add facts from elsewhere.
- After each statement drawn from a source, put that source's handle in brackets, like [P3].
- When you quote, copy the words exactly as they appear in the source.
- If the sources do not answer the question, say plainly that the library passages found do not answer it, and do not guess.
- Be brief: a few sentences, or a short list.`;

// ---------------------------------------------------------------- adapters

/** Groq (and any OpenAI-compatible chat API), answering in JSON. */
export function openAiCompatible(
  apiKey: string,
  baseUrl = 'https://api.groq.com/openai/v1',
): Adapter {
  return {
    async complete(model, req) {
      const sources = req.sources.map((s) => `[${s.handle}] ${s.title}\n${s.text}`).join('\n\n');
      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          model,
          max_tokens: req.maxTokens,
          temperature: 0.2,
          response_format: { type: 'json_object' },
          messages: [
            {
              role: 'system',
              content: `${req.system}

Reply with a JSON object only:
{"text": "your answer, with [P3]-style handles", "evidence": [{"handle": "P3", "quote": "exact words quoted from P3, or null"}]}
List in "evidence" every handle you used in "text".`,
            },
            ...req.history,
            { role: 'user', content: `Sources:\n\n${sources}\n\nQuestion: ${req.question}` },
          ],
        }),
      });
      if (res.status === 429) {
        const after = Number(res.headers.get('retry-after'));
        throw new RateLimited(Number.isFinite(after) && after > 0 ? after : 60);
      }
      if (!res.ok) throw new Error(`provider answered ${res.status}`);
      const body = (await res.json()) as {
        choices: { message: { content: string } }[];
        usage?: { prompt_tokens: number; completion_tokens: number };
      };
      const parsed = z
        .object({
          text: z.string(),
          evidence: z
            .array(z.object({ handle: z.string(), quote: z.string().nullish() }))
            .default([]),
        })
        .parse(JSON.parse(body.choices[0]?.message.content ?? '{}'));
      return {
        ...parsed,
        inputTokens: body.usage?.prompt_tokens ?? 0,
        outputTokens: body.usage?.completion_tokens ?? 0,
      };
    },
  };
}

/**
 * Claude, with the Messages API's citations: each source is a document, and
 * the cited words come back with the answer, so its quotations are the
 * source's own words by construction (and are still checked).
 */
export function anthropicAdapter(apiKey: string): Adapter {
  const client = new Anthropic({ apiKey });
  return {
    async complete(model, req) {
      let msg: Anthropic.Message;
      try {
        msg = await client.messages.create({
          model,
          max_tokens: req.maxTokens,
          output_config: { effort: 'low' },
          system: req.system,
          messages: [
            ...req.history,
            {
              role: 'user',
              content: [
                ...req.sources.map(
                  (s): Anthropic.DocumentBlockParam => ({
                    type: 'document',
                    source: { type: 'text', media_type: 'text/plain', data: s.text },
                    title: s.handle,
                    context: s.title,
                    citations: { enabled: true },
                  }),
                ),
                { type: 'text', text: req.question },
              ],
            },
          ],
        });
      } catch (err) {
        if (err instanceof Anthropic.RateLimitError) {
          const after = Number(err.headers?.get('retry-after'));
          throw new RateLimited(Number.isFinite(after) && after > 0 ? after : 60);
        }
        throw err;
      }
      if (msg.stop_reason === 'refusal') throw new Error('the model declined to answer');
      let text = '';
      const evidence: AskResult['evidence'] = [];
      for (const block of msg.content) {
        if (block.type !== 'text') continue;
        text += block.text;
        for (const c of block.citations ?? []) {
          if (c.type !== 'char_location') continue;
          const handle = req.sources[c.document_index]?.handle;
          if (!handle) continue;
          text += ` [${handle}]`;
          evidence.push({ handle, quote: c.cited_text.trim() });
        }
      }
      return {
        text: text.trim(),
        evidence,
        inputTokens: msg.usage.input_tokens,
        outputTokens: msg.usage.output_tokens,
      };
    },
  };
}

/** The adapters whose keys are set in the environment. */
export function adaptersFromEnv(env: NodeJS.ProcessEnv = process.env): Adapters {
  return {
    'openai-compatible': env.GROQ_API_KEY ? openAiCompatible(env.GROQ_API_KEY) : null,
    anthropic: env.ANTHROPIC_API_KEY ? anthropicAdapter(env.ANTHROPIC_API_KEY) : null,
  };
}

// --------------------------------------------------------------- retrieval

interface Retrieved extends Source {
  edition_id: string;
  start_passage_id: string;
  end_passage_id: string;
  score: number;
}

const SOURCES = 8;
const MAX_OUT = 1200;

/** The passages most related to a question, as sources with handles. */
async function retrieve(
  tx: Tx,
  embedder: Embedder | null,
  question: string,
  edition: string | undefined,
): Promise<Retrieved[]> {
  let found: Omit<Retrieved, 'handle' | 'title'>[] = [];
  if (embedder) {
    found = (await semanticHits(tx, embedder, question, { edition, limit: SOURCES })).map((h) => ({
      edition_id: h.edition_id,
      start_passage_id: h.start_passage_id,
      end_passage_id: h.end_passage_id,
      text: h.text,
      score: h.similarity,
    }));
  }
  if (found.length === 0) {
    // No embeddings: the best full-text matches, each passage on its own.
    found = (
      await sql<{ id: string; edition_id: string; text: string; rank: number }>`
        select p.id, p.edition_id, p.text,
               ts_rank(p.tsv, websearch_to_tsquery(p.fts_config, ${question})) as rank
          from library.passage p join library.edition e on e.id = p.edition_id
         where e.status = 'ready'
           and p.tsv @@ websearch_to_tsquery(p.fts_config, ${question})
           and (${edition ?? null}::uuid is null or p.edition_id = ${edition ?? null}::uuid)
         order by rank desc limit ${SOURCES}`.execute(tx)
    ).rows.map((r) => ({
      edition_id: r.edition_id,
      start_passage_id: r.id,
      end_passage_id: r.id,
      text: r.text,
      score: r.rank,
    }));
  }
  return labelled(tx, found);
}

/** Sources with handles and a title saying where each one is. */
async function labelled(
  tx: Tx,
  found: Omit<Retrieved, 'handle' | 'title'>[],
  withAuthor = false,
): Promise<Retrieved[]> {
  if (found.length === 0) return [];
  // Where each one is: the book and the first and last passage.
  const where = (
    await sql<{ id: string; label: string }>`
      select p.id,
             concat_ws(' ', case when ${withAuthor} then nullif(e.csl->'author'->0->>'literal', '') || ',' end,
                       coalesce(e.abbreviation, e.title),
                       coalesce(nullif(p.passage_key, ''), s.label, s.title)) as label
        from library.passage p
        join library.edition e on e.id = p.edition_id
        left join library.section s on s.id = p.section_id
       where p.id = any(${found.flatMap((f) => [f.start_passage_id, f.end_passage_id])}::uuid[])`.execute(
      tx,
    )
  ).rows;
  const label = new Map(where.map((r) => [r.id, r.label.trim()]));
  return found.map((f, i) => {
    const a = label.get(f.start_passage_id) ?? '';
    const b = label.get(f.end_passage_id) ?? '';
    return { ...f, handle: `P${i + 1}`, title: a === b || !b ? a : `${a} – ${b.split(' ').pop()}` };
  });
}

// ----------------------------------------------------------- research tools

const Task = z.discriminatedUnion('kind', [
  /** What the authors in the library say about a passage (4.4). */
  z.object({ kind: z.literal('compare'), passage_id: z.uuid() }),
  /** A summary of one section of a book (4.4). */
  z.object({ kind: z.literal('summarize'), section_id: z.uuid() }),
]);
type Task = z.infer<typeof Task>;

const TASKS = {
  compare: `This is a comparison of authors. P1 is the passage under discussion; the other sources are what authors in the library say about it, each titled with its author and work. Say briefly what each author makes of the passage, grouped by author, then where they agree and where they differ. Do not attribute to an author anything their own source does not say. If the sources say little about the passage, say so.`,
  summarize: `This is a summary of one section of a book, given in order as the sources. Summarise its argument or content faithfully in a short paragraph or a few points, in the order the section gives them, citing the sources. Do not add anything the section does not say.`,
} as const;

/** The longest section summarised at once: past this, its beginning. */
const SUMMARY_CHARS = 14_000;
const COMPARE_PER_EDITION = 2;

/** The sources for a research tool, and the request it stands for. */
async function taskSources(
  tx: Tx,
  embedder: Embedder | null,
  task: Task,
): Promise<{ question: string; sources: Retrieved[]; edition?: string } | null> {
  if (task.kind === 'summarize') {
    const sec = (
      await sql<{ edition_id: string; label: string }>`
        select s.edition_id,
               concat_ws(' ', coalesce(e.abbreviation, e.title), coalesce(s.label, s.title)) as label
          from library.section s join library.edition e on e.id = s.edition_id
         where s.id = ${task.section_id}`.execute(tx)
    ).rows[0];
    if (!sec) return null;
    const passages = (
      await sql<{ id: string; text: string; section_id: string | null; kind: string }>`
        select id, text, section_id, kind from library.passage
         where section_id = ${task.section_id} order by seq`.execute(tx)
    ).rows;
    const kept: typeof passages = [];
    let total = 0;
    for (const p of passages) {
      total += p.text.length + 1;
      if (kept.length > 0 && total > SUMMARY_CHARS) break;
      kept.push(p);
    }
    const chunks = chunkPassages(kept, { target: 1400, max: 2000 });
    const sources = await labelled(
      tx,
      chunks.map((c) => ({
        edition_id: sec.edition_id,
        start_passage_id: c.start,
        end_passage_id: c.end,
        text: c.text,
        score: 1,
      })),
    );
    const partial = kept.length < passages.length ? ' (its first part)' : '';
    return {
      question: `Summarise ${sec.label.trim()}${partial}.`,
      sources,
      edition: sec.edition_id,
    };
  }
  const p = (
    await sql<{
      id: string;
      edition_id: string;
      text: string;
      canon: string | null;
      scripture: boolean;
    }>`
      select p.id, p.edition_id, p.text, p.canon_range::text as canon, w.kind = 'scripture' as scripture
        from library.passage p
        join library.edition e on e.id = p.edition_id join library.work w on w.id = e.work_id
       where p.id = ${task.passage_id}`.execute(tx)
  ).rows[0];
  if (!p) return null;
  type Found = Omit<Retrieved, 'handle' | 'title'>;
  const found: Found[] = [];
  const perEdition = new Map<string, number>();
  const take = (f: Found) => {
    const n = perEdition.get(f.edition_id) ?? 0;
    if (f.edition_id === p.edition_id || n >= COMPARE_PER_EDITION || found.length >= SOURCES)
      return;
    if (found.some((x) => x.start_passage_id === f.start_passage_id)) return;
    perEdition.set(f.edition_id, n + 1);
    found.push(f);
  };
  // Passages elsewhere tied to the same verses (commentary on them), then
  // passages near it in meaning, in books other than Scripture.
  if (p.canon)
    for (const r of (
      await sql<{ id: string; edition_id: string; text: string }>`
        select q.id, q.edition_id, q.text
          from library.passage q
          join library.edition e on e.id = q.edition_id join library.work w on w.id = e.work_id
         where e.status = 'ready' and w.kind <> 'scripture'
           and q.canon_range && ${p.canon}::int4range
         order by length(q.text) desc limit 40`.execute(tx)
    ).rows)
      take({
        edition_id: r.edition_id,
        start_passage_id: r.id,
        end_passage_id: r.id,
        text: r.text,
        score: 1,
      });
  if (embedder)
    for (const h of await semanticHits(tx, embedder, p.text, { limit: 60 })) {
      const scripture = (
        await sql<{ s: boolean }>`
          select w.kind = 'scripture' as s from library.edition e
            join library.work w on w.id = e.work_id where e.id = ${h.edition_id}`.execute(tx)
      ).rows[0]?.s;
      if (!scripture)
        take({
          edition_id: h.edition_id,
          start_passage_id: h.start_passage_id,
          end_passage_id: h.end_passage_id,
          text: h.text,
          score: h.similarity,
        });
    }
  const target = await labelled(tx, [
    {
      edition_id: p.edition_id,
      start_passage_id: p.id,
      end_passage_id: p.id,
      text: p.text,
      score: 1,
    },
  ]);
  const others = (await labelled(tx, found, true)).map((s, i) => ({ ...s, handle: `P${i + 2}` }));
  const label = target[0]?.title ?? 'this passage';
  return {
    question: `What do the authors in my library say about ${label}?`,
    // Only the passage itself is nothing to compare.
    sources: others.length ? [...target, ...others] : [],
  };
}

// ------------------------------------------------------------ verification

const cpLength = (s: string) => [...s].length;

/**
 * Where a quotation occurs in a source's text, in code points: word for word,
 * allowing only differences of white space (line breaks between passages).
 */
export function locateQuote(text: string, quote: string): { start: number; end: number } | null {
  const q = quote
    .trim()
    .replace(/^["“‘']+|["”’']+$/g, '')
    .trim();
  if (q.length < 3) return null;
  let at = text.indexOf(q);
  let len = q.length;
  if (at < 0) {
    const words = q.split(/\s+/).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const m = new RegExp(words.join('\\s+'), 'u').exec(text);
    if (!m) return null;
    at = m.index;
    len = m[0].length;
  }
  const start = cpLength(text.slice(0, at));
  return { start, end: start + cpLength(text.slice(at, at + len)) };
}

interface Checked {
  marker: number;
  source: Retrieved;
  quote: string | null;
  verified: boolean;
  at: { start: number; end: number } | null;
}

/**
 * Number the evidence in the order the answer first uses it, replacing each
 * [P3] handle with its marker [1]. A handle that was never given is dropped
 * from the text and counted.
 */
export function checkEvidence(
  result: Pick<AskResult, 'text' | 'evidence'>,
  sources: Retrieved[],
): { text: string; evidence: Checked[]; unknown: string[] } {
  const byHandle = new Map(sources.map((s) => [s.handle, s]));
  const markers = new Map<string, number>();
  const unknown = new Set<string>();
  const handleRe = /\[\s*(P\d+(?:\s*,\s*P\d+)*)\s*\]/g;
  let text = result.text
    .replace(handleRe, (_, list: string) => {
      const out: string[] = [];
      for (const h of list.split(/\s*,\s*/)) {
        if (!byHandle.has(h)) {
          unknown.add(h);
          continue;
        }
        if (!markers.has(h)) markers.set(h, markers.size + 1);
        const n = `[${markers.get(h)}]`;
        if (!out.includes(n)) out.push(n);
      }
      return out.join('');
    })
    .replace(/[ \t]+([.,;:])/g, '$1')
    .trim();
  // Evidence listed but not marked in the text still counts: its markers go
  // at the end, so the reader can see what the answer rests on.
  const late: string[] = [];
  for (const e of result.evidence) {
    if (byHandle.has(e.handle) && !markers.has(e.handle)) {
      markers.set(e.handle, markers.size + 1);
      late.push(`[${markers.size}]`);
    } else if (!byHandle.has(e.handle)) unknown.add(e.handle);
  }
  if (late.length) text = `${text} ${late.join('')}`;
  const evidence: Checked[] = [];
  for (const [handle, marker] of markers) {
    const source = byHandle.get(handle) as Retrieved;
    const quotes = result.evidence
      .filter((e) => e.handle === handle && e.quote?.trim())
      .map((e) => e.quote as string);
    let quote: string | null = null;
    let at: Checked['at'] = null;
    for (const q of quotes) {
      quote ??= q.trim();
      const found = locateQuote(source.text, q);
      if (found) {
        quote = q.trim();
        at = found;
        break;
      }
    }
    evidence.push({ marker, source, quote, verified: quote === null || at !== null, at });
  }
  return { text, evidence, unknown: [...unknown] };
}

/** Code point offset in a source's text → passage and offset in it. */
async function passageAt(tx: Tx, s: Retrieved, offsets: number[]) {
  const passages = (
    await sql<{ id: string; text: string; text_version: number; section_id: string | null }>`
      select p.id, p.text, p.text_version, p.section_id from library.passage p
       where p.edition_id = ${s.edition_id}
         and p.seq between (select seq from library.passage where id = ${s.start_passage_id})
                       and (select seq from library.passage where id = ${s.end_passage_id})
       order by p.seq`.execute(tx)
  ).rows;
  return offsets.map((o, k) => {
    let base = 0;
    for (const [i, p] of passages.entries()) {
      const len = cpLength(p.text);
      // An end exactly at a passage's end stays in it; a start there moves to the next.
      const last = i === passages.length - 1;
      if (o < base + len || (o === base + len && (k === 1 || last))) {
        return { passage: p, offset: o - base };
      }
      base += len + 1; // the '\n' between passages
    }
    const p = passages[passages.length - 1] as (typeof passages)[number];
    return { passage: p, offset: cpLength(p.text) };
  });
}

/** An anchor on the evidence: the quoted words, or the whole source. */
async function anchorFor(tx: Tx, userId: string, c: Checked): Promise<string> {
  const s = c.source;
  const range = c.at ?? { start: 0, end: cpLength(s.text) };
  const [a, b] = (await passageAt(tx, s, [range.start, range.end])) as [
    Awaited<ReturnType<typeof passageAt>>[number],
    Awaited<ReturnType<typeof passageAt>>[number],
  ];
  const chars = [...s.text];
  const exact = chars.slice(range.start, range.end).join('');
  const prefix = chars.slice(Math.max(0, range.start - 32), range.start).join('');
  const suffix = chars.slice(range.end, range.end + 32).join('');
  const row = (
    await sql<{ id: string }>`
      insert into study.anchor
             (user_id, edition_id, section_id, start_passage_id, start_offset, end_passage_id,
              end_offset, exact, prefix, suffix, start_text_version, end_text_version, origin)
      values (${userId}, ${s.edition_id}, ${a.passage.section_id}, ${a.passage.id}, ${a.offset},
              ${b.passage.id}, ${b.offset}, ${exact}, ${prefix}, ${suffix},
              ${a.passage.text_version}, ${b.passage.text_version}, 'ai')
      returning id`.execute(tx)
  ).rows[0] as { id: string };
  return row.id;
}

// ----------------------------------------------------------------- routes

const Ask = z.object({
  question: z.string().trim().min(3).max(2000).optional(),
  /** A research tool (4.4) instead of a free question. */
  task: Task.optional(),
  conversation_id: z.uuid().optional(),
  /** Only this book. */
  edition: z.uuid().optional(),
  /** Go ahead with a paid model, for a user who asked to be asked first (4.3). */
  allow_paid: z.boolean().default(false),
});

const estimate = (s: string) => Math.ceil(s.length / 3.5);

export function registerAsk(
  app: FastifyInstance,
  db: Db,
  requireUser: Guard,
  embedder: Embedder | null,
  adapters: Adapters,
) {
  const uid = (req: FastifyRequest) => req.userId as string;
  const configured = () => Object.values(adapters).some(Boolean);

  app.get('/api/ai/status', { preHandler: requireUser }, async (req) =>
    withUser(db, uid(req), async (tx) => {
      const r = (
        await sql<{ spent: string; limit: string; ask_first: boolean | null }>`
          select ai.month_spend(core.current_user_id())::text as spent,
                 (select ask_before_paid from ai.budget
                   where user_id = core.current_user_id()) as ask_first,
                 coalesce((select monthly_limit_usd from ai.budget
                            where user_id = core.current_user_id()), 2.00)::text as limit`.execute(
          tx,
        )
      ).rows[0] as { spent: string; limit: string; ask_first: boolean | null };
      const providers = (
        await sql<{ id: string; api: string; model: string; is_free: boolean; blocked: boolean }>`
          select id, api, model, is_free, coalesce(blocked_until > now(), false) as blocked
            from ai.provider where enabled order by priority`.execute(tx)
      ).rows.filter((p) => adapters[p.api]);
      return {
        available: configured() && providers.length > 0,
        providers: providers.map(({ api: _, ...p }) => p),
        spent_usd: Number(r.spent),
        limit_usd: Number(r.limit),
        ask_before_paid: r.ask_first ?? false,
      };
    }),
  );

  app.post('/api/ai/ask', { preHandler: requireUser }, async (req, reply) => {
    const body = Ask.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'invalid' });
    const q = body.data;
    if (!q.question && !q.task) return reply.code(400).send({ error: 'invalid' });
    if (!configured())
      return reply.code(503).send({
        error: 'not_configured',
        message: 'Ask is not set up on this server yet: no AI provider key is configured.',
      });
    const userId = uid(req);

    // Retrieval, the conversation so far, and the providers to try.
    const prep = await withUser(db, userId, async (tx) => {
      if (q.conversation_id) {
        const c = await sql`select 1 from ai.conversation where id = ${q.conversation_id}`.execute(
          tx,
        );
        if (c.rows.length === 0) return null;
      }
      const history = q.conversation_id
        ? (
            await sql<{ role: 'user' | 'assistant'; content: string }>`
              select role, content from (
                select role, content, created_at from ai.message
                 where conversation_id = ${q.conversation_id}
                 order by created_at desc limit 6) m
               order by created_at`.execute(tx)
          ).rows
        : [];
      const t = q.task ? await taskSources(tx, embedder, q.task) : null;
      if (q.task && !t) return null;
      const question = t?.question ?? (q.question as string);
      const system = q.task ? `${SYSTEM}\n\n${TASKS[q.task.kind]}` : SYSTEM;
      const sources = t ? t.sources : await retrieve(tx, embedder, question, q.edition);
      const input =
        estimate(system) +
        estimate(question) +
        history.reduce((n, m) => n + estimate(m.content), 0) +
        sources.reduce((n, s) => n + estimate(s.text) + 10, 0);
      const routes = (
        await sql<{
          id: string;
          api: string;
          model: string;
          is_free: boolean;
          input_usd_per_mtok: string;
          output_usd_per_mtok: string;
        }>`select * from ai.routes(core.current_user_id(), ${input}, ${MAX_OUT})`.execute(tx)
      ).rows.filter((r) => adapters[r.api]);
      const askFirst =
        (
          await sql<{ a: boolean }>`
            select ask_before_paid as a from ai.budget where user_id = core.current_user_id()`.execute(
            tx,
          )
        ).rows[0]?.a ?? false;
      return { history, sources, routes, input, askFirst, question, system };
    });
    if (!prep) return reply.code(404).send({ error: 'not_found' });
    const { history, sources, routes, input, askFirst, question, system } = prep;

    let answer: AskResult | null = null;
    let used: (typeof routes)[number] | null = null;
    if (sources.length === 0) {
      answer = {
        text:
          q.task?.kind === 'compare'
            ? 'No other author in your library seems to discuss this passage, so there is nothing to compare.'
            : q.task?.kind === 'summarize'
              ? 'This section has no text to summarise.'
              : 'No passage in your library seems to bear on this question, so there is nothing to answer it from.',
        evidence: [],
        inputTokens: 0,
        outputTokens: 0,
      };
    } else {
      if (routes.length === 0)
        return reply.code(402).send({
          error: 'limit_reached',
          message:
            'The free AI service is busy and your monthly AI limit is reached. Try again later.',
        });
      // Someone who wants to be asked before a paid model is used is asked,
      // with what this question would cost at most.
      const first = routes[0] as (typeof routes)[number];
      if (!first.is_free && askFirst && !q.allow_paid)
        return reply.code(409).send({
          error: 'confirm_paid',
          message: 'The free AI service is busy. Answering with the paid model costs a little.',
          model: first.model,
          estimate_usd:
            (input * Number(first.input_usd_per_mtok) +
              MAX_OUT * Number(first.output_usd_per_mtok)) /
            1e6,
        });
      const request: AskRequest = {
        system,
        question,
        history,
        sources: sources.map(({ handle, title, text }) => ({ handle, title, text })),
        maxTokens: MAX_OUT,
      };
      for (const r of routes) {
        const adapter = adapters[r.api] as Adapter;
        const cost = (a: AskResult) =>
          (a.inputTokens * Number(r.input_usd_per_mtok) +
            a.outputTokens * Number(r.output_usd_per_mtok)) /
          1e6;
        try {
          answer = await adapter.complete(r.model, request);
          used = r;
          await withUser(db, userId, (tx) =>
            sql`insert into ai.usage (user_id, provider_id, model, input_tokens, output_tokens, cost_usd, outcome)
                values (core.current_user_id(), ${r.id}, ${r.model}, ${answer?.inputTokens ?? 0},
                        ${answer?.outputTokens ?? 0}, ${answer ? cost(answer) : 0}, 'ok')`.execute(
              tx,
            ),
          );
          break;
        } catch (err) {
          const limited = err instanceof RateLimited;
          req.log.warn({ err, provider: r.id }, 'AI provider failed');
          await withUser(db, userId, async (tx) => {
            if (limited)
              await sql`update ai.provider
                           set blocked_until = now() + make_interval(secs => ${err.retryAfter})
                         where id = ${r.id}`.execute(tx);
            await sql`insert into ai.usage (user_id, provider_id, model, input_tokens, output_tokens, cost_usd, outcome)
                      values (core.current_user_id(), ${r.id}, ${r.model}, 0, 0, 0,
                              ${limited ? 'rate_limited' : 'error'})`.execute(tx);
          });
        }
      }
      if (!answer)
        return reply.code(503).send({
          error: 'unavailable',
          message: 'The AI service could not answer just now. Try again in a minute.',
        });
    }

    const checked = checkEvidence(answer, sources);
    return withUser(db, userId, async (tx) => {
      const conversationId =
        q.conversation_id ??
        (
          (
            await sql<{ id: string }>`
              insert into ai.conversation (user_id, title)
              values (core.current_user_id(), ${question.slice(0, 120)}) returning id`.execute(tx)
          ).rows[0] as { id: string }
        ).id;
      await sql`insert into ai.message (conversation_id, role, content)
                values (${conversationId}, 'user', ${question})`.execute(tx);
      const message = (
        await sql<{ id: string }>`
          insert into ai.message (conversation_id, role, content, provider, model, retrieval, created_at)
          values (${conversationId}, 'assistant', ${checked.text}, ${used?.id ?? null},
                  ${used?.model ?? null},
                  ${JSON.stringify({
                    question,
                    task: q.task ?? null,
                    edition: q.edition ?? null,
                    semantic: Boolean(embedder),
                    sources: sources.map((s) => ({
                      handle: s.handle,
                      edition_id: s.edition_id,
                      start_passage_id: s.start_passage_id,
                      end_passage_id: s.end_passage_id,
                      score: s.score,
                    })),
                    unknown_handles: checked.unknown,
                  })}::jsonb,
                  clock_timestamp())
          returning id`.execute(tx)
      ).rows[0] as { id: string };
      for (const e of checked.evidence) {
        const anchorId = await anchorFor(tx, userId, e);
        await sql`
          insert into ai.evidence (message_id, marker, use_kind, anchor_id, quote, quote_verified)
          values (${message.id}, ${e.marker}, ${e.quote && e.at ? 'quotation' : 'support'},
                  ${anchorId}, ${e.quote}, ${e.verified})`.execute(tx);
      }
      return { conversation_id: conversationId, message: await loadMessage(tx, message.id) };
    });
  });

  app.get('/api/ai/conversations', { preHandler: requireUser }, async (req) =>
    withUser(db, uid(req), async (tx) => ({
      conversations: (
        await sql`
          select c.id, c.title, c.created_at,
                 (select max(created_at) from ai.message m where m.conversation_id = c.id) as updated_at
            from ai.conversation c
           order by updated_at desc nulls last limit 100`.execute(tx)
      ).rows,
    })),
  );

  app.get('/api/ai/conversations/:id', { preHandler: requireUser }, async (req, reply) => {
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    return withUser(db, uid(req), async (tx) => {
      const c = (
        await sql`select id, title, created_at from ai.conversation where id = ${id}`.execute(tx)
      ).rows[0];
      if (!c) return reply.code(404).send({ error: 'not_found' });
      const ids = (
        await sql<{ id: string }>`
          select id from ai.message where conversation_id = ${id} order by created_at`.execute(tx)
      ).rows;
      const messages = [];
      for (const m of ids) messages.push(await loadMessage(tx, m.id));
      return { conversation: c, messages };
    });
  });
}

/** A message with its evidence, each resolved to where it is in the library. */
async function loadMessage(tx: Tx, id: string) {
  const m = (
    await sql<Record<string, unknown>>`
      select id, role, content, provider, model, created_at from ai.message where id = ${id}`.execute(
      tx,
    )
  ).rows[0] as Record<string, unknown>;
  const evidence = (
    await sql<Record<string, unknown>>`
      select ev.marker, ev.use_kind, ev.quote, ev.quote_verified, ev.anchor_id,
             a.edition_id, a.section_id, a.start_passage_id, a.end_passage_id, a.exact, a.status,
             e.abbreviation, e.title as edition_title,
             sp.passage_key as start_key, ep.passage_key as end_key,
             coalesce(s.label, s.title) as section_label
        from ai.evidence ev
        join study.anchor a on a.id = ev.anchor_id
        join library.edition e on e.id = a.edition_id
        join library.passage sp on sp.id = a.start_passage_id
        join library.passage ep on ep.id = a.end_passage_id
        left join library.section s on s.id = a.section_id
       where ev.message_id = ${id}
       order by ev.marker`.execute(tx)
  ).rows;
  return { ...m, evidence };
}
