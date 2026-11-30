import mammoth from "mammoth";

export type ExtractedChunk = {
  pageIndex: number;
  text: string;
};

const MAX_CHUNK_CHARS = 3500;

export async function extractDocxChunks(
  buffer: Buffer,
): Promise<ExtractedChunk[]> {
  const result = await mammoth.extractRawText({ buffer });
  const raw = (result.value ?? "")
    .replace(/\r\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (!raw) return [];

  const paragraphs = raw.split(/\n+/).map((p) => p.trim()).filter(Boolean);
  const chunks: ExtractedChunk[] = [];
  let current = "";
  for (const para of paragraphs) {
    if (current && current.length + para.length + 1 > MAX_CHUNK_CHARS) {
      chunks.push({ pageIndex: chunks.length + 1, text: current });
      current = "";
    }
    current += (current ? "\n" : "") + para;
  }
  if (current) chunks.push({ pageIndex: chunks.length + 1, text: current });
  return chunks;
}

export function fallbackSplitQuestions(
  text: string,
): { stem: string; referenceAnswer: string }[] {
  const normalized = text.replace(/\r\n/g, "\n").trim();
  if (!normalized) return [];
  // Match common Chinese/Arabic question numbering at line starts: "1.", "1、", "1)", "第1题"
  const parts = normalized
    .split(/(?=(?:^|\n)\s*(?:第\s*\d+\s*题|\d+\s*[.、．)）]))/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 4);
  if (parts.length >= 2) {
    return parts.map((part) => {
      const answerMatch = part.match(
        /(?:参考答案|答案|解)\s*[:：]\s*([\s\S]+)$/,
      );
      if (answerMatch) {
        const stem = part.slice(0, answerMatch.index).trim();
        return {
          stem: stem || part,
          referenceAnswer: answerMatch[1]!.trim(),
        };
      }
      return { stem: part, referenceAnswer: "" };
    });
  }
  return [{ stem: normalized.slice(0, 3500), referenceAnswer: "" }];
}
