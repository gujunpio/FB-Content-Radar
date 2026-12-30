-- Phase 4: AI settings seed (default OpenRouter model ID stored in DB settings, never hardcoded in code)
-- and generation query indexes for daily limit & post history.

INSERT OR IGNORE INTO settings (key, value_json) VALUES (
  'ai',
  '{"model":"google/gemini-3.1-flash-lite","audience":"Cộng đồng người dùng Facebook tại Việt Nam","brandVoice":"Tự nhiên, súc tích, chân thực, dễ đọc trên mạng xã hội Việt Nam","dailyLimit":50}'
);

CREATE INDEX IF NOT EXISTS idx_generations_created_at ON generations(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_generations_post_id ON generations(post_id, created_at DESC);
