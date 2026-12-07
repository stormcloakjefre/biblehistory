-- Groq retired llama-3.3-70b-versatile; gpt-oss-120b is its largest model on
-- the free tier (8,000 tokens a minute caps one request).
update ai.provider set model = 'openai/gpt-oss-120b', max_request_tokens = 8000
 where id = 'groq-free' and model = 'llama-3.3-70b-versatile';
