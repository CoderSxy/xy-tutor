import { createHash } from "node:crypto";
import { z } from "zod";
import { AppError } from "../../../../../packages/contracts/src/api.js";
import type { Actor } from "../../../../../packages/contracts/src/domain.js";
import { DOCX_MIME } from "../../../../../packages/contracts/src/file-limits.js";
import {
  aiReviewIssueSchema,
  difficultyBandSchema,
  questionBankImportCreateSchema,
  questionBankImportItemUpdateSchema,
  questionBankImportPublishSchema,
  type AiReviewBatchStatus,
  type AiReviewItemStatus,
  type DifficultyBand,
  type QuestionBankImportDTO,
  type QuestionBankImportItemDTO,
} from "../../../../../packages/contracts/src/question-bank.js";
import {
  inTransaction,
  type Database,
} from "../../../../../packages/db/src/client.js";
import type { JobHandler } from "../../jobs/runner.js";
import { enqueueJob, type JobQueue } from "../../jobs/queue.js";
import { PermanentJobError } from "../../jobs/errors.js";
import { parseDocument } from "../../jobs/parsers/pdf-process.js";
import type { OcrProvider } from "../../jobs/parsers/ocr.js";
import type { ModelGateway } from "../../agent/provider.js";
import type { UploadService } from "../uploads/service.js";
import { requireAdmin } from "../auth/policy.js";
import type { QuestionEmbeddingService } from "./embedding.js";
import {
  extractDocxChunks,
  fallbackSplitQuestions,
  isExamHeaderOnly,
} from "./docx-parser.js";

export const QUESTION_BANK_IMPORT_JOB = "question_bank.import";

function fingerprint(stem: string, referenceAnswer: string | null): string {
  return createHash("sha256")
    .update(`${stem}\u0000${referenceAnswer ?? ""}`)
    .digest("hex");
}

const llmSplitSchema = z.object({
  questions: z
    .array(
      z.object({
        continuesPrevious: z.boolean().optional(),
        stem: z.string().trim().min(1).max(4000),
        referenceAnswer: z.string().trim().max(4000).optional(),
        difficultyBand: difficultyBandSchema.optional(),
        complexityBand: z.number().int().min(1).max(3).optional(),
        suggestedSkillCode: z.string().trim().max(64).optional(),
      }),
    )
    .max(100)
    .default([]),
  answerKey: z
    .array(
      z.object({
        number: z.number().int().positive(),
        answer: z.string().trim().min(1).max(2000),
      }),
    )
    .max(200)
    .optional(),
});

type ImportRow = {
  id: string;
  file_id: string;
  file_name: string;
  content_type: string;
  default_skill_id: string | null;
  default_knowledge_item_id: string | null;
  source_ref: string | null;
  status: QuestionBankImportDTO["status"];
  ai_review_status: AiReviewBatchStatus;
  ai_reviewed_count: number;
  total_pages: number;
  processed_pages: number;
  candidate_count: number;
  published_count: number;
  error_code: string | null;
  created_at: Date;
  updated_at: Date;
};

type ImportItemRow = {
  id: string;
  import_id: string;
  ordinal: number;
  page_range: string | null;
  stem: string;
  reference_answer: string;
  skill_id: string | null;
  knowledge_item_id: string | null;
  difficulty_band: DifficultyBand;
  complexity_band: number;
  duplicate_of_entry_id: string | null;
  duplicate_similarity: number | null;
  status: QuestionBankImportItemDTO["status"];
  published_entry_id: string | null;
  ai_review_status: AiReviewItemStatus;
  ai_review_summary: string | null;
  ai_review_issues: unknown;
  ai_reviewed_at: Date | null;
};

function toImportDTO(row: ImportRow): QuestionBankImportDTO {
  return {
    id: row.id,
    fileId: row.file_id,
    fileName: row.file_name,
    contentType: row.content_type,
    defaultSkillId: row.default_skill_id,
    defaultKnowledgeItemId: row.default_knowledge_item_id,
    sourceRef: row.source_ref,
    status: row.status,
    aiReviewStatus: row.ai_review_status ?? "none",
    aiReviewedCount: Number(row.ai_reviewed_count ?? 0),
    totalPages: Number(row.total_pages),
    processedPages: Number(row.processed_pages),
    candidateCount: Number(row.candidate_count),
    publishedCount: Number(row.published_count),
    errorCode: row.error_code,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

function toItemDTO(row: ImportItemRow): QuestionBankImportItemDTO {
  const parsedIssues = z
    .array(aiReviewIssueSchema)
    .safeParse(Array.isArray(row.ai_review_issues) ? row.ai_review_issues : []);
  return {
    id: row.id,
    importId: row.import_id,
    ordinal: Number(row.ordinal),
    pageRange: row.page_range,
    stem: row.stem,
    referenceAnswer: row.reference_answer,
    skillId: row.skill_id,
    knowledgeItemId: row.knowledge_item_id,
    difficultyBand: row.difficulty_band,
    complexityBand: Number(row.complexity_band),
    duplicateOfEntryId: row.duplicate_of_entry_id,
    duplicateSimilarity:
      row.duplicate_similarity !== null
        ? Number(row.duplicate_similarity)
        : null,
    status: row.status,
    publishedEntryId: row.published_entry_id,
    aiReviewStatus: row.ai_review_status ?? "none",
    aiReviewSummary: row.ai_review_summary ?? null,
    aiReviewIssues: parsedIssues.success ? parsedIssues.data : [],
    aiReviewedAt: row.ai_reviewed_at ? row.ai_reviewed_at.toISOString() : null,
  };
}

export class QuestionBankImportService {
  constructor(
    readonly db: Database,
    readonly jobs: JobQueue,
    readonly embedding?: QuestionEmbeddingService,
  ) {}

  async create(actor: Actor, input: unknown): Promise<QuestionBankImportDTO> {
    requireAdmin(actor);
    const data = questionBankImportCreateSchema.parse(input);
    const importId = await inTransaction(this.db, async (tx) => {
      const file = (
        await tx.query<{ id: string; purpose: string; status: string }>(
          "SELECT id,purpose,status FROM files WHERE id=$1",
          [data.fileId],
        )
      ).rows[0];
      if (!file || file.purpose !== "question_bank_import")
        throw new AppError("NOT_FOUND", 404, "导入文件不存在");
      if (file.status !== "ready")
        throw new AppError("CONFLICT", 409, "文件尚未上传完成");

      if (data.defaultSkillId) {
        const skill = await tx.query(
          "SELECT 1 FROM skills WHERE id=$1 AND status='active'",
          [data.defaultSkillId],
        );
        if (!skill.rowCount) throw new AppError("NOT_FOUND", 404, "技能不存在");
      }
      if (data.defaultKnowledgeItemId) {
        const item = await tx.query(
          "SELECT 1 FROM knowledge_items WHERE id=$1 AND status='published'",
          [data.defaultKnowledgeItemId],
        );
        if (!item.rowCount)
          throw new AppError("CONFLICT", 409, "仅支持关联已发布的知识点");
      }

      const row = (
        await tx.query<{ id: string }>(
          `INSERT INTO question_bank_imports(
             file_id,created_by,default_skill_id,default_knowledge_item_id,source_ref,status)
           VALUES($1,$2,$3,$4,$5,'queued') RETURNING id`,
          [
            data.fileId,
            actor.userId,
            data.defaultSkillId ?? null,
            data.defaultKnowledgeItemId ?? null,
            data.sourceRef ?? null,
          ],
        )
      ).rows[0]!;

      await enqueueJob(tx, {
        kind: QUESTION_BANK_IMPORT_JOB,
        dedupeKey: `${QUESTION_BANK_IMPORT_JOB}:${row.id}`,
        payload: { importId: row.id },
      });
      await tx.query(
        "INSERT INTO audit_events(actor_id,action,details) VALUES($1,'question_bank.import.create',$2)",
        [actor.userId, JSON.stringify({ importId: row.id, fileId: data.fileId })],
      );
      return row.id;
    });
    const detail = await this.get(actor, importId);
    return detail.import;
  }

  async list(
    actor: Actor,
    limit = 20,
  ): Promise<{ items: QuestionBankImportDTO[] }> {
    requireAdmin(actor);
    const { rows } = await this.db.pool.query<ImportRow>(
      `SELECT i.*, f.name AS file_name, f.content_type
         FROM question_bank_imports i
         JOIN files f ON f.id = i.file_id
        ORDER BY i.created_at DESC, i.id DESC
        LIMIT $1`,
      [limit],
    );
    return { items: rows.map(toImportDTO) };
  }

  async get(
    actor: Actor,
    importId: string,
  ): Promise<{
    import: QuestionBankImportDTO;
    items: QuestionBankImportItemDTO[];
  }> {
    requireAdmin(actor);
    z.uuid().parse(importId);
    const batch = (
      await this.db.pool.query<ImportRow>(
        `SELECT i.*, f.name AS file_name, f.content_type
           FROM question_bank_imports i
           JOIN files f ON f.id = i.file_id
          WHERE i.id = $1`,
        [importId],
      )
    ).rows[0];
    if (!batch) throw new AppError("NOT_FOUND", 404, "导入批次不存在");
    const items = (
      await this.db.pool.query<ImportItemRow>(
        `SELECT * FROM question_bank_import_items
          WHERE import_id = $1
          ORDER BY ordinal ASC, id ASC`,
        [importId],
      )
    ).rows;
    return {
      import: toImportDTO(batch),
      items: items.map(toItemDTO),
    };
  }

  async updateItem(
    actor: Actor,
    importId: string,
    itemId: string,
    input: unknown,
  ): Promise<QuestionBankImportItemDTO> {
    requireAdmin(actor);
    z.uuid().parse(importId);
    z.uuid().parse(itemId);
    const data = questionBankImportItemUpdateSchema.parse(input);
    if (data.skillId) {
      const skill = await this.db.pool.query(
        "SELECT 1 FROM skills WHERE id=$1 AND status='active'",
        [data.skillId],
      );
      if (!skill.rowCount) throw new AppError("NOT_FOUND", 404, "技能不存在");
    }
    if (data.knowledgeItemId) {
      const item = await this.db.pool.query(
        "SELECT 1 FROM knowledge_items WHERE id=$1 AND status='published'",
        [data.knowledgeItemId],
      );
      if (!item.rowCount)
        throw new AppError("CONFLICT", 409, "仅支持关联已发布的知识点");
    }
    const row = (
      await this.db.pool.query<ImportItemRow>(
        `UPDATE question_bank_import_items
            SET stem = COALESCE($3, stem),
                reference_answer = COALESCE($4, reference_answer),
                skill_id = CASE WHEN $5::boolean THEN $6::uuid ELSE skill_id END,
                knowledge_item_id = CASE WHEN $7::boolean THEN $8::uuid ELSE knowledge_item_id END,
                difficulty_band = COALESCE($9, difficulty_band),
                complexity_band = COALESCE($10, complexity_band),
                status = COALESCE($11, status),
                updated_at = now()
          WHERE id = $1 AND import_id = $2 AND status <> 'published'
          RETURNING *`,
        [
          itemId,
          importId,
          data.stem ?? null,
          data.referenceAnswer ?? null,
          "skillId" in data,
          data.skillId ?? null,
          "knowledgeItemId" in data,
          data.knowledgeItemId ?? null,
          data.difficultyBand ?? null,
          data.complexityBand ?? null,
          data.status ?? null,
        ],
      )
    ).rows[0];
    if (!row)
      throw new AppError("NOT_FOUND", 404, "候选题不存在或已发布不可修改");
    return toItemDTO(row);
  }

  async mergeWithPrevious(
    actor: Actor,
    importId: string,
    itemId: string,
  ): Promise<{ items: QuestionBankImportItemDTO[] }> {
    requireAdmin(actor);
    z.uuid().parse(importId);
    z.uuid().parse(itemId);
    await inTransaction(this.db, async (tx) => {
      const current = (
        await tx.query<ImportItemRow>(
          "SELECT * FROM question_bank_import_items WHERE id=$1 AND import_id=$2 FOR UPDATE",
          [itemId, importId],
        )
      ).rows[0];
      if (!current || current.status === "published")
        throw new AppError("CONFLICT", 409, "当前候选题无法合并");
      const prev = (
        await tx.query<ImportItemRow>(
          `SELECT * FROM question_bank_import_items
            WHERE import_id=$1 AND ordinal < $2 AND status='pending'
            ORDER BY ordinal DESC LIMIT 1 FOR UPDATE`,
          [importId, current.ordinal],
        )
      ).rows[0];
      if (!prev) throw new AppError("CONFLICT", 409, "没有可合并的上一题");
      const mergedStem = `${prev.stem}\n${current.stem}`.slice(0, 4000);
      const mergedAnswer =
        prev.reference_answer || current.reference_answer
          ? [prev.reference_answer, current.reference_answer]
              .filter(Boolean)
              .join("\n")
              .slice(0, 4000)
          : "";
      const mergedRange =
        prev.page_range && current.page_range && prev.page_range !== current.page_range
          ? `${prev.page_range.split("-")[0]}-${current.page_range.split("-").at(-1)}`
          : prev.page_range ?? current.page_range;
      await tx.query(
        `UPDATE question_bank_import_items
            SET stem=$2, reference_answer=$3, page_range=$4, updated_at=now()
          WHERE id=$1`,
        [prev.id, mergedStem, mergedAnswer, mergedRange],
      );
      await tx.query(
        "UPDATE question_bank_import_items SET status='skipped', updated_at=now() WHERE id=$1",
        [current.id],
      );
    });
    const detail = await this.get(actor, importId);
    return { items: detail.items };
  }

  async retry(actor: Actor, importId: string): Promise<QuestionBankImportDTO> {
    requireAdmin(actor);
    z.uuid().parse(importId);
    await inTransaction(this.db, async (tx) => {
      const batch = (
        await tx.query<{ status: string }>(
          "SELECT status FROM question_bank_imports WHERE id=$1 FOR UPDATE",
          [importId],
        )
      ).rows[0];
      if (!batch) throw new AppError("NOT_FOUND", 404, "导入批次不存在");
      if (batch.status !== "failed")
        throw new AppError("CONFLICT", 409, "仅失败的批次可重试");
      await tx.query("DELETE FROM question_bank_import_items WHERE import_id=$1", [
        importId,
      ]);
      await tx.query(
        `UPDATE question_bank_imports
            SET status='queued', error_code=NULL, processed_pages=0, candidate_count=0, updated_at=now()
          WHERE id=$1`,
        [importId],
      );
      const jobId = await enqueueJob(tx, {
        kind: QUESTION_BANK_IMPORT_JOB,
        dedupeKey: `${QUESTION_BANK_IMPORT_JOB}:${importId}`,
        payload: { importId },
      });
      await tx.query(
        `UPDATE jobs SET status='queued', attempts=0, available_at=now(), error_code=NULL, result=NULL
          WHERE id=$1`,
        [jobId],
      );
    });
    return (await this.get(actor, importId)).import;
  }

  async publishBatch(
    actor: Actor,
    importId: string,
    input: unknown,
  ): Promise<{ publishedCount: number; skippedDuplicates: number }> {
    requireAdmin(actor);
    z.uuid().parse(importId);
    const data = questionBankImportPublishSchema.parse(input);

    return inTransaction(this.db, async (tx) => {
      const batch = (
        await tx.query<{
          id: string;
          default_skill_id: string | null;
          default_knowledge_item_id: string | null;
          source_ref: string | null;
        }>(
          "SELECT id,default_skill_id,default_knowledge_item_id,source_ref FROM question_bank_imports WHERE id=$1 FOR UPDATE",
          [importId],
        )
      ).rows[0];
      if (!batch) throw new AppError("NOT_FOUND", 404, "导入批次不存在");

      const { rows: items } = await tx.query<ImportItemRow>(
        `SELECT * FROM question_bank_import_items
          WHERE import_id=$1 AND id = ANY($2::uuid[]) AND status='pending'
          ORDER BY ordinal ASC FOR UPDATE`,
        [importId, data.itemIds],
      );
      if (!items.length)
        throw new AppError("CONFLICT", 409, "没有可发布的待审核候选题");

      let publishedCount = 0;
      let skippedDuplicates = 0;

      const validSkillIds = new Set(
        (
          await tx.query<{ id: string }>(
            "SELECT id FROM skills WHERE status='active'",
          )
        ).rows.map((r) => r.id),
      );
      if (data.fallbackSkillId && !validSkillIds.has(data.fallbackSkillId))
        throw new AppError("NOT_FOUND", 404, "默认技能不存在或已停用");

      for (const item of items) {
        const skillId =
          item.skill_id ?? data.fallbackSkillId ?? batch.default_skill_id;
        if (!skillId || !validSkillIds.has(skillId))
          throw new AppError(
            "VALIDATION",
            422,
            `第 ${item.ordinal} 题尚未指定有效的启用技能`,
          );
        const stem = item.stem.trim();
        const referenceAnswer = item.reference_answer.trim() || "略";
        const content = fingerprint(stem, referenceAnswer);
        const existing = (
          await tx.query<{ id: string }>(
            `SELECT id FROM question_bank_entries
              WHERE visibility='shared' AND content_fingerprint=$1 LIMIT 1`,
            [content],
          )
        ).rows[0];
        if (existing) {
          await tx.query(
            `UPDATE question_bank_import_items
                SET status='skipped', duplicate_of_entry_id=$2, updated_at=now()
              WHERE id=$1`,
            [item.id, existing.id],
          );
          skippedDuplicates++;
          continue;
        }

        const questionId = (
          await tx.query<{ id: string }>(
            "INSERT INTO questions(student_id,source_type) VALUES(NULL,'bank') RETURNING id",
          )
        ).rows[0]!.id;
        const versionId = (
          await tx.query<{ id: string }>(
            `INSERT INTO question_versions(question_id,version_no,stem,reference_answer,verification)
             VALUES($1,1,$2,$3,'pending') RETURNING id`,
            [questionId, stem, referenceAnswer],
          )
        ).rows[0]!.id;
        const knowledgeItemId =
          item.knowledge_item_id ?? batch.default_knowledge_item_id;
        await tx.query(
          `INSERT INTO question_references(
             question_version_id,answer,answer_type,requires_working,verification,evidence)
           VALUES($1,$2,'text',false,'pending',$3)`,
          [
            versionId,
            referenceAnswer,
            JSON.stringify({
              source: "shared_upload",
              importId,
              pageRange: item.page_range,
              sourceRef: batch.source_ref,
              knowledgeItemId,
            }),
          ],
        );
        const entryId = (
          await tx.query<{ id: string }>(
            `INSERT INTO question_bank_entries(
               question_version_id,difficulty_band,complexity_band,visibility,owner_id,
               source_type,source_ref,content_fingerprint,status,published_at,created_by)
             VALUES($1,$2,$3,'shared',NULL,'shared_upload',$4,$5,'published',now(),$6)
             RETURNING id`,
            [
              versionId,
              item.difficulty_band,
              item.complexity_band,
              batch.source_ref,
              content,
              actor.userId,
            ],
          )
        ).rows[0]!.id;
        await tx.query(
          "INSERT INTO question_skill_links(entry_id,skill_id,is_primary) VALUES($1,$2,true)",
          [entryId, skillId],
        );
        await tx.query(
          `UPDATE question_bank_import_items
              SET status='published', published_entry_id=$2, skill_id=$3, updated_at=now()
            WHERE id=$1`,
          [item.id, entryId, skillId],
        );
        await this.embedding?.enqueue(tx, entryId);
        publishedCount++;
      }

      const remaining = (
        await tx.query<{ count: number }>(
          "SELECT count(*)::int AS count FROM question_bank_import_items WHERE import_id=$1 AND status='pending'",
          [importId],
        )
      ).rows[0]!.count;
      await tx.query(
        `UPDATE question_bank_imports
            SET published_count = published_count + $2,
                status = CASE WHEN $3 = 0 THEN 'published' ELSE 'review' END,
                updated_at = now()
          WHERE id = $1`,
        [importId, publishedCount, remaining],
      );
      await tx.query(
        "INSERT INTO audit_events(actor_id,action,details) VALUES($1,'question_bank.import.publish',$2)",
        [
          actor.userId,
          JSON.stringify({ importId, publishedCount, skippedDuplicates }),
        ],
      );
      return { publishedCount, skippedDuplicates };
    });
  }

  async remove(actor: Actor, importId: string): Promise<{ deleted: true }> {
    requireAdmin(actor);
    z.uuid().parse(importId);
    return inTransaction(this.db, async (tx) => {
      const deleted = await tx.query<{ id: string; status: string }>(
        "DELETE FROM question_bank_imports WHERE id = $1 RETURNING id, status",
        [importId],
      );
      if (!deleted.rowCount) {
        throw new AppError("NOT_FOUND", 404, "导入批次不存在");
      }
      await tx.query(
        "DELETE FROM jobs WHERE kind = $1 AND dedupe_key = $2 AND status = 'queued'",
        [QUESTION_BANK_IMPORT_JOB, `${QUESTION_BANK_IMPORT_JOB}:${importId}`],
      );
      await tx.query(
        "INSERT INTO audit_events(actor_id,action,details) VALUES($1,'question_bank.import.delete',$2)",
        [
          actor.userId,
          JSON.stringify({ importId, previousStatus: deleted.rows[0]!.status }),
        ],
      );
      return { deleted: true };
    });
  }
}

export function questionBankImportHandler(
  service: QuestionBankImportService,
  uploads: UploadService,
  ocr?: OcrProvider,
  gateway?: ModelGateway,
  embedding?: QuestionEmbeddingService,
): JobHandler {
  return async (job, signal) => {
    const importId = String(job.payload.importId ?? "");
    if (!importId) throw new PermanentJobError("INVALID_IMPORT");

    const batch = (
      await service.db.pool.query<{
        id: string;
        file_id: string;
        object_key: string;
        content_type: string;
        file_status: string;
        default_skill_id: string | null;
        default_knowledge_item_id: string | null;
      }>(
        `SELECT i.id, i.file_id, i.default_skill_id, i.default_knowledge_item_id,
                f.object_key, f.content_type, f.status AS file_status
           FROM question_bank_imports i
           JOIN files f ON f.id = i.file_id
          WHERE i.id = $1`,
        [importId],
      )
    ).rows[0];
    if (!batch || batch.file_status !== "ready")
      throw new PermanentJobError("INVALID_IMPORT");
    if (!uploads.store) throw Error("OSS_NOT_CONFIGURED");

    await service.db.pool.query(
      "UPDATE question_bank_imports SET status='processing', error_code=NULL, updated_at=now() WHERE id=$1",
      [importId],
    );

    try {
      const activeSkills = (
        await service.db.pool.query<{ id: string; code: string; name: string }>(
          "SELECT id,code,name FROM skills WHERE status='active' ORDER BY name",
        )
      ).rows;
      const skillByCode = new Map(activeSkills.map((s) => [s.code, s.id]));

      const pages: { pageIndex: number; text: string }[] = [];
      if (batch.content_type === DOCX_MIME) {
        const buffer = await uploads.store.read(batch.object_key);
        pages.push(...(await extractDocxChunks(buffer)));
      } else {
        for await (const page of parseDocument({
          read: () => uploads.store!.read(batch.object_key),
          contentType: batch.content_type,
          signal,
          ocr,
        })) {
          if (page.text.trim()) {
            pages.push({ pageIndex: page.pdfPageIndex, text: page.text });
          }
        }
      }

      if (!pages.length)
        throw new PermanentJobError("NO_TEXT_EXTRACTED");

      await service.db.pool.query(
        "UPDATE question_bank_imports SET total_pages=$2, updated_at=now() WHERE id=$1",
        [importId, pages.length],
      );

      type DraftItem = {
        pageRange: string;
        stem: string;
        referenceAnswer: string;
        difficultyBand: DifficultyBand;
        complexityBand: number;
        skillId: string | null;
      };
      const drafts: DraftItem[] = [];
      const answerMap = new Map<number, string>();
      let prevTail = "";

      for (const page of pages) {
        let parsedPage: z.infer<typeof llmSplitSchema> | undefined;
        if (gateway && page.text.length <= 12000) {
          try {
            const skillHint = activeSkills
              .slice(0, 40)
              .map((s) => `${s.code}:${s.name}`)
              .join(", ");
            const response = await gateway.complete(
              {
                priority: "background",
                context: {
                  systemPrompt: [
                    "你是中小学学科题库录入助手。请将当前页试卷/文档文本拆分为结构化题目列表。",
                    "要求：",
                    "1. 保留完整题干、选项(A/B/C/D)与数学公式（LaTeX 用 $...$ 或 $$...$$）；如果页面开头延续上一页未完结的题目，将该项标记 continuesPrevious: true。",
                    "2. 严禁把试卷标题、考试时间/满分说明、大题导语（如「一、选择题（本大题共10小题…）」）、页眉页脚或任何英文思考文字当成题目！",
                    "3. 如果当前页包含独立的「参考答案/解析」汇总区，提取到 answerKey: [{number, answer}]，不要把纯答案区当成新题干。",
                    "4. 每题尽量判断 difficultyBand (easy|medium|challenge) 和 complexityBand (1|2|3)。",
                    skillHint
                      ? `5. 如能匹配以下技能代码之一，填入 suggestedSkillCode：${skillHint}`
                      : "",
                    "只输出 JSON 对象：{questions:[{continuesPrevious?,stem,referenceAnswer?,difficultyBand?,complexityBand?,suggestedSkillCode?}],answerKey?:[{number,answer}]}",
                  ]
                    .filter(Boolean)
                    .join("\n"),
                  messages: [
                    {
                      role: "user",
                      content: JSON.stringify({
                        pageIndex: page.pageIndex,
                        previousPageTail: prevTail || undefined,
                        text: page.text,
                      }),
                      timestamp: Date.now(),
                    },
                  ],
                },
              },
              signal,
            );
            const rawClean = response.text
              .trim()
              .replace(/<think>[\s\S]*?<\/think>/gi, "")
              .replace(/^```(?:json)?\s*/i, "")
              .replace(/\s*```$/i, "");
            const jStart = rawClean.indexOf("{");
            const jEnd = rawClean.lastIndexOf("}");
            const cleaned =
              jStart >= 0 && jEnd > jStart
                ? rawClean.slice(jStart, jEnd + 1)
                : rawClean;
            parsedPage = llmSplitSchema.parse(JSON.parse(cleaned));
          } catch {
            /* Fallback to deterministic splitter below. */
          }
        }

        if (parsedPage) {
          for (const ak of parsedPage.answerKey ?? []) {
            answerMap.set(ak.number, ak.answer);
          }
          for (const q of parsedPage.questions) {
            if (!q.continuesPrevious && isExamHeaderOnly(q.stem)) continue;
            if (q.continuesPrevious && drafts.length > 0) {
              const last = drafts[drafts.length - 1]!;
              last.stem = `${last.stem}\n${q.stem}`.slice(0, 4000);
              if (q.referenceAnswer && !last.referenceAnswer)
                last.referenceAnswer = q.referenceAnswer;
              const startPage = last.pageRange.split("-")[0];
              last.pageRange = `${startPage}-p${page.pageIndex}`;
              continue;
            }
            drafts.push({
              pageRange: `p${page.pageIndex}`,
              stem: q.stem,
              referenceAnswer: q.referenceAnswer ?? "",
              difficultyBand: q.difficultyBand ?? "medium",
              complexityBand: q.complexityBand ?? 1,
              skillId:
                (q.suggestedSkillCode
                  ? skillByCode.get(q.suggestedSkillCode)
                  : undefined) ?? batch.default_skill_id,
            });
          }
        } else {
          for (const item of fallbackSplitQuestions(page.text)) {
            drafts.push({
              pageRange: `p${page.pageIndex}`,
              stem: item.stem,
              referenceAnswer: item.referenceAnswer,
              difficultyBand: "medium",
              complexityBand: 1,
              skillId: batch.default_skill_id,
            });
          }
        }

        prevTail = page.text.slice(-400);
        await service.db.pool.query(
          "UPDATE question_bank_imports SET processed_pages=processed_pages+1, updated_at=now() WHERE id=$1",
          [importId],
        );
      }

      // Match end-of-document answer key back to questions by ordinal.
      for (const [index, draft] of drafts.entries()) {
        const answer = answerMap.get(index + 1);
        if (answer && !draft.referenceAnswer) draft.referenceAnswer = answer;
      }

      // Check duplicates against published question bank (exact fingerprint or semantic similarity).
      const duplicateInfo: { entryId: string | null; similarity: number | null }[] = [];
      for (const draft of drafts) {
        const exact = (
          await service.db.pool.query<{ id: string }>(
            `SELECT id FROM question_bank_entries
              WHERE visibility='shared' AND status='published' AND content_fingerprint=$1 LIMIT 1`,
            [fingerprint(draft.stem, draft.referenceAnswer || "略")],
          )
        ).rows[0];
        if (exact) {
          duplicateInfo.push({ entryId: exact.id, similarity: 1 });
          continue;
        }
        if (embedding?.provider) {
          const hit = (
            await embedding.findSimilar(draft.stem, {
              limit: 1,
              maxDistance: 0.18,
            })
          )[0];
          if (hit) {
            duplicateInfo.push({
              entryId: hit.entryId,
              similarity: hit.similarity,
            });
            continue;
          }
        }
        duplicateInfo.push({ entryId: null, similarity: null });
      }

      await inTransaction(service.db, async (tx) => {
        await tx.query(
          "DELETE FROM question_bank_import_items WHERE import_id=$1",
          [importId],
        );
        for (const [index, draft] of drafts.entries()) {
          const dup = duplicateInfo[index]!;
          await tx.query(
            `INSERT INTO question_bank_import_items(
               import_id,ordinal,page_range,stem,reference_answer,skill_id,
               knowledge_item_id,difficulty_band,complexity_band,
               duplicate_of_entry_id,duplicate_similarity,status)
             VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'pending')`,
            [
              importId,
              index + 1,
              draft.pageRange,
              draft.stem,
              draft.referenceAnswer,
              draft.skillId,
              batch.default_knowledge_item_id,
              draft.difficultyBand,
              draft.complexityBand,
              dup.entryId,
              dup.similarity,
            ],
          );
        }
        await tx.query(
          `UPDATE question_bank_imports
              SET status='review', candidate_count=$2, updated_at=now()
            WHERE id=$1`,
          [importId, drafts.length],
        );
      });

      return { pages: pages.length, candidates: drafts.length };
    } catch (err) {
      const code =
        err instanceof PermanentJobError ? err.code : "IMPORT_PARSE_FAILED";
      await service.db.pool.query(
        "UPDATE question_bank_imports SET status='failed', error_code=$2, updated_at=now() WHERE id=$1",
        [importId, code],
      );
      throw err;
    }
  };
}
