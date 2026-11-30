import { z } from "zod";
import { DOCX_MIME } from "../../../../../packages/contracts/src/file-limits.js";
export const uploadInput = z
  .object({
    studentId: z.uuid().optional(),
    conversationId: z.uuid().optional(),
    purpose: z.enum([
      "textbook",
      "student_material",
      "conversation_image",
      "knowledge_source",
      "question_bank_import",
    ]),
    name: z.string().min(1).max(200),
    contentType: z.enum([
      "application/pdf",
      DOCX_MIME,
      "image/jpeg",
      "image/png",
      "image/webp",
      "text/plain",
      "text/markdown",
    ]),
    size: z.number().int().positive(),
  })
  .strict();
export type UploadGrant = {
  fileId: string;
  key: string;
  url: string;
  headers: Record<string, string>;
  expiresAt: string;
};
