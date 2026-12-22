ALTER TABLE ai_skills DROP COLUMN IF EXISTS default_data_source_id;
ALTER TABLE ai_skills DROP COLUMN IF EXISTS default_database_id;
ALTER TABLE ai_skills DROP COLUMN IF EXISTS default_record_id;
ALTER TABLE users DROP COLUMN IF EXISTS ai_assistant_instructions_page_title;
ALTER TABLE users DROP COLUMN IF EXISTS ai_assistant_instructions_page_id;
