-- Milestone 4.2: Ask, grounded answers from the library.
--
-- The two providers of architecture §6.6. Groq's free tier is tried first;
-- one request there is capped by its tokens-per-minute quota. Claude Haiku is
-- used when Groq is rate-limited or the question is too big for it, and only
-- while the user's monthly limit has room. A provider whose key is not set on
-- the server is skipped by the API.
insert into ai.provider (id, api, model, priority, is_free, max_request_tokens,
                         input_usd_per_mtok, output_usd_per_mtok)
values ('groq-free', 'openai-compatible', 'llama-3.3-70b-versatile', 10, true, 6000, 0, 0),
       ('claude-haiku', 'anthropic', 'claude-haiku-5-5', 20, false, null, 0.10, 0.50)
on conflict (id) do nothing;

-- Every provider that may take a request, in the order to try them (ai.route
-- gives only the first). A user without a budget row has the default limit.
create function ai.routes(p_user uuid, p_in_tokens int, p_out_tokens int)
returns table (id text, api text, model text, is_free boolean,
               input_usd_per_mtok numeric, output_usd_per_mtok numeric)
language sql stable as $$
  select p.id, p.api, p.model, p.is_free, p.input_usd_per_mtok, p.output_usd_per_mtok
    from ai.provider p
   where p.enabled
     and (p.blocked_until is null or p.blocked_until <= now())
     and (p.max_request_tokens is null or p_in_tokens + p_out_tokens <= p.max_request_tokens)
     and (p.is_free or
          ai.month_spend(p_user)
            + (p_in_tokens * p.input_usd_per_mtok + p_out_tokens * p.output_usd_per_mtok) / 1e6
            <= coalesce((select monthly_limit_usd from ai.budget b where b.user_id = p_user), 2.00))
   order by p.priority
$$;

create or replace function ai.route(p_user uuid, p_in_tokens int, p_out_tokens int) returns text
language sql stable as $$ select id from ai.routes(p_user, p_in_tokens, p_out_tokens) limit 1 $$;

create index message_conversation_idx on ai.message (conversation_id, created_at);
create index evidence_message_idx on ai.evidence (message_id);
create index conversation_user_idx on ai.conversation (user_id, created_at);
