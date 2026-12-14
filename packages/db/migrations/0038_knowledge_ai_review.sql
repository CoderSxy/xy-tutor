CREATE TABLE knowledge_review_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid NOT NULL REFERENCES users(id),
  request_key text NOT NULL,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','pausing','paused','completed','cancelled','failed')),
  auto_repair boolean NOT NULL,
  sequence integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (actor_id, request_key)
);
--> statement-breakpoint
CREATE TABLE knowledge_review_targets (
  run_id uuid NOT NULL REFERENCES knowledge_review_runs(id),
  item_id uuid NOT NULL REFERENCES knowledge_items(id),
  snapshot jsonb NOT NULL,
  source_text text,
  status text NOT NULL DEFAULT 'queued',
  PRIMARY KEY (run_id,item_id)
);
--> statement-breakpoint
CREATE INDEX knowledge_review_targets_item_idx ON knowledge_review_targets(item_id);
--> statement-breakpoint
CREATE TABLE knowledge_review_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL,
  item_id uuid NOT NULL,
  phase text NOT NULL CHECK (phase IN ('review','repair','recheck','adopt','error')),
  status text NOT NULL,
  issues jsonb NOT NULL DEFAULT '[]',
  model text,
  rule_version text NOT NULL DEFAULT 'knowledge-review-v1',
  before_content jsonb,
  after_content jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (run_id,item_id,phase),
  FOREIGN KEY (run_id,item_id) REFERENCES knowledge_review_targets(run_id,item_id)
);
--> statement-breakpoint
ALTER TABLE knowledge_parse_runs ADD COLUMN auto_ai_review boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE knowledge_parse_runs ADD COLUMN review_source_text text;
--> statement-breakpoint
ALTER TABLE knowledge_item_versions ADD COLUMN ai_review_run_id uuid, ADD COLUMN ai_review_item_id uuid;
--> statement-breakpoint
ALTER TABLE knowledge_item_versions ADD CONSTRAINT knowledge_version_review_fk
  FOREIGN KEY (ai_review_run_id,ai_review_item_id) REFERENCES knowledge_review_targets(run_id,item_id);
