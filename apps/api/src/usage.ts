/**
 * AI usage and limits (milestone 4.3).
 *
 *   GET /api/ai/usage             this user's AI use: this month by service, and recent months
 *   GET /api/ai/budgets           (owner) everyone's spending and limits, and each service's month
 *   PUT /api/ai/budgets/:userId   (owner) set someone's monthly limit and whether to ask first
 *
 * Usage rows hold tokens and cost, never questions or answers. Row-level
 * security decides what each query sees: a user their own use, the owner
 * everyone's (migration 0017); only the owner may write a budget.
 */
import { type Db, sql, withUser } from '@rlw/db';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';

type Guard = (req: FastifyRequest, reply: FastifyReply) => Promise<unknown>;

/** The limit of someone without a budget row (as in ai.routes). */
export const DEFAULT_LIMIT_USD = 2;

const Budget = z.object({
  monthly_limit_usd: z.number().min(0).max(1000),
  ask_before_paid: z.boolean(),
});

const byService = sql`
  select u.provider_id, p.model, p.is_free,
         count(*) filter (where u.outcome = 'ok')::int as answers,
         count(*) filter (where u.outcome = 'rate_limited')::int as rate_limited,
         count(*) filter (where u.outcome = 'error')::int as errors,
         coalesce(sum(u.input_tokens), 0)::int as input_tokens,
         coalesce(sum(u.output_tokens), 0)::int as output_tokens,
         coalesce(sum(u.cost_usd), 0)::float as cost_usd
    from ai.usage u join ai.provider p on p.id = u.provider_id
   where u.created_at >= date_trunc('month', now())`;

export function registerUsage(app: FastifyInstance, db: Db, requireUser: Guard) {
  const uid = (req: FastifyRequest) => req.userId as string;
  const isOwner = async (tx: Parameters<Parameters<typeof withUser>[2]>[0]) =>
    (await sql<{ o: boolean }>`select core.current_user_is_owner() as o`.execute(tx)).rows[0]?.o;

  app.get('/api/ai/usage', { preHandler: requireUser }, async (req) =>
    withUser(db, uid(req), async (tx) => {
      const mine = sql`u.user_id = core.current_user_id()`;
      const services = (
        await sql<{ cost_usd: number }>`${byService} and ${mine}
                  group by u.provider_id, p.model, p.is_free, p.priority order by p.priority`.execute(
          tx,
        )
      ).rows;
      const months = (
        await sql<{ month: string; answers: number; cost_usd: number }>`
          select to_char(date_trunc('month', created_at), 'YYYY-MM') as month,
                 count(*) filter (where outcome = 'ok')::int as answers,
                 coalesce(sum(cost_usd), 0)::float as cost_usd
            from ai.usage u
           where ${mine} and created_at >= date_trunc('month', now()) - interval '5 months'
           group by 1 order by 1 desc`.execute(tx)
      ).rows;
      const b = (
        await sql<{ limit: number; ask: boolean | null }>`
          select coalesce((select monthly_limit_usd from ai.budget
                            where user_id = core.current_user_id()), ${DEFAULT_LIMIT_USD})::float as limit,
                 (select ask_before_paid from ai.budget where user_id = core.current_user_id()) as ask`.execute(
          tx,
        )
      ).rows[0] as { limit: number; ask: boolean | null };
      return {
        spent_usd: services.reduce((n, s) => n + (s.cost_usd as number), 0),
        limit_usd: b.limit,
        ask_before_paid: b.ask ?? false,
        services,
        months,
      };
    }),
  );

  app.get('/api/ai/budgets', { preHandler: requireUser }, async (req, reply) =>
    withUser(db, uid(req), async (tx) => {
      if (!(await isOwner(tx))) return reply.code(403).send({ error: 'owner_only' });
      const users = (
        await sql`
          select u.id, u.display_name, u.email, u.role, u.disabled_at,
                 coalesce(b.monthly_limit_usd, ${DEFAULT_LIMIT_USD})::float as limit_usd,
                 coalesce(b.ask_before_paid, false) as ask_before_paid,
                 b.user_id is not null as has_budget,
                 coalesce(m.spent, 0)::float as spent_usd,
                 coalesce(m.answers, 0)::int as answers
            from core.app_user u
            left join ai.budget b on b.user_id = u.id
            left join (select user_id, sum(cost_usd) as spent,
                              count(*) filter (where outcome = 'ok') as answers
                         from ai.usage where created_at >= date_trunc('month', now())
                        group by user_id) m on m.user_id = u.id
           order by u.created_at`.execute(tx)
      ).rows;
      const services = (
        await sql<{
          cost_usd: number;
        }>`${byService} group by u.provider_id, p.model, p.is_free, p.priority
                  order by p.priority`.execute(tx)
      ).rows;
      return {
        users,
        services,
        total_usd: services.reduce((n, s) => n + (s.cost_usd as number), 0),
      };
    }),
  );

  app.put('/api/ai/budgets/:userId', { preHandler: requireUser }, async (req, reply) => {
    const { userId } = z.object({ userId: z.uuid() }).parse(req.params);
    const body = Budget.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'invalid' });
    return withUser(db, uid(req), async (tx) => {
      if (!(await isOwner(tx))) return reply.code(403).send({ error: 'owner_only' });
      const seen = await sql`select 1 from core.app_user where id = ${userId}`.execute(tx);
      if (seen.rows.length === 0) return reply.code(404).send({ error: 'not_found' });
      await sql`
        insert into ai.budget (user_id, monthly_limit_usd, ask_before_paid)
        values (${userId}, ${body.data.monthly_limit_usd}, ${body.data.ask_before_paid})
        on conflict (user_id) do update
           set monthly_limit_usd = excluded.monthly_limit_usd,
               ask_before_paid = excluded.ask_before_paid`.execute(tx);
      return body.data;
    });
  });
}
