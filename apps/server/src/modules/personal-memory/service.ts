import type { Pool, PoolClient } from "pg";
import { z } from "zod";
import type { ModelGateway } from "../../agent/provider.js";
import { enqueueJob } from "../../jobs/queue.js";
import type { JobHandler } from "../../jobs/runner.js";
import { AppError } from "../../../../../packages/contracts/src/api.js";
import type { StudentScope } from "../../../../../packages/contracts/src/domain.js";
import {
  memoryExtractionSchema,
  memoryPreferences,
  memoryProfileInput,
  type MemoryExtraction,
  type MemoryItem,
  type PersonalMemory,
} from "../../../../../packages/contracts/src/personal-memory.js";
import {
  inTransaction,
  type Database,
} from "../../../../../packages/db/src/client.js";

export const PERSONAL_MEMORY_JOB = "learning.personal-memory";

const MAX_PITFALLS = 10;
const MAX_STRENGTHS = 6;
const MAX_EXTRACTED_PREFERENCES = 5;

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

async function ensureMemorySettings(
  db: Pool | PoolClient,
  studentId: string,
): Promise<{ enabled: boolean; generation: number } | undefined> {
  await db.query(
    `INSERT INTO personal_memory_settings(student_id, enabled, generation)
     VALUES($1, true, 1)
     ON CONFLICT (student_id) DO NOTHING`,
    [studentId],
  );
  const {
    rows: [row],
  } = await db.query<{ enabled: boolean; generation: number }>(
    "SELECT enabled, generation FROM personal_memory_settings WHERE student_id=$1",
    [studentId],
  );
  return row;
}

export async function memoryGeneration(
  db: Pool | PoolClient,
  studentId: string,
) {
  const row = await ensureMemorySettings(db, studentId);
  return row?.enabled ? row.generation : undefined;
}

export async function enqueueMemorySummaryRefresh(
  tx: PoolClient,
  studentId: string,
  taskId: string | null,
  assessmentId: string,
) {
  if (!taskId) return;
  await ensureMemorySettings(tx, studentId);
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

const allowedPreferenceSet = new Set<string>(memoryPreferences);

function profileFrom(items: MemoryRow[]) {
  const explicitPreference = items.find(
    (item) => item.memoryKey === "preference",
  );
  const preference =
    explicitPreference ??
    items.find(
      (item) =>
        item.kind === "preference" &&
        typeof item.content.value === "string" &&
        allowedPreferenceSet.has(item.content.value),
    );
  const goal = items.find((item) => item.kind === "goal");
  if (!preference && !goal) return null;
  const prefValue =
    typeof preference?.content.value === "string" &&
    allowedPreferenceSet.has(preference.content.value)
      ? (preference.content.value as (typeof memoryPreferences)[number])
      : null;
  return memoryProfileInput.parse({
    preference: prefValue,
    goal: goal?.content.value ?? "",
  });
}

export function normalizeMemorySlug(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return cleaned || "note";
}

export function parseMemoryExtraction(raw: string): MemoryExtraction {
  const stripped = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "");
  const start = stripped.indexOf("{");
  const end = stripped.lastIndexOf("}");
  const slice = start >= 0 && end > start ? stripped.slice(start, end + 1) : stripped;
  return memoryExtractionSchema.parse(JSON.parse(slice));
}

export function buildMemoryContextPayload(
  items: MemoryRow[],
  recentErrorCauses: string[] = [],
) {
  const profile = profileFrom(items);
  const observed = new Map<string, { correct: number; incorrect: number }>();
  const pitfalls: {
    label: string;
    detail?: string;
    topic?: string;
    hitCount: number;
    updatedAt: number;
  }[] = [];
  const strengths: string[] = [];
  const preferenceNotes: string[] = [];

  for (const item of items) {
    const { kind, content } = item;
    if (kind === "observation" && content.skill) {
      const totals = observed.get(content.skill) ?? {
        correct: 0,
        incorrect: 0,
      };
      totals.correct += content.correct ?? 0;
      totals.incorrect += content.incorrect ?? 0;
      observed.set(content.skill, totals);
    } else if (kind === "pitfall" && content.label) {
      if (content.status === "improved") {
        if (strengths.length < 3) {
          strengths.push(`已改善：${content.label.slice(0, 32)}`);
        }
      } else {
        pitfalls.push({
          label: content.label.slice(0, 40),
          detail: content.detail?.slice(0, 60),
          topic: content.topic?.slice(0, 24),
          hitCount: Math.max(1, content.hitCount ?? 1),
          updatedAt: item.updatedAt.getTime(),
        });
      }
    } else if (kind === "strength" && content.label) {
      if (strengths.length < 3) {
        strengths.push(content.label.slice(0, 36));
      }
    } else if (kind === "preference" && content.label) {
      if (preferenceNotes.length < 3) {
        preferenceNotes.push(content.label.slice(0, 36));
      }
    }
  }

  pitfalls.sort(
    (a, b) => b.hitCount - a.hitCount || b.updatedAt - a.updatedAt,
  );
  const topPitfalls = pitfalls.slice(0, 5).map(({ updatedAt: _, ...rest }) => rest);
  const scenes = [...observed]
    .slice(0, 3)
    .map(([skill, totals]) => ({ skill: skill.slice(0, 24), ...totals }));
  const causes = [...new Set(recentErrorCauses.map((c) => c.trim()).filter(Boolean))]
    .slice(0, 3)
    .map((c) => c.slice(0, 48));

  if (
    !profile &&
    !scenes.length &&
    !topPitfalls.length &&
    !strengths.length &&
    !preferenceNotes.length &&
    !causes.length
  ) {
    return undefined;
  }

  return {
    ...(profile ? { profile } : {}),
    ...(preferenceNotes.length ? { preferenceNotes } : {}),
    ...(topPitfalls.length ? { pitfalls: topPitfalls } : {}),
    ...(strengths.length ? { strengths } : {}),
    ...(scenes.length ? { scenes } : {}),
    ...(causes.length ? { recentErrorCauses: causes } : {}),
  };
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
    const enabled =
      (await memoryGeneration(this.db.pool, scope.studentId)) !== undefined;
    if (!enabled) return undefined;
    const [items, causeRows] = await Promise.all([
      this.rows(scope.studentId, true),
      this.db.pool
        .query<{ summary: string }>(
          `SELECT d.summary
             FROM error_diagnoses d
             JOIN attempts a ON a.id = d.attempt_id
            WHERE a.student_id = $1
              AND d.status = 'confirmed'
              AND d.invalidated_at IS NULL
              AND d.created_at >= now() - interval '30 days'
            ORDER BY d.created_at DESC
            LIMIT 6`,
          [scope.studentId],
        )
        .then((r) => r.rows.map((row) => row.summary))
        .catch(() => [] as string[]),
    ]);
    return buildMemoryContextPayload(items, causeRows);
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
      await ensureMemorySettings(tx, scope.studentId);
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

async function extractMemoriesWithLlm(
  gateway: ModelGateway,
  input: {
    messages: { role: string; content: string }[];
    diagnoses: string[];
    existing: { kind: string; memoryKey: string; label: string; status?: string }[];
  },
  signal: AbortSignal,
): Promise<MemoryExtraction | null> {
  if (!input.messages.length && !input.diagnoses.length) return null;
  try {
    const response = await gateway.complete(
      {
        priority: "background",
        context: {
          systemPrompt: [
            "你是中小学私教记忆提炼助手。请根据本轮学习对话与错因诊断，提炼真正能帮助老师「越来越懂这个学生」的长期学习记忆。",
            "只输出严格 JSON：{\"upsert\":[{\"kind\":\"pitfall\"|\"strength\"|\"preference\",\"slug\":\"简短唯一标识\",\"label\":\"简短中文结论(<=30字)\",\"detail\":\"可选补充(<=60字)\",\"topic\":\"可选知识点\"}],\"improve\":[\"已改善的旧pitfall的slug或label\"]}",
            "规则：",
            "1. pitfall：记录具体可复用的高频易错习惯或思维卡点（如「去括号遇负号易漏变号」「因式分解常忘先提公因式」），没有明显证据不要硬凑。",
            "2. strength：记录学生本轮展现出的扎实能力或明显进步（如「平方差公式识别很快」「会主动代入验算」）。",
            "3. preference：记录学生在聊天中流露的沟通/节奏偏好（如「喜欢短句提示，不爱看长推导」）。",
            "4. 若与已有记忆同类，必须复用已有记忆的 slug 以便合并计数，绝不重复造新条。",
            "5. 若学生在某个已有 pitfall 上本轮独立做对，将其 slug 放入 improve。",
            "6. 严禁记录姓名、学校、手机号等个人隐私；每轮 upsert 最多 2 条，没新发现输出 {\"upsert\":[],\"improve\":[]}。",
          ].join("\n"),
          messages: [
            {
              role: "user",
              timestamp: Date.now(),
              content: JSON.stringify(input),
            },
          ],
        },
      },
      signal,
    );
    return parseMemoryExtraction(response.text);
  } catch {
    return null;
  }
}

async function pruneMemoryKind(
  tx: PoolClient,
  studentId: string,
  kind: "pitfall" | "strength" | "preference",
  limit: number,
) {
  await tx.query(
    `UPDATE personal_memories
        SET removed = true, content = '{}'
      WHERE id IN (
        SELECT id FROM personal_memories
         WHERE student_id = $1
           AND kind = $2
           AND NOT removed
           AND memory_key <> 'preference'
         ORDER BY updated_at DESC, id DESC
        OFFSET $3
      )`,
    [studentId, kind, limit],
  );
}

export function personalMemoryHandler(
  db: Database,
  gateway?: ModelGateway,
): JobHandler {
  return async (job, signal) => {
    const input = memoryJob.parse(job.payload);
    let llmInput:
      | {
          messages: { role: string; content: string }[];
          diagnoses: string[];
          existing: {
            kind: string;
            memoryKey: string;
            label: string;
            status?: string;
          }[];
        }
      | undefined;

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
      const messages = await tx.query<{
        id: string;
        role: string;
        content: string;
      }>(
        `SELECT v.id, m.role, v.content FROM message_versions v
         JOIN messages m ON m.id=v.message_id AND m.current_version=v.version_no
         JOIN conversations c ON c.id=m.conversation_id
         WHERE c.task_id=$1 AND c.student_id=$2 AND m.role IN ('user','assistant')
         ORDER BY v.created_at DESC LIMIT 16`,
        [taskId, studentId],
      );
      for (const row of messages.rows) {
        if (row.role !== "user" || row.content.length > 300) continue;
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

      if (gateway) {
        const [diagRows, existingRows] = await Promise.all([
          tx.query<{ summary: string }>(
            `SELECT d.summary
               FROM error_diagnoses d
               JOIN attempts a ON a.id = d.attempt_id
              WHERE a.task_id = $1 AND a.student_id = $2
                AND d.status = 'confirmed' AND d.invalidated_at IS NULL
              ORDER BY d.created_at DESC LIMIT 6`,
            [taskId, studentId],
          ),
          tx.query<{
            kind: string;
            memory_key: string;
            content: MemoryItem["content"];
          }>(
            `SELECT kind, memory_key, content
               FROM personal_memories
              WHERE student_id = $1 AND NOT removed
                AND kind IN ('pitfall','strength','preference')
              ORDER BY updated_at DESC LIMIT 20`,
            [studentId],
          ),
        ]);
        llmInput = {
          messages: messages.rows
            .slice()
            .reverse()
            .map((m) => ({
              role: m.role,
              content: m.content.slice(0, 240),
            })),
          diagnoses: diagRows.rows.map((d) => d.summary.slice(0, 120)),
          existing: existingRows.rows
            .map((e) => ({
              kind: e.kind,
              memoryKey: e.memory_key.replace(/^(?:pitfall|strength|preference):/, ""),
              label: e.content.label ?? e.content.value ?? "",
              status: e.content.status,
            }))
            .filter((e) => e.label),
        };
      }
    });

    if (gateway && llmInput) {
      const extracted = await extractMemoriesWithLlm(gateway, llmInput, signal);
      if (extracted && (extracted.upsert.length || extracted.improve.length)) {
        await inTransaction(db, async (tx) => {
          const { studentId, taskId, summaryId, generation } = input;
          const settings = await tx.query(
            "SELECT 1 FROM personal_memory_settings WHERE student_id=$1 AND enabled AND generation=$2 FOR UPDATE",
            [studentId, generation],
          );
          if (!settings.rowCount) return;

          for (const item of extracted.upsert) {
            const slug = normalizeMemorySlug(item.slug || item.label);
            const memoryKey = `${item.kind}:${slug}`;
            const contentPayload: MemoryItem["content"] = {
              label: item.label,
              ...(item.detail ? { detail: item.detail } : {}),
              ...(item.topic ? { topic: item.topic } : {}),
              hitCount: 1,
              status: "active",
            };
            await tx.query(
              `INSERT INTO personal_memories(student_id,memory_key,kind,content,summary_id,task_id)
               VALUES($1,$2,$3,$4::jsonb,$5,$6)
               ON CONFLICT(student_id,memory_key) DO UPDATE SET
                 content = jsonb_build_object(
                   'label', EXCLUDED.content->>'label',
                   'detail', COALESCE(EXCLUDED.content->>'detail', personal_memories.content->>'detail'),
                   'topic', COALESCE(EXCLUDED.content->>'topic', personal_memories.content->>'topic'),
                   'hitCount', COALESCE((personal_memories.content->>'hitCount')::int, 1) + 1,
                   'status', 'active'
                 ),
                 summary_id = EXCLUDED.summary_id,
                 task_id = EXCLUDED.task_id,
                 updated_at = now()
               WHERE NOT personal_memories.removed`,
              [
                studentId,
                memoryKey,
                item.kind,
                JSON.stringify(contentPayload),
                summaryId,
                taskId,
              ],
            );
          }

          for (const target of extracted.improve) {
            const slug = normalizeMemorySlug(target);
            await tx.query(
              `UPDATE personal_memories
                  SET content = jsonb_set(content, '{status}', '"improved"'::jsonb, true),
                      updated_at = now()
                WHERE student_id = $1
                  AND kind = 'pitfall'
                  AND NOT removed
                  AND (memory_key = $2 OR content->>'label' = $3)`,
              [studentId, `pitfall:${slug}`, target],
            );
          }

          await pruneMemoryKind(tx, studentId, "pitfall", MAX_PITFALLS);
          await pruneMemoryKind(tx, studentId, "strength", MAX_STRENGTHS);
          await pruneMemoryKind(
            tx,
            studentId,
            "preference",
            MAX_EXTRACTED_PREFERENCES,
          );
        });
      }
    }

    return { ok: true };
  };
}
