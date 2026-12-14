import { MAX_SOURCE_IMAGE_BYTES } from "./conversation-images.js";
export const DOCX_MIME =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
export const MARKDOWN_MIME = "text/markdown";
export const MAX_MARKDOWN_BYTES = 10 * 1024 ** 2;
export const QUESTION_BANK_IMPORT_CONTENT_TYPES = [
  MARKDOWN_MIME,
  DOCX_MIME,
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
] as const;
export const MAX_TEXTBOOK_PAGES = 500;
export const MAX_MATERIAL_PAGES = 100;
// 扫描页每页都要渲染加 OCR，内存与耗时随页数线性增长；单进程解析不能超过这个量。
export const MAX_OCR_PAGES = 60;
export const MAX_TEXTBOOK_PDF_BYTES = 50 * 1024 ** 2;
export const MAX_MATERIAL_PDF_BYTES = 30 * 1024 ** 2;
export const MAX_DOCX_BYTES = 20 * 1024 ** 2;
export function fileTooLarge(
  purpose:
    | "textbook"
    | "student_material"
    | "conversation_image"
    | "knowledge_source"
    | "question_bank_import",
  contentType: string,
  size: number,
): boolean {
  if (purpose === "textbook") return size >= MAX_TEXTBOOK_PDF_BYTES;
  if (purpose === "conversation_image")
    return size > MAX_SOURCE_IMAGE_BYTES;
  if (contentType === MARKDOWN_MIME) return size >= MAX_MARKDOWN_BYTES;
  if (purpose === "question_bank_import") {
    if (contentType === "application/pdf") return size > MAX_MATERIAL_PDF_BYTES;
    if (contentType === DOCX_MIME) return size > MAX_DOCX_BYTES;
    return size > MAX_SOURCE_IMAGE_BYTES;
  }
  if (purpose === "knowledge_source")
    return (
      size >=
      (contentType === "application/pdf"
        ? MAX_MATERIAL_PDF_BYTES
        : contentType.startsWith("image/")
          ? MAX_SOURCE_IMAGE_BYTES + 1
          : 10 * 1024 ** 2)
    );
  return (
    size >
    (contentType === "application/pdf"
      ? MAX_MATERIAL_PDF_BYTES
      : contentType === DOCX_MIME
        ? MAX_DOCX_BYTES
        : MAX_SOURCE_IMAGE_BYTES)
  );
}
