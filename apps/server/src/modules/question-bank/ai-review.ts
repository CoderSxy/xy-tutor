import { z } from "zod";
import { AppError } from "../../../../../packages/contracts/src/api.js";
import type { Actor } from "../../../../../packages/contracts/src/domain.js";
import {
  aiReviewIssueSchema,
  type AiReviewIssue,
  type QuestionBankImportItemDTO,
  type QuestionBankImportReviewDTO,
} from "../../../../../packages/contracts/src/question-bank.js";
import {
  inTransaction,
  type Database,
} from "../../../../../packages/db/src/client.js";
import { enqueueJob } from "../../jobs/queue.js";
import type { JobHandler } from "../../jobs/runner.js";
import { PermanentJobError } from "../../jobs/errors.js";
import type { ModelGateway } from "../../agent/provider.js";
import { requireAdmin } from "../auth/policy.js";
import { isExamHeaderOnly } from "./docx-parser.js";

export const QUESTION_BANK_AI_REVIEW_JOB = "question_bank.ai_review";

const BATCH_CHUNK_SIZE = 4;

type Verdict = "pass" | "fail" | "needs_human";

const llmReviewItemSchema = z.object({
  itemId: z.string(),
  verdict: z.enum(["pass", "fail", "needs_human"]),
  summary: z.string().trim().max(160).default(""),
  issues: z.array(aiReviewIssueSchema).max(8).default([]),
});

const llmBatchReviewSchema = z.object({
  results: z.array(llmReviewItemSchema).max(20),
});

const llmRepairSchema = z.object({
  canRepair: z.boolean(),
  reason: z.string().trim().max(240).default(""),
  stem: z.string().trim().max(4000).optional(),
  referenceAnswer: z.string().trim().max(4000).optional(),
});

function extractJsonObject(raw: string): unknown {
  const cleaned = raw
    .trim()
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "");
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  const slice =
    start >= 0 && end > start ? cleaned.slice(start, end + 1) : cleaned;
  return JSON.parse(slice);
}

/**
 * Fast, deterministic pre-checks inspired by math-paper-skills & K12 QA rubrics.
 * Catches obvious formatting/OCR/structural issues before or alongside LLM review.
 */
export function runDeterministicQuestionChecks(item: {
  stem: string;
  referenceAnswer: string;
}): AiReviewIssue[] {
  const issues: AiReviewIssue[] = [];
  const stem = item.stem.trim();
  const answer = item.referenceAnswer.trim();

  if (isExamHeaderOnly(stem)) {
    issues.push({
      code: "EXAM_HEADER_ONLY",
      category: "结构完整性",
      severity: "error",
      summary: "疑似试卷标题或大题导语，并非正式题目",
      detail: "该条目仅包含试卷抬头、分值或大题说明，没有可作答的具体题干。",
      suggestion: "建议跳过此条目，或合并到对应题目。",
      autoFixable: false,
    });
  }

  if (/[\uFFFD\uE000-\uF8FF]/.test(stem) || /[\u25A1\u25AF]{2,}/.test(stem)) {
    issues.push({
      code: "GARBLED_GLYPHS",
      category: "公式与乱码",
      severity: "error",
      summary: "题干包含乱码或公式方块（□）",
      detail: "检测到无法映射的公式私有字符或连续方块，通常来自 MathType/OCR 识别异常。",
      suggestion: "需对照原件补全公式，或重新以 PDF 视觉识图导入。",
      autoFixable: false,
    });
  }

  if (/(?:The user wants|Let me\b|Let's double-check|Everything matches)/i.test(stem)) {
    issues.push({
      code: "LEAKED_THINKING",
      category: "语言规范",
      severity: "error",
      summary: "题干混入了模型英文思考片段",
      detail: "题干中夹杂了英文分析过程，影响学生阅读。",
      suggestion: "可使用「AI 修复」自动清理英文思考片段并保留原题。",
      autoFixable: true,
    });
  }

  const dollars = (stem.match(/(?<!\\)\$/g) ?? []).length;
  if (dollars % 2 === 1) {
    issues.push({
      code: "UNCLOSED_LATEX",
      category: "公式与乱码",
      severity: "error",
      summary: "LaTeX 公式定界符 $ 未闭合",
      detail: "题干中出现奇数个 $ 符号，会导致前端公式渲染错乱。",
      suggestion: "可使用「AI 修复」补全或规范 LaTeX 公式定界符。",
      autoFixable: true,
    });
  }

  if (/(?:如图所示|如图[①②③④\d]*|图[①②③④\d]+|【含配图】)/.test(stem) && !stem.includes("```math-diagram")) {
    issues.push({
      code: "MISSING_FIGURE",
      category: "配图依赖",
      severity: "warning",
      summary: "题干引用了图形，但未附带配图数据",
      detail: "题目提到「如图」或含配图标记，学生独立做题时可能缺少图形条件。",
      suggestion: "请人工核对原图，确认是否需要补充图形条件或跳过该题。",
      autoFixable: false,
    });
  }

  if (!answer) {
    issues.push({
      code: "MISSING_ANSWER",
      category: "答案完整性",
      severity: "warning",
      summary: "缺少参考答案",
      detail: "未提取到标准参考答案，可能影响后续自动判题与变式校验。",
      suggestion: "若题干完整无缺图，可使用「AI 修复」独立求解并补全参考答案。",
      autoFixable: true,
    });
  }

  return issues;
}

export function mergeReviewResults(
  ruleIssues: AiReviewIssue[],
  llmResult?: {
    verdict: Verdict;
    summary: string;
    issues: AiReviewIssue[];
  },
): {
  verdict: Verdict;
  summary: string;
  issues: AiReviewIssue[];
} {
  const byCode = new Map<string, AiReviewIssue>();
  for (const issue of ruleIssues) byCode.set(issue.code, issue);
  for (const issue of llmResult?.issues ?? []) {
    if (!byCode.has(issue.code)) byCode.set(issue.code, issue);
  }
  const merged = [...byCode.values()];
  const hasError = merged.some((i) => i.severity === "error");
  const hasUnfixableError = merged.some(
    (i) => i.severity === "error" && !i.autoFixable,
  );
  const hasWarning = merged.length > 0;

  let verdict: Verdict = llmResult?.verdict ?? "pass";
  if (hasUnfixableError) verdict = "needs_human";
  else if (hasError) verdict = "fail";
  else if (hasWarning && verdict === "pass") {
    verdict = merged.every((i) => i.autoFixable) ? "fail" : "needs_human";
  }

  const summary =
    llmResult?.summary ||
    (verdict === "pass"
      ? "题干完整、公式与答案核验通过。"
      : merged
          .slice(0, 2)
          .map((i) => i.summary)
          .join("；"));

  return { verdict, summary, issues: merged };
}

type RawItemRow = {
  id: string;
  import_id: string;
  ordinal: number;
  stem: string;
  reference_answer: string;
};

type ReviewRow = {
  id: string;
  import_id: string;
  item_id: string;
  action: "ai_review" | "ai_repair";
  verdict: Verdict;
  summary: string;
  issues: unknown;
  before_stem: string | null;
  after_stem: string | null;
  before_answer: string | null;
  after_answer: string | null;
  model_id: string | null;
  created_at: Date;
};

function toReviewDTO(row: ReviewRow): QuestionBankImportReviewDTO {
  const parsedIssues = z
    .array(aiReviewIssueSchema)
    .safeParse(Array.isArray(row.issues) ? row.issues : []);
  return {
    id: row.id,
    importId: row.import_id,
    itemId: row.item_id,
    action: row.action,
    verdict: row.verdict,
    summary: row.summary,
    issues: parsedIssues.success ? parsedIssues.data : [],
    beforeStem: row.before_stem,
    afterStem: row.after_stem,
    beforeAnswer: row.before_answer,
    afterAnswer: row.after_answer,
    modelId: row.model_id,
    createdAt: row.created_at.toISOString(),
  };
}

async function reviewChunkWithLlm(
  gateway: ModelGateway | undefined,
  items: RawItemRow[],
  priority: "background" | "interactive",
  signal: AbortSignal,
): Promise<Map<string, { verdict: Verdict; summary: string; issues: AiReviewIssue[] }>> {
  const map = new Map<
    string,
    { verdict: Verdict; summary: string; issues: AiReviewIssue[] }
  >();
  if (!gateway || !items.length) return map;

  try {
    const response = await gateway.complete(
      {
        priority,
        context: {
          systemPrompt: [
            "你是严谨的中国中小学学科题库质检专家。请按照 6 维质检规范逐题审核导入的候选题目，并独立验算参考答案。",
            "6 维质检规范：",
            "1. 结构完整性：是否混入试卷标题/大题导语、是否跨页截断、选择题是否缺失 A/B/C/D 选项或条件不全。",
            "2. 公式与乱码：是否残留 □ 乱码、未闭合 $、错误 LaTeX 语法或裸写 x^2。",
            "3. 配图依赖：题干出现「如图/图1」但缺少图形导致无法独立作答（若靠文字条件即可解出则不报错）。",
            "4. 答案准确性：参考答案是否缺失、与题干矛盾、或经你独立重算后答案有误。",
            "5. 语言规范：除数学变量、函数名和单位外，是否夹杂无关英文句子/思考过程。",
            "6. 教学适配：表述是否清晰无歧义。",
            "判定规则：",
            "- pass：无严重问题，可直接发布。",
            "- fail：存在可由 AI 修复的问题（如公式格式、英文乱码残留、缺少/算错答案但题干完整）。",
            "- needs_human：题干本身残缺（如丢了选择题选项）、缺几何原图无法求解、或属于非题干标题，严禁 AI 编造，需人工处理。",
            "只输出严格 JSON：{\"results\":[{\"itemId\":\"...\",\"verdict\":\"pass\"|\"fail\"|\"needs_human\",\"summary\":\"一句话结论(<=50字)\",\"issues\":[{\"code\":\"简短英文大写码\",\"category\":\"维度名\",\"severity\":\"error\"|\"warning\",\"summary\":\"问题简述(<=30字)\",\"detail\":\"详细原因(<=100字)\",\"suggestion\":\"修改建议(<=80字)\",\"autoFixable\":true|false}]}]}",
          ].join("\n"),
          messages: [
            {
              role: "user",
              timestamp: Date.now(),
              content: JSON.stringify({
                items: items.map((item) => ({
                  itemId: item.id,
                  ordinal: item.ordinal,
                  stem: item.stem.slice(0, 2000),
                  referenceAnswer: item.reference_answer.slice(0, 1000),
                })),
              }),
            },
          ],
        },
      },
      signal,
    );
    const parsed = llmBatchReviewSchema.parse(extractJsonObject(response.text));
    for (const r of parsed.results) {
      map.set(r.itemId, {
        verdict: r.verdict,
        summary: r.summary,
        issues: r.issues,
      });
    }
  } catch {
    /* Fall back to deterministic checks only. */
  }
  return map;
}

export class QuestionBankAiReviewService {
  constructor(
    readonly db: Database,
    readonly gateway?: ModelGateway,
  ) {}

  async enqueueBatchReview(
    actor: Actor,
    importId: string,
  ): Promise<{ queued: true; total: number }> {
    requireAdmin(actor);
    z.uuid().parse(importId);
    return inTransaction(this.db, async (tx) => {
      const batch = (
        await tx.query<{ id: string; status: string }>(
          "SELECT id, status FROM question_bank_imports WHERE id = $1 FOR UPDATE",
          [importId],
        )
      ).rows[0];
      if (!batch) throw new AppError("NOT_FOUND", 404, "导入批次不存在");
      if (batch.status === "queued" || batch.status === "processing") {
        throw new AppError("CONFLICT", 409, "文件仍在解析拆题中，请完成后再执行 AI 初审");
      }
      const total = (
        await tx.query<{ count: number }>(
          "SELECT count(*)::int AS count FROM question_bank_import_items WHERE import_id = $1 AND status = 'pending'",
          [importId],
        )
      ).rows[0]!.count;
      if (total === 0) {
        throw new AppError("CONFLICT", 409, "当前批次没有待审核的题目");
      }

      await tx.query(
        `UPDATE question_bank_imports
            SET ai_review_status = 'queued',
                ai_reviewed_count = 0,
                updated_at = now()
          WHERE id = $1`,
        [importId],
      );
      await tx.query(
        `UPDATE question_bank_import_items
            SET ai_review_status = 'queued'
          WHERE import_id = $1 AND status = 'pending'`,
        [importId],
      );
      await enqueueJob(tx, {
        kind: QUESTION_BANK_AI_REVIEW_JOB,
        dedupeKey: `${QUESTION_BANK_AI_REVIEW_JOB}:${importId}:${Date.now()}`,
        payload: { importId, actorUserId: actor.userId },
      });
      return { queued: true, total };
    });
  }

  async reviewSingleItem(
    actor: Actor,
    importId: string,
    itemId: string,
    signal = new AbortController().signal,
  ): Promise<{ item: QuestionBankImportItemDTO; review: QuestionBankImportReviewDTO }> {
    requireAdmin(actor);
    z.uuid().parse(importId);
    z.uuid().parse(itemId);
    const itemRow = (
      await this.db.pool.query<RawItemRow>(
        "SELECT id, import_id, ordinal, stem, reference_answer FROM question_bank_import_items WHERE id = $1 AND import_id = $2",
        [itemId, importId],
      )
    ).rows[0];
    if (!itemRow) throw new AppError("NOT_FOUND", 404, "候选题不存在");

    const ruleIssues = runDeterministicQuestionChecks({
      stem: itemRow.stem,
      referenceAnswer: itemRow.reference_answer,
    });
    const llmMap = await reviewChunkWithLlm(
      this.gateway,
      [itemRow],
      "interactive",
      signal,
    );
    const merged = mergeReviewResults(ruleIssues, llmMap.get(itemRow.id));
    const modelId = this.gateway?.runtime.model.id ?? "rule-check";

    const review = await inTransaction(this.db, async (tx) => {
      await tx.query(
        `UPDATE question_bank_import_items
            SET ai_review_status = $2,
                ai_review_summary = $3,
                ai_review_issues = $4::jsonb,
                ai_reviewed_at = now(),
                updated_at = now()
          WHERE id = $1`,
        [itemRow.id, merged.verdict, merged.summary, JSON.stringify(merged.issues)],
      );
      const inserted = (
        await tx.query<ReviewRow>(
          `INSERT INTO question_bank_import_reviews(
             import_id, item_id, action, verdict, summary, issues, model_id, created_by
           ) VALUES($1,$2,'ai_review',$3,$4,$5::jsonb,$6,$7)
           RETURNING *`,
          [
            importId,
            itemRow.id,
            merged.verdict,
            merged.summary,
            JSON.stringify(merged.issues),
            modelId,
            actor.userId,
          ],
        )
      ).rows[0]!;
      return toReviewDTO(inserted);
    });

    const updatedItem = await this.loadItemDto(importId, itemId);
    return { item: updatedItem, review };
  }

  async repairAndReReviewItem(
    actor: Actor,
    importId: string,
    itemId: string,
    signal = new AbortController().signal,
  ): Promise<{
    repaired: boolean;
    message: string;
    item: QuestionBankImportItemDTO;
    review: QuestionBankImportReviewDTO;
  }> {
    requireAdmin(actor);
    z.uuid().parse(importId);
    z.uuid().parse(itemId);
    if (!this.gateway) {
      throw new AppError("UPSTREAM_UNAVAILABLE", 503, "模型服务未配置，无法执行 AI 修复");
    }

    const row = (
      await this.db.pool.query<
        RawItemRow & { ai_review_issues: unknown; ai_review_summary: string | null }
      >(
        `SELECT id, import_id, ordinal, stem, reference_answer, ai_review_issues, ai_review_summary
           FROM question_bank_import_items
          WHERE id = $1 AND import_id = $2`,
        [itemId, importId],
      )
    ).rows[0];
    if (!row) throw new AppError("NOT_FOUND", 404, "候选题不存在");

    const parsedIssues = z
      .array(aiReviewIssueSchema)
      .safeParse(Array.isArray(row.ai_review_issues) ? row.ai_review_issues : []);
    const issues = parsedIssues.success ? parsedIssues.data : [];

    const response = await this.gateway.complete(
      {
        priority: "interactive",
        context: {
          systemPrompt: [
            "你是中小学学科题库修复助手。请严格针对给定的审核不通过问题修复这道题目，并遵守以下红线：",
            "1. 允许修复：规范 LaTeX 公式（$...$）、消除裸写 x^2、清理混入的英文思考片段或试卷标题前缀、在题干完整的前提下独立准确求解并补全/修正参考答案、整理选项排版。",
            "2. 严禁编造：如果题干严重残缺（例如丢了选择题 A/B/C/D 选项）、缺少几何原图导致无法求解、或整条只是试卷标题而非题目，必须返回 canRepair: false 并在 reason 中说明需人工对照原件处理，绝不能凭空编造题干或条件！",
            "只输出严格 JSON：{\"canRepair\":true|false,\"reason\":\"简短中文说明\",\"stem\":\"修复后的完整中文题干（仅 canRepair=true 时填写）\",\"referenceAnswer\":\"修复/补全后的参考答案（仅 canRepair=true 时填写）\"}",
          ].join("\n"),
          messages: [
            {
              role: "user",
              timestamp: Date.now(),
              content: JSON.stringify({
                stem: row.stem,
                referenceAnswer: row.reference_answer,
                reviewSummary: row.ai_review_summary ?? "",
                issues,
              }),
            },
          ],
        },
      },
      signal,
    );

    const repairResult = llmRepairSchema.parse(extractJsonObject(response.text));
    const modelId = this.gateway.runtime.model.id;

    if (!repairResult.canRepair || !repairResult.stem?.trim()) {
      const reason =
        repairResult.reason || "题干残缺或依赖原图，无法安全自动修复，请人工对照原件核对。";
      const review = await inTransaction(this.db, async (tx) => {
        await tx.query(
          `UPDATE question_bank_import_items
              SET ai_review_status = 'needs_human',
                  ai_review_summary = $2,
                  ai_reviewed_at = now(),
                  updated_at = now()
            WHERE id = $1`,
          [row.id, reason],
        );
        const inserted = (
          await tx.query<ReviewRow>(
            `INSERT INTO question_bank_import_reviews(
               import_id, item_id, action, verdict, summary, issues,
               before_stem, after_stem, before_answer, after_answer, model_id, created_by
             ) VALUES($1,$2,'ai_repair','needs_human',$3,$4::jsonb,$5,$5,$6,$6,$7,$8)
             RETURNING *`,
            [
              importId,
              row.id,
              reason,
              JSON.stringify(issues),
              row.stem,
              row.reference_answer,
              modelId,
              actor.userId,
            ],
          )
        ).rows[0]!;
        return toReviewDTO(inserted);
      });
      const updatedItem = await this.loadItemDto(importId, itemId);
      return { repaired: false, message: reason, item: updatedItem, review };
    }

    const nextStem = repairResult.stem.trim();
    const nextAnswer = (repairResult.referenceAnswer ?? row.reference_answer).trim();

    await inTransaction(this.db, async (tx) => {
      await tx.query(
        `UPDATE question_bank_import_items
            SET stem = $2,
                reference_answer = $3,
                updated_at = now()
          WHERE id = $1`,
        [row.id, nextStem, nextAnswer],
      );
      await tx.query(
        `INSERT INTO question_bank_import_reviews(
           import_id, item_id, action, verdict, summary, issues,
           before_stem, after_stem, before_answer, after_answer, model_id, created_by
         ) VALUES($1,$2,'ai_repair','pass',$3,$4::jsonb,$5,$6,$7,$8,$9,$10)`,
        [
          importId,
          row.id,
          repairResult.reason || "已按审核意见完成 AI 修复，等待自动重审。",
          JSON.stringify(issues),
          row.stem,
          nextStem,
          row.reference_answer,
          nextAnswer,
          modelId,
          actor.userId,
        ],
      );
    });

    // Automatically trigger 1 re-review after repair (never loops infinitely).
    const rechecked = await this.reviewSingleItem(actor, importId, itemId, signal);
    return {
      repaired: true,
      message:
        rechecked.review.verdict === "pass"
          ? "AI 修复完成并已通过重审。"
          : `AI 已修复并完成重审，当前状态：${rechecked.review.summary}`,
      item: rechecked.item,
      review: rechecked.review,
    };
  }

  async listItemReviews(
    actor: Actor,
    importId: string,
    itemId: string,
  ): Promise<{ items: QuestionBankImportReviewDTO[] }> {
    requireAdmin(actor);
    z.uuid().parse(importId);
    z.uuid().parse(itemId);
    const { rows } = await this.db.pool.query<ReviewRow>(
      `SELECT * FROM question_bank_import_reviews
        WHERE import_id = $1 AND item_id = $2
        ORDER BY created_at DESC, id DESC
        LIMIT 30`,
      [importId, itemId],
    );
    return { items: rows.map(toReviewDTO) };
  }

  private async loadItemDto(
    importId: string,
    itemId: string,
  ): Promise<QuestionBankImportItemDTO> {
    const row = (
      await this.db.pool.query<{
        id: string;
        import_id: string;
        ordinal: number;
        page_range: string | null;
        stem: string;
        reference_answer: string;
        skill_id: string | null;
        knowledge_item_id: string | null;
        difficulty_band: QuestionBankImportItemDTO["difficultyBand"];
        complexity_band: number;
        duplicate_of_entry_id: string | null;
        duplicate_similarity: number | null;
        status: QuestionBankImportItemDTO["status"];
        published_entry_id: string | null;
        ai_review_status: QuestionBankImportItemDTO["aiReviewStatus"];
        ai_review_summary: string | null;
        ai_review_issues: unknown;
        ai_reviewed_at: Date | null;
      }>(
        "SELECT * FROM question_bank_import_items WHERE id = $1 AND import_id = $2",
        [itemId, importId],
      )
    ).rows[0];
    if (!row) throw new AppError("NOT_FOUND", 404, "候选题不存在");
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
        row.duplicate_similarity !== null ? Number(row.duplicate_similarity) : null,
      status: row.status,
      publishedEntryId: row.published_entry_id,
      aiReviewStatus: row.ai_review_status,
      aiReviewSummary: row.ai_review_summary,
      aiReviewIssues: parsedIssues.success ? parsedIssues.data : [],
      aiReviewedAt: row.ai_reviewed_at ? row.ai_reviewed_at.toISOString() : null,
    };
  }
}

export function questionBankAiReviewHandler(
  service: QuestionBankAiReviewService,
): JobHandler {
  return async (job, signal) => {
    const importId = String(job.payload.importId ?? "");
    const actorUserId =
      typeof job.payload.actorUserId === "string" ? job.payload.actorUserId : null;
    if (!importId) throw new PermanentJobError("INVALID_IMPORT");

    const exists = await service.db.pool.query(
      "SELECT 1 FROM question_bank_imports WHERE id = $1",
      [importId],
    );
    if (!exists.rowCount) return { skipped: true };

    await service.db.pool.query(
      "UPDATE question_bank_imports SET ai_review_status = 'running', ai_reviewed_count = 0, updated_at = now() WHERE id = $1",
      [importId],
    );

    try {
      const { rows: items } = await service.db.pool.query<RawItemRow>(
        `SELECT id, import_id, ordinal, stem, reference_answer
           FROM question_bank_import_items
          WHERE import_id = $1 AND status = 'pending'
          ORDER BY ordinal ASC, id ASC`,
        [importId],
      );

      const modelId = service.gateway?.runtime.model.id ?? "rule-check";
      let reviewedCount = 0;

      for (let i = 0; i < items.length; i += BATCH_CHUNK_SIZE) {
        signal.throwIfAborted();
        const chunk = items.slice(i, i + BATCH_CHUNK_SIZE);
        const llmMap = await reviewChunkWithLlm(
          service.gateway,
          chunk,
          "background",
          signal,
        );

        await inTransaction(service.db, async (tx) => {
          for (const item of chunk) {
            const ruleIssues = runDeterministicQuestionChecks({
              stem: item.stem,
              referenceAnswer: item.reference_answer,
            });
            const merged = mergeReviewResults(ruleIssues, llmMap.get(item.id));
            await tx.query(
              `UPDATE question_bank_import_items
                  SET ai_review_status = $2,
                      ai_review_summary = $3,
                      ai_review_issues = $4::jsonb,
                      ai_reviewed_at = now(),
                      updated_at = now()
                WHERE id = $1`,
              [item.id, merged.verdict, merged.summary, JSON.stringify(merged.issues)],
            );
            await tx.query(
              `INSERT INTO question_bank_import_reviews(
                 import_id, item_id, action, verdict, summary, issues, model_id, created_by
               ) VALUES($1,$2,'ai_review',$3,$4,$5::jsonb,$6,$7)`,
              [
                importId,
                item.id,
                merged.verdict,
                merged.summary,
                JSON.stringify(merged.issues),
                modelId,
                actorUserId,
              ],
            );
          }
          reviewedCount += chunk.length;
          await tx.query(
            `UPDATE question_bank_imports
                SET ai_reviewed_count = $2, updated_at = now()
              WHERE id = $1`,
            [importId, reviewedCount],
          );
        });
      }

      await service.db.pool.query(
        `UPDATE question_bank_imports
            SET ai_review_status = 'done',
                ai_reviewed_count = $2,
                updated_at = now()
          WHERE id = $1`,
        [importId, reviewedCount],
      );
      return { reviewed: reviewedCount };
    } catch (err) {
      await service.db.pool.query(
        "UPDATE question_bank_imports SET ai_review_status = 'failed', updated_at = now() WHERE id = $1",
        [importId],
      );
      throw err;
    }
  };
}
