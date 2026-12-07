-- Milestone 4.3: AI usage and limits.
--
-- The owner sets each person's monthly limit, which may mean creating their
-- budget row (row-level security still lets only the owner write it), and
-- sees what everyone's AI use costs. ai.usage holds tokens and cost only,
-- never questions or answers, so reading it shows nobody's research.
grant insert on ai.budget to rlw_app;
create policy owner_reads on ai.usage for select using (core.current_user_is_owner());
