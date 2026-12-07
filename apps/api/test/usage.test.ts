/** AI usage and limits (4.3), with a stand-in paid provider. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Adapter } from '../src/ask.ts';
import { ingesting } from '../src/uploads.ts';
import { type Harness, integrationEnabled, MEMBER, OWNER, startHarness } from './harness.ts';

describe.skipIf(!integrationEnabled)('AI usage and limits (integration)', () => {
  let h: Harness;
  let owner: string;
  let member: string;
  let calls = 0;
  const claude: Adapter = {
    async complete(_model, req) {
      calls++;
      return {
        text: `Yes [${req.sources[0]?.handle}].`,
        evidence: [],
        inputTokens: 1_000_000,
        outputTokens: 200_000,
      };
    },
  };

  beforeAll(async () => {
    h = await startHarness({ adapters: { anthropic: claude } });
    owner = await h.signIn(OWNER);
    member = await h.signIn(MEMBER);
    const up = await h.app.inject({
      method: 'POST',
      url: `/api/uploads?${new URLSearchParams({ filename: 'b.txt', rights: 'personal_copy' })}`,
      headers: { cookie: member, 'content-type': 'application/octet-stream' },
      payload: Buffer.from('Shepherds keep watch over their flocks by night.'),
    });
    await ingesting.get(up.json().id as string);
  });
  afterAll(() => h?.close());

  const get = (cookie: string, url: string) => h.app.inject({ url, headers: { cookie } });
  const setBudget = (cookie: string, userId: string, payload: object) =>
    h.app.inject({ method: 'PUT', url: `/api/ai/budgets/${userId}`, headers: { cookie }, payload });
  const ask = (payload: object) =>
    h.app.inject({ method: 'POST', url: '/api/ai/ask', headers: { cookie: member }, payload });

  it('lets only the owner see everyone and set limits', async () => {
    expect((await get(member, '/api/ai/budgets')).statusCode).toBe(403);
    expect(
      (await setBudget(member, h.memberId, { monthly_limit_usd: 100, ask_before_paid: false }))
        .statusCode,
    ).toBe(403);
    const set = await setBudget(owner, h.memberId, { monthly_limit_usd: 1, ask_before_paid: true });
    expect(set.statusCode).toBe(200);
    expect((await get(member, '/api/ai/usage')).json()).toMatchObject({
      limit_usd: 1,
      ask_before_paid: true,
      spent_usd: 0,
    });
  });

  it('asks before using the paid model, then meters it', async () => {
    const first = await ask({ question: 'Who keeps watch over flocks?' });
    expect(first.statusCode).toBe(409);
    expect(first.json()).toMatchObject({ error: 'confirm_paid', model: 'claude-haiku-5-5' });
    expect(first.json().estimate_usd).toBeGreaterThan(0);
    expect(calls).toBe(0);

    const go = await ask({ question: 'Who keeps watch over flocks?', allow_paid: true });
    expect(go.statusCode).toBe(200);
    const usage = (await get(member, '/api/ai/usage')).json();
    expect(usage.spent_usd).toBeCloseTo(0.2);
    expect(usage.services).toEqual([
      expect.objectContaining({ provider_id: 'claude-haiku', answers: 1, cost_usd: 0.2 }),
    ]);
    expect(usage.months).toHaveLength(1);

    // The owner sees the member's spending, without anything they asked.
    const all = (await get(owner, '/api/ai/budgets')).json();
    expect(all.total_usd).toBeCloseTo(0.2);
    const m = all.users.find((u: { id: string }) => u.id === h.memberId);
    expect(m).toMatchObject({ spent_usd: 0.2, limit_usd: 1, ask_before_paid: true, answers: 1 });
    expect(JSON.stringify(all)).not.toContain('flocks');

    // Over the limit: refused before anything is sent.
    await setBudget(owner, h.memberId, { monthly_limit_usd: 0.2, ask_before_paid: false });
    expect((await ask({ question: 'Who keeps watch over flocks?' })).statusCode).toBe(402);
    expect(calls).toBe(1);
  });
});
