CREATE TABLE question_bank_imports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  file_id uuid NOT NULL REFERENCES files(id),
  created_by uuid NOT NULL REFERENCES users(id),
  default_skill_id uuid REFERENCES skills(id),
  default_knowledge_item_id uuid REFERENCES knowledge_items(id),
  source_ref text,
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued','processing','review','published','failed')),
  total_pages integer NOT NULL DEFAULT 0,
  processed_pages integer NOT NULL DEFAULT 0,
  candidate_count integer NOT NULL DEFAULT 0,
  published_count integer NOT NULL DEFAULT 0,
  error_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX question_bank_imports_created_idx ON question_bank_imports(created_at DESC);
--> statement-breakpoint
CREATE TABLE question_bank_import_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  import_id uuid NOT NULL REFERENCES question_bank_imports(id) ON DELETE CASCADE,
  ordinal integer NOT NULL,
  page_range text,
  stem text NOT NULL,
  reference_answer text NOT NULL DEFAULT '',
  presentation jsonb,
  skill_id uuid REFERENCES skills(id),
  knowledge_item_id uuid REFERENCES knowledge_items(id),
  difficulty_band text NOT NULL DEFAULT 'medium'
    CHECK (difficulty_band IN ('easy','medium','challenge')),
  complexity_band integer NOT NULL DEFAULT 1
    CHECK (complexity_band BETWEEN 1 AND 3),
  duplicate_of_entry_id uuid REFERENCES question_bank_entries(id),
  duplicate_similarity real,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','skipped','published')),
  published_entry_id uuid REFERENCES question_bank_entries(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX question_bank_import_items_import_idx ON question_bank_import_items(import_id, ordinal);
--> statement-breakpoint
CREATE TABLE question_embeddings (
  entry_id uuid NOT NULL REFERENCES question_bank_entries(id) ON DELETE CASCADE,
  model text NOT NULL,
  dimensions integer NOT NULL CHECK (dimensions BETWEEN 1 AND 2048),
  content_hash text NOT NULL,
  embedding real[] NOT NULL CHECK (cardinality(embedding) = dimensions),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (entry_id, model, dimensions)
);
--> statement-breakpoint
CREATE INDEX question_embeddings_model_idx ON question_embeddings(model, dimensions);
--> statement-breakpoint
ALTER TABLE personal_memories
  ADD COLUMN IF NOT EXISTS mistake_id uuid REFERENCES student_mistakes(id) ON DELETE SET NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS personal_memories_mistake_idx
  ON personal_memories(student_id, mistake_id) WHERE mistake_id IS NOT NULL AND NOT removed;
