import { z } from "zod";

export type PracticeGoal = "diagnostic" | "repair" | "transfer" | "review";
export type DifficultyBand = "easy" | "medium" | "challenge";

export const practiceGoalSchema = z.enum([
  "diagnostic",
  "repair",
  "transfer",
  "review",
]);
export const difficultyBandSchema = z.enum(["easy", "medium", "challenge"]);
export const visibilitySchema = z.enum(["shared", "owner_only"]);
export const questionEntryStatusSchema = z.enum([
  "draft",
  "checking",
  "pending_review",
  "published",
  "rejected",
  "withdrawn",
]);
export const questionSourceTypeSchema = z.enum([
  "private_upload",
  "shared_upload",
  "template",
  "generated",
]);

export const skillCodeSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[a-z][a-z0-9_]*$/, "技能代码应使用小写字母、数字和下划线");

export const skillCreateInputSchema = z
  .object({
    code: skillCodeSchema,
    name: z.string().trim().min(1).max(120),
  })
  .strict();

export type SkillCreateInput = z.infer<typeof skillCreateInputSchema>;

export const skillPrerequisitesInputSchema = z
  .object({
    prerequisiteIds: z.array(z.uuid()).max(20),
  })
  .strict();

export type SkillPrerequisitesInput = z.infer<
  typeof skillPrerequisitesInputSchema
>;

export const questionEntryInputSchema = z
  .object({
    questionVersionId: z.uuid(),
    skillId: z.uuid(),
    difficultyBand: difficultyBandSchema,
    complexityBand: z.number().int().min(1).max(3),
    visibility: visibilitySchema.default("owner_only"),
    sourceType: questionSourceTypeSchema,
    sourceRef: z.string().trim().max(200).optional(),
    templateFamily: z.string().trim().max(64).optional(),
    knowledgeItemId: z.uuid().optional(),
  })
  .strict();

export type QuestionEntryInput = z.infer<typeof questionEntryInputSchema>;

export type SkillDTO = {
  id: string;
  code: string;
  name: string;
  status: "active" | "withdrawn";
  prerequisiteIds: string[];
};

export type QuestionEntryDTO = {
  id: string;
  questionVersionId: string;
  skillId: string;
  difficultyBand: DifficultyBand;
  complexityBand: number;
  visibility: "shared" | "owner_only";
  ownerId: string | null;
  status: (typeof questionEntryStatusSchema.options)[number];
  version: number;
  publishedAt: string | null;
};

export const questionEntryWithdrawInputSchema = z
  .object({
    reason: z.string().trim().min(1).max(300),
  })
  .strict();

export const adminQuestionInputSchema = z
  .object({
    skillId: z.uuid(),
    stem: z.string().trim().min(1).max(2000),
    referenceAnswer: z.string().trim().min(1).max(2000),
    difficultyBand: difficultyBandSchema,
    complexityBand: z.number().int().min(1).max(3).default(1),
    sourceType: questionSourceTypeSchema.default("shared_upload"),
    sourceRef: z.string().trim().max(200).optional(),
    templateFamily: z.string().trim().max(64).optional(),
    knowledgeItemId: z.uuid().optional(),
  })
  .strict();

export type AdminQuestionInput = z.infer<typeof adminQuestionInputSchema>;

export type QuestionBankEntrySummaryDTO = {
  id: string;
  questionVersionId: string;
  skillId: string;
  skillName: string;
  stem: string;
  difficultyBand: DifficultyBand;
  complexityBand: number;
  visibility: "shared" | "owner_only";
  ownerId: string | null;
  status: (typeof questionEntryStatusSchema.options)[number];
  version: number;
  sourceType: (typeof questionSourceTypeSchema.options)[number];
  sourceRef: string | null;
  templateFamily: string | null;
  verification: string;
  publishedAt: string | null;
};

export type QuestionTemplateDTO = {
  id: string;
  family: string;
  skillId: string | null;
  difficultyBand: DifficultyBand;
  version: number;
  status: "pending_review" | "approved" | "rejected";
  approvedAt: string | null;
};

export const templateReviewInputSchema = z
  .object({ decision: z.enum(["approved", "rejected"]) })
  .strict();

export const bankSearchQuerySchema = z
  .object({
    skillId: z.uuid(),
    goal: practiceGoalSchema,
    difficulty: difficultyBandSchema.optional(),
    answerType: z.string().trim().max(32).optional(),
    excludeVersionIds: z.array(z.uuid()).max(50).optional(),
    limit: z.number().int().min(1).max(50).default(20),
  })
  .strict();

export type BankSearchQuery = z.infer<typeof bankSearchQuerySchema>;
export type BankSearchQueryInput = z.input<typeof bankSearchQuerySchema>;

export const bankCandidateSchema = z
  .object({
    entryId: z.uuid(),
    questionVersionId: z.uuid(),
    skillId: z.uuid(),
    difficulty: difficultyBandSchema,
    complexityBand: z.number().int().min(1).max(3),
    answerType: z.string(),
    templateFamily: z.string().nullable(),
    matchedCauseCount: z.number().int().nonnegative(),
    seenCount: z.number().int().nonnegative(),
  })
  .strict();

export type BankCandidate = z.infer<typeof bankCandidateSchema>;

export const questionTemplateCodeSchema = z.enum([
  "rational_arithmetic",
  "linear_equation",
  "llm",
]);

export type QuestionTemplateCode = z.infer<typeof questionTemplateCodeSchema>;

export const questionGenerationRequestSchema = z
  .object({
    skillId: z.uuid(),
    templateCode: questionTemplateCodeSchema,
    templateVersion: z.number().int().positive().optional(),
    goal: practiceGoalSchema,
    requestKey: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .regex(/^[A-Za-z0-9_-]+$/, "请求键只能包含字母、数字、下划线和短横线"),
    params: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();

export type QuestionGenerationRequest = z.infer<
  typeof questionGenerationRequestSchema
>;
export type QuestionGenerationRequestInput = z.input<
  typeof questionGenerationRequestSchema
>;

export const questionBankImportStatusSchema = z.enum([
  "queued",
  "processing",
  "review",
  "published",
  "failed",
]);

export const questionBankImportItemStatusSchema = z.enum([
  "pending",
  "skipped",
  "published",
]);

export const questionBankImportCreateSchema = z
  .object({
    fileId: z.uuid(),
    defaultSkillId: z.uuid().optional(),
    defaultKnowledgeItemId: z.uuid().optional(),
    sourceRef: z.string().trim().max(200).optional(),
  })
  .strict();

export const questionBankImportItemUpdateSchema = z
  .object({
    stem: z.string().trim().min(1).max(4000).optional(),
    referenceAnswer: z.string().trim().max(4000).optional(),
    skillId: z.uuid().nullable().optional(),
    knowledgeItemId: z.uuid().nullable().optional(),
    difficultyBand: difficultyBandSchema.optional(),
    complexityBand: z.number().int().min(1).max(3).optional(),
    status: z.enum(["pending", "skipped"]).optional(),
  })
  .strict();

export const questionBankImportPublishSchema = z
  .object({
    itemIds: z.array(z.uuid()).min(1).max(200),
    fallbackSkillId: z.uuid().optional(),
  })
  .strict();

export const aiReviewIssueSchema = z.object({
  code: z.string().trim().min(1).max(48),
  category: z.string().trim().min(1).max(32),
  severity: z.enum(["error", "warning"]).default("error"),
  summary: z.string().trim().min(1).max(120),
  detail: z.string().trim().max(400).default(""),
  suggestion: z.string().trim().max(240).default(""),
  autoFixable: z.boolean().default(true),
});
export type AiReviewIssue = z.infer<typeof aiReviewIssueSchema>;

export const aiReviewBatchStatusSchema = z.enum([
  "none",
  "queued",
  "running",
  "done",
  "failed",
]);
export type AiReviewBatchStatus = z.infer<typeof aiReviewBatchStatusSchema>;

export const aiReviewItemStatusSchema = z.enum([
  "none",
  "queued",
  "pass",
  "fail",
  "needs_human",
]);
export type AiReviewItemStatus = z.infer<typeof aiReviewItemStatusSchema>;

export type QuestionBankImportReviewDTO = {
  id: string;
  importId: string;
  itemId: string;
  action: "ai_review" | "ai_repair";
  verdict: "pass" | "fail" | "needs_human";
  summary: string;
  issues: AiReviewIssue[];
  beforeStem: string | null;
  afterStem: string | null;
  beforeAnswer: string | null;
  afterAnswer: string | null;
  modelId: string | null;
  createdAt: string;
};

export type QuestionBankImportDTO = {
  id: string;
  fileId: string;
  fileName: string;
  contentType: string;
  defaultSkillId: string | null;
  defaultKnowledgeItemId: string | null;
  sourceRef: string | null;
  status: (typeof questionBankImportStatusSchema.options)[number];
  aiReviewStatus: AiReviewBatchStatus;
  aiReviewedCount: number;
  totalPages: number;
  processedPages: number;
  candidateCount: number;
  publishedCount: number;
  errorCode: string | null;
  createdAt: string;
  updatedAt: string;
};

export type QuestionBankImportItemDTO = {
  id: string;
  importId: string;
  ordinal: number;
  pageRange: string | null;
  stem: string;
  referenceAnswer: string;
  skillId: string | null;
  knowledgeItemId: string | null;
  difficultyBand: DifficultyBand;
  complexityBand: number;
  duplicateOfEntryId: string | null;
  duplicateSimilarity: number | null;
  status: (typeof questionBankImportItemStatusSchema.options)[number];
  publishedEntryId: string | null;
  aiReviewStatus: AiReviewItemStatus;
  aiReviewSummary: string | null;
  aiReviewIssues: AiReviewIssue[];
  aiReviewedAt: string | null;
};

export type RelatedQuestionHit = {
  entryId: string;
  questionVersionId: string;
  skillId: string;
  skillName: string;
  stem: string;
  difficultyBand: DifficultyBand;
  similarity: number;
};

export type MistakeRelatedDTO = {
  knowledge: {
    id: string;
    title: string;
    summary: string;
  }[];
  questions: RelatedQuestionHit[];
};
