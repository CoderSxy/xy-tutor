/**
 * Detects whether text extracted directly from a PDF page is empty or corrupted
 * (for example, Chinese exam PDFs exported from Word + MathType / WPS Equation Editor
 * where math operators and formulas map to Private Use Area glyphs, replacement chars,
 * or repeated tofu boxes `□□`).
 */
export function hasCorruptedPdfText(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return true;

  const garbledMatches =
    trimmed.match(
      /[\uFFFD\uE000-\uF8FF\u0000-\u0008\u000B\u000C\u000E-\u001F]/g,
    ) ?? [];
  if (garbledMatches.length >= 3) return true;

  // Repeated empty boxes (□□) inside extracted text almost always indicate missing ToUnicode CMap for formulas.
  const boxClusters = trimmed.match(/[\u25A1\u25AF]{2,}/g) ?? [];
  if (boxClusters.length >= 2) return true;

  const nonWs = trimmed.replace(/\s+/g, "").length;
  if (nonWs > 0 && garbledMatches.length / nonWs >= 0.02) return true;

  return false;
}
