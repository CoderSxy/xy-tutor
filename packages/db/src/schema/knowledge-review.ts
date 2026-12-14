import {
  foreignKey,
  pgTable,
  boolean,
  index,
  integer,
  jsonb,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { users } from "./auth.js";
import { knowledgeItems } from "./knowledge-base.js";

export const knowledgeReviewRuns = pgTable(
  "knowledge_review_runs",
  {
    id: uuid().primaryKey().defaultRandom(),
    actorId: uuid("actor_id")
      .notNull()
      .references(() => users.id),
    requestKey: text("request_key").notNull(),
    status: text().notNull().default("queued"),
    autoRepair: boolean("auto_repair").notNull(),
    sequence: integer().notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [unique().on(t.actorId, t.requestKey)],
);

export const knowledgeReviewTargets = pgTable(
  "knowledge_review_targets",
  {
    runId: uuid("run_id")
      .notNull()
      .references(() => knowledgeReviewRuns.id),
    itemId: uuid("item_id")
      .notNull()
      .references(() => knowledgeItems.id),
    snapshot: jsonb().notNull(),
    sourceText: text("source_text"),
    status: text().notNull().default("queued"),
  },
  (t) => [
    primaryKey({ columns: [t.runId, t.itemId] }),
    index("knowledge_review_targets_item_idx").on(t.itemId),
  ],
);

export const knowledgeReviewEvents = pgTable(
  "knowledge_review_events",
  {
    id: uuid().primaryKey().defaultRandom(),
    runId: uuid("run_id").notNull(),
    itemId: uuid("item_id").notNull(),
    phase: text().notNull(),
    status: text().notNull(),
    issues: jsonb().notNull().default([]),
    model: text(),
    ruleVersion: text("rule_version").notNull().default("knowledge-review-v1"),
    beforeContent: jsonb("before_content"),
    afterContent: jsonb("after_content"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique().on(t.runId, t.itemId, t.phase),
    foreignKey({
      columns: [t.runId, t.itemId],
      foreignColumns: [
        knowledgeReviewTargets.runId,
        knowledgeReviewTargets.itemId,
      ],
    }),
  ],
);
