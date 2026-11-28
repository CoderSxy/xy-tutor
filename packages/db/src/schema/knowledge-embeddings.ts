import {
  index,
  integer,
  pgTable,
  primaryKey,
  real,
  text,
  uuid,
} from "drizzle-orm/pg-core";
import { knowledgeItemVersions } from "./knowledge-base.js";

export const knowledgeEmbeddings = pgTable(
  "knowledge_embeddings",
  {
    versionId: uuid("version_id")
      .notNull()
      .references(() => knowledgeItemVersions.id),
    segment: integer().notNull(),
    model: text().notNull(),
    dimensions: integer().notNull(),
    chunkerVersion: integer("chunker_version").notNull(),
    contentHash: text("content_hash").notNull(),
    embedding: real().array().notNull(),
  },
  (t) => [
    primaryKey({
      columns: [
        t.versionId,
        t.model,
        t.dimensions,
        t.chunkerVersion,
        t.segment,
      ],
    }),
    index("knowledge_embeddings_model_idx").on(
      t.model,
      t.dimensions,
      t.chunkerVersion,
    ),
  ],
);
