import { z } from "zod";

export const knowledgeAiStatuses = [
  "unreviewed",
  "queued",
  "running",
  "pass",
  "fail",
  "needs_human",
  "repair_pending",
  "repair_ready",
  "stale",
  "error",
] as const;
export type KnowledgeAiStatus = (typeof knowledgeAiStatuses)[number];
export type KnowledgeReviewStatus =
  | "queued"
  | "running"
  | "pausing"
  | "paused"
  | "completed"
  | "cancelled"
  | "failed";
export const reviewIssueSchema = z.object({
  code: z.enum([
    "format",
    "ocr_noise",
    "missing_figure",
    "missing_source",
    "incomplete",
    "accuracy",
    "answer",
    "other",
  ]),
  detail: z.string().trim().min(1).max(600),
});
export type ReviewIssue = z.infer<typeof reviewIssueSchema>;
export type KnowledgeReviewRun = {
  id: string;
  status: KnowledgeReviewStatus;
  actorId: string;
  total: number;
  processed: number;
  outcomes: Partial<Record<KnowledgeAiStatus, number>>;
  createdAt: string;
};
export type KnowledgeReviewEvent = {
  id: string;
  runId: string;
  itemId: string;
  title: string;
  phase: "review" | "repair" | "recheck" | "adopt" | "error" | "invalidate";
  status: KnowledgeAiStatus;
  issues: ReviewIssue[];
  model: string | null;
  ruleVersion: string;
  before: { title: string; summary: string } | null;
  after: { title: string; summary: string } | null;
  adopted: boolean;
  createdAt: string;
};
