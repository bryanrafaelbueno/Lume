ALTER TABLE users ADD COLUMN IF NOT EXISTS ai_assistant_instructions_page_id TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS ai_assistant_instructions_page_title TEXT;
ALTER TABLE ai_skills ADD COLUMN IF NOT EXISTS default_record_id TEXT;
ALTER TABLE ai_skills ADD COLUMN IF NOT EXISTS default_database_id TEXT;
ALTER TABLE ai_skills ADD COLUMN IF NOT EXISTS default_data_source_id TEXT;
