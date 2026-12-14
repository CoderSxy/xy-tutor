ALTER TABLE knowledge_review_events DROP CONSTRAINT knowledge_review_events_phase_check;
--> statement-breakpoint
ALTER TABLE knowledge_review_events ADD CONSTRAINT knowledge_review_events_phase_check
  CHECK (phase IN ('review','repair','recheck','adopt','error','invalidate'));
