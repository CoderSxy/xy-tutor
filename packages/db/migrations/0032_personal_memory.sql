CREATE TABLE personal_memory_settings (
  student_id uuid PRIMARY KEY REFERENCES student_profiles(id),
  enabled boolean NOT NULL DEFAULT false,
  generation integer NOT NULL DEFAULT 1
);
--> statement-breakpoint
CREATE TABLE personal_memories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id uuid NOT NULL REFERENCES student_profiles(id),
  memory_key text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('preference','goal','observation')),
  content jsonb NOT NULL,
  summary_id uuid REFERENCES learning_summaries(id),
  task_id uuid REFERENCES learning_tasks(id),
  source_version_id uuid REFERENCES message_versions(id),
  removed boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(student_id,memory_key)
);
--> statement-breakpoint
CREATE INDEX personal_memories_student_updated ON personal_memories(student_id,updated_at DESC) WHERE NOT removed;
