ALTER TABLE knowledge_items
  ALTER COLUMN batch_id DROP NOT NULL,
  ALTER COLUMN parse_run_id DROP NOT NULL,
  ADD COLUMN document jsonb,
  ADD COLUMN document_text text NOT NULL DEFAULT '',
  ADD COLUMN current_version_id uuid,
  ADD COLUMN base_version_id uuid;
--> statement-breakpoint
CREATE TABLE knowledge_item_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id uuid NOT NULL REFERENCES knowledge_items(id),
  title text NOT NULL,
  summary text NOT NULL,
  document jsonb,
  document_text text NOT NULL,
  content_hash text NOT NULL,
  published_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX knowledge_item_versions_item_idx ON knowledge_item_versions(item_id, published_at);
--> statement-breakpoint
ALTER TABLE knowledge_items ADD CONSTRAINT knowledge_current_version_fk
  FOREIGN KEY(current_version_id) REFERENCES knowledge_item_versions(id);
--> statement-breakpoint
WITH snapshot AS (
  INSERT INTO knowledge_item_versions(item_id,title,summary,document_text,content_hash,published_at)
  SELECT id,title,summary,'',md5(jsonb_build_array(title,summary)::text),coalesce(published_at,updated_at)
  FROM knowledge_items WHERE status IN ('published','withdrawn')
  RETURNING id,item_id
)
UPDATE knowledge_items i SET current_version_id=s.id FROM snapshot s WHERE i.id=s.item_id;
--> statement-breakpoint
UPDATE knowledge_items d SET base_version_id=i.current_version_id
FROM knowledge_items i WHERE d.replaces_item_id=i.id AND d.status='pending_review';
