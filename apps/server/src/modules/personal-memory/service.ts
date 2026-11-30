import type { Pool, PoolClient } from "pg";
import { z } from "zod";
import { enqueueJob } from "../../jobs/queue.js";
import type { JobHandler } from "../../jobs/runner.js";
import { AppError } from "../../../../../packages/contracts/src/api.js";
import type { StudentScope } from "../../../../../packages/contracts/src/domain.js";
import {
  memoryPreferences,
  memoryProfileInput,
  type MemoryItem,
  type PersonalMemory,
} from "../../../../../packages/contracts/src/personal-memory.js";
import {
  inTransaction,
  type Database,
} from "../../../../../packages/db/src/client.js";

export const PERSONAL_MEMORY_JOB = "learning.personal-memory";

type MemoryRow = Omit<MemoryItem, "updatedAt"> & {
  memoryKey: string;
  updatedAt: Date;
};

const validEvidence = `
  AND (m.mistake_id IS NULL OR EXISTS (SELECT 1 FROM student_mistakes sm
    WHERE sm.id=m.mistake_id AND sm.student_id=m.student_id AND sm.lifecycle='active'))
  AND (m.task_id IS NULL OR EXISTS (SELECT 1 FROM learning_tasks t
    WHERE t.id=m.task_id AND t.student_id=m.student_id AND t.status='completed' AND t.deleted_at IS NULL))
  AND NOT EXISTS (SELECT 1 FROM evidence_invalidations i WHERE i.student_id=m.student_id AND i.evidence_version_id=m.source_version_id)
  AND (m.source_version_id IS NULL OR EXISTS (
    SELECT 1 FROM message_versions v JOIN messages msg ON msg.id=v.message_id
    WHERE v.id=m.source_version_id AND v.version_no=msg.current_version
  ))
  AND NOT EXISTS (
    SELECT 1 FROM learning_summaries old JOIN learning_summaries newer
      ON newer.task_id=old.task_id AND newer.version_no>old.version_no
    WHERE old.id=m.summary_id
  )
  AND NOT EXISTS (
    SELECT 1 FROM summary_evidence e
    WHERE e.summary_id=m.summary_id AND (
      EXISTS (SELECT 1 FROM evidence_invalidations i WHERE i.student_id=m.student_id AND i.evidence_version_id=e.version_id)
      OR (e.kind='assessment' AND EXISTS (
        SELECT 1 FROM assessments a JOIN assessments newer ON newer.attempt_id=a.attempt_id
        WHERE a.id=e.source_id AND (newer.created_at,newer.id)>(a.created_at,a.id)
      ))
      OR (e.kind='attempt' AND EXISTS (
        SELECT 1 FROM assessments a WHERE a.attempt_id=e.source_id
        AND NOT EXISTS (SELECT 1 FROM summary_evidence ref WHERE ref.summary_id=e.summary_id AND ref.kind='assessment' AND ref.source_id=a.id)
      ))
    )
  )`;

export async function memoryGeneration(
  db: Pool | PoolClient,
  studentId: string,
) {
  const {
    rows: [row],
  } = await db.query<{ generation: number }>(
    "SELECT generation FROM personal_memory_settings WHERE student_id=$1 AND enabled",
    [studentId],
  );
  return row?.generation;
}

export async function enqueueMemorySummaryRefresh(
  tx: PoolClient,
  studentId: string,
  taskId: string | null,
  assessmentId: string,
) {
  if (!taskId) return;
  const {
    rows: [settings],
  } = await tx.query<{ generation: number }>(
    `SELECT p.generation FROM personal_memory_settings p
     JOIN learning_tasks t ON t.student_id=p.student_id
     WHERE t.id=$1 AND t.student_id=$2 AND t.status='completed' AND t.deleted_at IS NULL AND p.enabled`,
    [taskId, studentId],
  );
  if (!settings) return;
  await enqueueJob(tx, {
    kind: "learning.summary",
    dedupeKey: `summary:memory-assessment:${assessmentId}`,
    payload: { taskId, memoryGeneration: settings.generation, factsOnly: true },
  });
}

export async function enqueuePersonalMemory(
  tx: PoolClient,
  studentId: string,
  taskId: string,
  summaryId: string,
  generation: number,
) {
  if ((await memoryGeneration(tx, studentId)) !== generation) return;
  await enqueueJob(tx, {
    kind: PERSONAL_MEMORY_JOB,
    dedupeKey: `${PERSONAL_MEMORY_JOB}:${summaryId}`,
    payload: { studentId, taskId, summaryId, generation },
  });
}

export async function recordMistakeMemory(
  tx: PoolClient,
  studentId: string,
  mistakeId: string,
  label: string,
) {
  const enabled = (await memoryGeneration(tx, studentId)) !== undefined;
  if (!enabled) return;
  const skill = label.replace(/\s+/g, " ").trim().slice(0, 48) || "错题巩固";
  await tx.query(
    `INSERT INTO personal_memories(student_id,memory_key,kind,content,mistake_id)
     VALUES($1,'mistake:' || $2::uuid::text,'observation',
       jsonb_build_object('skill',$3::text,'correct',0,'incorrect',1),$2)
     ON CONFLICT(student_id,memory_key) DO UPDATE
       SET content=EXCLUDED.content, mistake_id=EXCLUDED.mistake_id, updated_at=now()
     WHERE NOT personal_memories.removed`,
    [studentId, mistakeId, skill],
  );
}

function profileFrom(items: MemoryRow[]) {
  const explicitPreference = items.find(
    (item) => item.memoryKey === "preference",
  );
  const preference =
    explicitPreference ?? items.find((item) => item.kind === "preference");
  const goal = items.find((item) => item.kind === "goal");
  if (!preference && !goal) return null;
  return memoryProfileInput.parse({
    preference: preference?.content.value ?? null,
    goal: goal?.content.value ?? "",
  });
}

export class PersonalMemoryService {
  constructor(readonly db: Database) {}

  private async isOwner(scope: StudentScope) {
    const result = await this.db.pool.query(
      "SELECT 1 FROM student_access WHERE student_id=$1 AND user_id=$2 AND permission='owner'",
      [scope.studentId, scope.actor.userId],
    );
    return !!result.rowCount;
  }

  async requireOwner(scope: StudentScope) {
    if (!(await this.isOwner(scope)))
      throw new AppError("FORBIDDEN", 403, "需要学生本人操作");
  }

  private async rows(
    studentId: string,
    enabledOnly = false,
  ): Promise<MemoryRow[]> {
    const result = await this.db.pool.query<MemoryRow>(
      `SELECT m.id,m.memory_key AS "memoryKey",m.kind,m.content,m.task_id AS "taskId",m.updated_at AS "updatedAt"
       FROM personal_memories m JOIN personal_memory_settings p USING(student_id)
       WHERE m.student_id=$1 AND NOT m.removed AND (NOT $2 OR p.enabled)
         ${validEvidence}
       ORDER BY (m.summary_id IS NULL AND m.source_version_id IS NULL) DESC,m.updated_at DESC,m.id LIMIT 50`,
      [studentId, enabledOnly],
    );
    return result.rows;
  }

  async read(scope: StudentScope): Promise<PersonalMemory> {
    await this.requireOwner(scope);
    const enabled =
      (await memoryGeneration(this.db.pool, scope.studentId)) !== undefined;
    const items = await this.rows(scope.studentId);
    return {
      enabled,
      profile: enabled ? profileFrom(items) : null,
      items: items.map(({ memoryKey: _, ...item }) => ({
        ...item,
        updatedAt: item.updatedAt.toISOString(),
      })),
    };
  }

  async context(scope: StudentScope) {
    if (!(await this.isOwner(scope))) return undefined;
    const items = await this.rows(scope.studentId, true);
    const profile = profileFrom(items);
    const observed = new Map<string, { correct: number; incorrect: number }>();
    for (const { kind, content } of items) {
      if (kind !== "observation" || !content.skill) continue;
      const totals = observed.get(content.skill) ?? {
        correct: 0,
        incorrect: 0,
      };
      totals.correct += content.correct ?? 0;
      totals.incorrect += content.incorrect ?? 0;
      observed.set(content.skill, totals);
    }
    const scenes = [...observed]
      .slice(0, 3)
      .map(([skill, totals]) => ({ skill: skill.slice(0, 24), ...totals }));
    return profile || scenes.length ? { profile, scenes } : undefined;
  }

  async setEnabled(scope: StudentScope, enabled: boolean) {
    await this.requireOwner(scope);
    await this.db.pool.query(
      `INSERT INTO personal_memory_settings(student_id,enabled) VALUES($1,$2)
       ON CONFLICT(student_id) DO UPDATE SET enabled=EXCLUDED.enabled,generation=personal_memory_settings.generation+1
       WHERE personal_memory_settings.enabled IS DISTINCT FROM EXCLUDED.enabled`,
      [scope.studentId, enabled],
    );
    return this.read(scope);
  }

  async saveProfile(scope: StudentScope, input: unknown) {
    await this.requireOwner(scope);
    const profile = memoryProfileInput.parse(input);
    await inTransaction(this.db, async (tx) => {
      const {
        rows: [settings],
      } = await tx.query(
        "SELECT enabled FROM personal_memory_settings WHERE student_id=$1 FOR UPDATE",
        [scope.studentId],
      );
      if (!settings?.enabled)
        throw new AppError("CONFLICT", 409, "请先开启个人记忆");
      for (const key of ["preference", "goal"] as const) {
        const value = profile[key];
        await tx.query(
          `INSERT INTO personal_memories(student_id,memory_key,kind,content,removed)
           VALUES($1,$2,$2,jsonb_build_object('value',$3::text),$3::text IS NULL OR $3::text='')
           ON CONFLICT(student_id,memory_key) DO UPDATE
             SET content=EXCLUDED.content,removed=EXCLUDED.removed,updated_at=now()`,
          [scope.studentId, key, value],
        );
      }
    });
    return this.read(scope);
  }

  async remove(scope: StudentScope, id?: string) {
    await this.requireOwner(scope);
    await inTransaction(this.db, async (tx) => {
      await tx.query(
        "UPDATE personal_memory_settings SET generation=generation+1 WHERE student_id=$1",
        [scope.studentId],
      );
      if (!id) {
        await tx.query("DELETE FROM personal_memories WHERE student_id=$1", [
          scope.studentId,
        ]);
        return;
      }
      const result = await tx.query(
        "UPDATE personal_memories SET removed=true,content='{}' WHERE student_id=$1 AND id=$2 AND NOT removed",
        [scope.studentId, id],
      );
      if (!result.rowCount) throw new AppError("NOT_FOUND", 404, "记忆不存在");
    });
    return this.read(scope);
  }
}

const memoryJob = z.object({
  studentId: z.uuid(),
  taskId: z.uuid(),
  summaryId: z.uuid(),
  generation: z.number().int(),
});
const preferencePatterns = [
  /(?:我喜欢|我更喜欢|我希望|请)分步(?:讲解|讲)/,
  /(?:我喜欢|我更喜欢|我希望|请)先提问[，、 ]*(?:再提示|再给提示)/,
  /(?:我喜欢|我更喜欢|我希望|请)多举例(?:子)?/,
];

export function personalMemoryHandler(db: Database): JobHandler {
  return async (job) => {
    const input = memoryJob.parse(job.payload);
    await inTransaction(db, async (tx) => {
      const { studentId, taskId, summaryId, generation } = input;
      const settings = await tx.query(
        "SELECT 1 FROM personal_memory_settings WHERE student_id=$1 AND enabled AND generation=$2 FOR UPDATE",
        [studentId, generation],
      );
      if (!settings.rowCount) return;
      const summary = await tx.query(
        `SELECT 1 FROM learning_summaries s JOIN learning_tasks t ON t.id=s.task_id
         WHERE s.id=$1 AND s.student_id=$2 AND s.task_id=$3 AND t.status='completed' AND t.deleted_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM learning_summaries newer WHERE newer.task_id=s.task_id AND newer.version_no>s.version_no)`,
        [summaryId, studentId, taskId],
      );
      if (!summary.rowCount) return;
      await tx.query(
        `INSERT INTO personal_memories(student_id,memory_key,kind,content,summary_id,task_id)
         SELECT $1,'observation:' || $3::uuid::text || ':' || coalesce(sk.id::text,'task'),
           'observation',jsonb_build_object('skill',coalesce(sk.name,'本次练习'),
             'correct',count(*) FILTER(WHERE a.correctness='correct'),
             'incorrect',count(*) FILTER(WHERE a.correctness='incorrect')),$2,$3
         FROM summary_evidence e JOIN assessments a ON a.id=e.source_id AND e.kind='assessment'
         JOIN attempts p ON p.id=a.attempt_id AND p.student_id=$1
         LEFT JOIN question_bank_entries b ON b.question_version_id=p.question_version_id
         LEFT JOIN question_skill_links l ON l.entry_id=b.id AND l.is_primary
         LEFT JOIN skills sk ON sk.id=l.skill_id
         WHERE e.summary_id=$2 AND a.verification='verified' AND a.correctness IN ('correct','incorrect')
         GROUP BY sk.id,sk.name
         ON CONFLICT(student_id,memory_key) DO UPDATE SET
           content=EXCLUDED.content,summary_id=EXCLUDED.summary_id,updated_at=now()
         WHERE NOT personal_memories.removed AND personal_memories.summary_id IS DISTINCT FROM EXCLUDED.summary_id`,
        [studentId, summaryId, taskId],
      );
      const messages = await tx.query<{ id: string; content: string }>(
        `SELECT v.id,v.content FROM message_versions v
         JOIN messages m ON m.id=v.message_id AND m.current_version=v.version_no AND m.role='user'
         JOIN conversations c ON c.id=m.conversation_id
         WHERE c.task_id=$1 AND c.student_id=$2 AND length(v.content)<=300
         ORDER BY v.created_at DESC LIMIT 20`,
        [taskId, studentId],
      );
      for (const row of messages.rows) {
        const preference =
          memoryPreferences[
            preferencePatterns.findIndex((pattern) => pattern.test(row.content))
          ];
        if (!preference) continue;
        await tx.query(
          `INSERT INTO personal_memories(student_id,memory_key,kind,content,task_id,source_version_id)
           VALUES($1,'preference:' || $2::uuid::text,'preference',jsonb_build_object('value',$4::text),$3,$2)
           ON CONFLICT(student_id,memory_key) DO NOTHING`,
          [studentId, row.id, taskId, preference],
        );
        break;
      }
    });
    return { ok: true };
  };
}
