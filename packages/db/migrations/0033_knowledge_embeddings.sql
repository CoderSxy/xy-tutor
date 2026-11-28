CREATE TABLE knowledge_embeddings (
  version_id uuid NOT NULL REFERENCES knowledge_item_versions(id),
  segment integer NOT NULL CHECK(segment >= 0),
  model text NOT NULL,
  dimensions integer NOT NULL CHECK(dimensions BETWEEN 1 AND 2048),
  chunker_version integer NOT NULL,
  content_hash text NOT NULL,
  embedding real[] NOT NULL CHECK(cardinality(embedding)=dimensions),
  PRIMARY KEY(version_id,model,dimensions,chunker_version,segment)
);
--> statement-breakpoint
CREATE INDEX knowledge_embeddings_model_idx ON knowledge_embeddings(model,dimensions,chunker_version);
