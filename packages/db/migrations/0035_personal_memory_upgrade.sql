ALTER TABLE personal_memory_settings
  ALTER COLUMN enabled SET DEFAULT true;
--> statement-breakpoint
INSERT INTO personal_memory_settings(student_id, enabled, generation)
SELECT id, true, 1 FROM student_profiles
ON CONFLICT (student_id) DO NOTHING;
--> statement-breakpoint
ALTER TABLE personal_memories
  DROP CONSTRAINT IF EXISTS personal_memories_kind_check;
--> statement-breakpoint
ALTER TABLE personal_memories
  ADD CONSTRAINT personal_memories_kind_check
  CHECK (kind IN ('preference','goal','observation','pitfall','strength'));
