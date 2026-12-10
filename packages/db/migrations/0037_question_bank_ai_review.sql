ALTER TABLE question_bank_imports
  ADD COLUMN IF NOT EXISTS ai_review_status text NOT NULL DEFAULT 'none'
    CHECK (ai_review_status IN ('none','queued','running','done','failed')),
  ADD COLUMN IF NOT EXISTS ai_reviewed_count integer NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE question_bank_import_items
  ADD COLUMN IF NOT EXISTS ai_review_status text NOT NULL DEFAULT 'none'
    CHECK (ai_review_status IN ('none','queued','pass','fail','needs_human')),
  ADD COLUMN IF NOT EXISTS ai_review_summary text,
  ADD COLUMN IF NOT EXISTS ai_review_issues jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS ai_reviewed_at timestamptz;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS question_bank_import_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  import_id uuid NOT NULL REFERENCES question_bank_imports(id) ON DELETE CASCADE,
  item_id uuid NOT NULL REFERENCES question_bank_import_items(id) ON DELETE CASCADE,
  action text NOT NULL CHECK (action IN ('ai_review','ai_repair')),
  verdict text NOT NULL CHECK (verdict IN ('pass','fail','needs_human')),
  summary text NOT NULL DEFAULT '',
  issues jsonb NOT NULL DEFAULT '[]'::jsonb,
  before_stem text,
  after_stem text,
  before_answer text,
  after_answer text,
  model_id text,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS question_bank_import_reviews_item_idx
  ON question_bank_import_reviews(item_id, created_at DESC);
