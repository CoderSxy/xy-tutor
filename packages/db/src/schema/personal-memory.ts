import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { studentProfiles } from "./auth.js";
import { messageVersions } from "./conversations.js";
import { learningSummaries } from "./knowledge.js";
import { learningTasks } from "./learning.js";

export const personalMemorySettings = pgTable("personal_memory_settings", {
  studentId: uuid("student_id")
    .primaryKey()
    .references(() => studentProfiles.id),
  enabled: boolean().notNull().default(false),
  generation: integer().notNull().default(1),
});

export const personalMemories = pgTable(
  "personal_memories",
  {
    id: uuid().primaryKey().defaultRandom(),
    studentId: uuid("student_id")
      .notNull()
      .references(() => studentProfiles.id),
    memoryKey: text("memory_key").notNull(),
    kind: text().notNull(),
    content: jsonb().notNull(),
    summaryId: uuid("summary_id").references(() => learningSummaries.id),
    taskId: uuid("task_id").references(() => learningTasks.id),
    sourceVersionId: uuid("source_version_id").references(
      () => messageVersions.id,
    ),
    removed: boolean().notNull().default(false),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique().on(t.studentId, t.memoryKey),
    index("personal_memories_student_updated")
      .on(t.studentId, t.updatedAt.desc())
      .where(sql`NOT ${t.removed}`),
  ],
);
