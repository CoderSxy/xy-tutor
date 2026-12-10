import type {
  AdminQuestionInput,
  QuestionBankEntrySummaryDTO,
  QuestionBankImportDTO,
  QuestionBankImportItemDTO,
  QuestionBankImportReviewDTO,
  QuestionTemplateDTO,
  SkillDTO,
} from "../../../../../packages/contracts/src/question-bank.js";
import { api, jsonBody } from "../../lib/api";
import { useRemote } from "../../lib/useRemote";

export type EntryList = {
  items: QuestionBankEntrySummaryDTO[];
  total: number;
};

export function useSkills() {
  return useRemote<SkillDTO[]>("/api/admin/skills");
}

export function useQuestionEntries(status: string | undefined) {
  const query = status ? `?status=${status}` : "";
  return useRemote<EntryList>(`/api/admin/question-bank/entries${query}`);
}

export function useQuestionTemplates() {
  return useRemote<{ items: QuestionTemplateDTO[] }>(
    "/api/admin/question-bank/templates",
  );
}

export function createSkill(input: { code: string; name: string }) {
  return api<SkillDTO>("/api/admin/skills", {
    method: "POST",
    ...jsonBody(input),
  });
}

export function linkSkillContent(skillId: string, knowledgeItemId: string) {
  return api(`/api/admin/skills/${skillId}/content`, {
    method: "POST",
    ...jsonBody({ knowledgeItemId }),
  });
}

export function setPrerequisites(skillId: string, prerequisiteIds: string[]) {
  return api<SkillDTO>(`/api/admin/skills/${skillId}/prerequisites`, {
    method: "PUT",
    ...jsonBody({ prerequisiteIds }),
  });
}

export function createQuestion(input: AdminQuestionInput) {
  return api<QuestionBankEntrySummaryDTO>("/api/admin/question-bank/questions", {
    method: "POST",
    ...jsonBody(input),
  });
}

export function publishEntry(entryId: string, version: number) {
  return api(`/api/admin/question-bank/entries/${entryId}/publish`, {
    method: "POST",
    ...jsonBody({ version }),
  });
}

export function withdrawEntry(entryId: string, reason: string) {
  return api(`/api/question-bank/entries/${entryId}/withdraw`, {
    method: "POST",
    ...jsonBody({ reason }),
  });
}

export function reviewTemplate(
  templateId: string,
  decision: "approved" | "rejected",
) {
  return api<QuestionTemplateDTO>(
    `/api/admin/question-bank/templates/${templateId}/review`,
    { method: "POST", ...jsonBody({ decision }) },
  );
}

export function useQuestionImports() {
  return useRemote<{ items: QuestionBankImportDTO[] }>(
    "/api/admin/question-bank/imports",
  );
}

export function useQuestionImportDetail(importId: string | undefined) {
  return useRemote<{
    import: QuestionBankImportDTO;
    items: QuestionBankImportItemDTO[];
  }>(importId ? `/api/admin/question-bank/imports/${importId}` : null);
}

export function createQuestionImport(input: {
  fileId: string;
  defaultSkillId?: string;
  defaultKnowledgeItemId?: string;
  sourceRef?: string;
}) {
  return api<QuestionBankImportDTO>("/api/admin/question-bank/imports", {
    method: "POST",
    ...jsonBody(input),
  });
}

export function updateImportItem(
  importId: string,
  itemId: string,
  patch: Partial<{
    stem: string;
    referenceAnswer: string;
    skillId: string | null;
    knowledgeItemId: string | null;
    difficultyBand: "easy" | "medium" | "challenge";
    complexityBand: number;
    status: "pending" | "skipped";
  }>,
) {
  return api<QuestionBankImportItemDTO>(
    `/api/admin/question-bank/imports/${importId}/items/${itemId}`,
    { method: "PATCH", ...jsonBody(patch) },
  );
}

export function mergeImportItemWithPrevious(importId: string, itemId: string) {
  return api<{ items: QuestionBankImportItemDTO[] }>(
    `/api/admin/question-bank/imports/${importId}/items/${itemId}/merge-previous`,
    { method: "POST" },
  );
}

export function publishImportBatch(
  importId: string,
  itemIds: string[],
  fallbackSkillId?: string,
) {
  return api<{ publishedCount: number; skippedDuplicates: number }>(
    `/api/admin/question-bank/imports/${importId}/publish`,
    {
      method: "POST",
      ...jsonBody({
        itemIds,
        ...(fallbackSkillId ? { fallbackSkillId } : {}),
      }),
    },
  );
}

export function retryQuestionImport(importId: string) {
  return api<QuestionBankImportDTO>(
    `/api/admin/question-bank/imports/${importId}/retry`,
    { method: "POST" },
  );
}

export function deleteQuestionImport(importId: string) {
  return api<{ deleted: true }>(
    `/api/admin/question-bank/imports/${importId}`,
    { method: "DELETE" },
  );
}

export function triggerBatchAiReview(importId: string) {
  return api<{ queued: true; total: number }>(
    `/api/admin/question-bank/imports/${importId}/ai-review`,
    { method: "POST" },
  );
}

export function triggerItemAiReview(importId: string, itemId: string) {
  return api<{
    item: QuestionBankImportItemDTO;
    review: QuestionBankImportReviewDTO;
  }>(`/api/admin/question-bank/imports/${importId}/items/${itemId}/ai-review`, {
    method: "POST",
  });
}

export function triggerItemAiRepair(importId: string, itemId: string) {
  return api<{
    item: QuestionBankImportItemDTO;
    repaired: boolean;
    reason: string;
    review: QuestionBankImportReviewDTO;
  }>(`/api/admin/question-bank/imports/${importId}/items/${itemId}/ai-repair`, {
    method: "POST",
  });
}

export function fetchItemReviews(importId: string, itemId: string) {
  return api<{ items: QuestionBankImportReviewDTO[] }>(
    `/api/admin/question-bank/imports/${importId}/items/${itemId}/reviews`,
  );
}
