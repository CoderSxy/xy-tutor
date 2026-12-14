import { inflateRawSync } from "node:zlib";
import mammoth from "mammoth";

export type ExtractedChunk = {
  pageIndex: number;
  text: string;
};

const MAX_CHUNK_CHARS = 3500;

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) =>
      String.fromCodePoint(parseInt(hex, 16)),
    );
}

/**
 * Lightweight zero-dependency ZIP entry reader for extracting `word/document.xml`
 * from a `.docx` Buffer so native Word OMML equations (`<m:oMath>`) are preserved.
 */
function readZipEntry(buffer: Buffer, targetName: string): Buffer | null {
  // Locate End of Central Directory (EOCD) signature 0x06054b50
  let eocd = -1;
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65558); i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return null;

  const totalEntries = buffer.readUInt16LE(eocd + 10);
  let offset = buffer.readUInt32LE(eocd + 16);

  for (let idx = 0; idx < totalEntries && offset + 46 <= buffer.length; idx++) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) break;
    const method = buffer.readUInt16LE(offset + 10);
    const compSize = buffer.readUInt32LE(offset + 20);
    const nameLen = buffer.readUInt16LE(offset + 28);
    const extraLen = buffer.readUInt16LE(offset + 30);
    const commentLen = buffer.readUInt16LE(offset + 32);
    const localHeaderOffset = buffer.readUInt32LE(offset + 42);
    const name = buffer.toString("utf8", offset + 46, offset + 46 + nameLen);

    if (name === targetName) {
      if (localHeaderOffset + 30 > buffer.length) return null;
      const localNameLen = buffer.readUInt16LE(localHeaderOffset + 26);
      const localExtraLen = buffer.readUInt16LE(localHeaderOffset + 28);
      const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
      const slice = buffer.subarray(dataStart, dataStart + compSize);
      if (method === 0) return slice;
      if (method === 8) return inflateRawSync(slice);
      return null;
    }
    offset += 46 + nameLen + extraLen + commentLen;
  }
  return null;
}

function extractTagInner(xml: string, tag: string): string {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`);
  const m = xml.match(re);
  return m ? m[1]! : "";
}

/**
 * Converts common Word OMML (`<m:oMath>`) XML nodes into clean LaTeX.
 */
export function ommlToLatex(xml: string): string {
  let out = xml;

  // Fractions: <m:f>...<m:num>...</m:num><m:den>...</m:den></m:f>
  for (let pass = 0; pass < 5; pass++) {
    const next = out.replace(/<m:f(?:\s[^>]*)?>([\s\S]*?)<\/m:f>/g, (_m, body: string) => {
      const num = ommlToLatex(extractTagInner(body, "m:num"));
      const den = ommlToLatex(extractTagInner(body, "m:den"));
      return `\\frac{${num}}{${den}}`;
    });
    if (next === out) break;
    out = next;
  }

  // Radicals: <m:rad>...<m:deg>...</m:deg><m:e>...</m:e></m:rad>
  for (let pass = 0; pass < 4; pass++) {
    const next = out.replace(/<m:rad(?:\s[^>]*)?>([\s\S]*?)<\/m:rad>/g, (_m, body: string) => {
      const deg = ommlToLatex(extractTagInner(body, "m:deg")).trim();
      const base = ommlToLatex(extractTagInner(body, "m:e"));
      return deg ? `\\sqrt[${deg}]{${base}}` : `\\sqrt{${base}}`;
    });
    if (next === out) break;
    out = next;
  }

  // Sub+Sup: <m:sSubSup>...<m:e>...</m:e><m:sub>...</m:sub><m:sup>...</m:sup></m:sSubSup>
  out = out.replace(/<m:sSubSup(?:\s[^>]*)?>([\s\S]*?)<\/m:sSubSup>/g, (_m, body: string) => {
    const base = ommlToLatex(extractTagInner(body, "m:e"));
    const sub = ommlToLatex(extractTagInner(body, "m:sub"));
    const sup = ommlToLatex(extractTagInner(body, "m:sup"));
    return `${base}_{${sub}}^{${sup}}`;
  });

  // Superscripts: <m:sSup>...<m:e>...</m:e><m:sup>...</m:sup></m:sSup>
  for (let pass = 0; pass < 4; pass++) {
    const next = out.replace(/<m:sSup(?:\s[^>]*)?>([\s\S]*?)<\/m:sSup>/g, (_m, body: string) => {
      const base = ommlToLatex(extractTagInner(body, "m:e"));
      const sup = ommlToLatex(extractTagInner(body, "m:sup"));
      return `${base}^{${sup}}`;
    });
    if (next === out) break;
    out = next;
  }

  // Subscripts: <m:sSub>...<m:e>...</m:e><m:sub>...</m:sub></m:sSub>
  for (let pass = 0; pass < 4; pass++) {
    const next = out.replace(/<m:sSub(?:\s[^>]*)?>([\s\S]*?)<\/m:sSub>/g, (_m, body: string) => {
      const base = ommlToLatex(extractTagInner(body, "m:e"));
      const sub = ommlToLatex(extractTagInner(body, "m:sub"));
      return `${base}_{${sub}}`;
    });
    if (next === out) break;
    out = next;
  }

  // Delimiters: <m:d>...<m:e>...</m:e></m:d>
  for (let pass = 0; pass < 4; pass++) {
    const next = out.replace(/<m:d(?:\s[^>]*)?>([\s\S]*?)<\/m:d>/g, (_m, body: string) => {
      const beg = body.match(/<m:begChr[^>]*m:val="([^"]*)"/)?.[1] ?? "(";
      const end = body.match(/<m:endChr[^>]*m:val="([^"]*)"/)?.[1] ?? ")";
      const inner = ommlToLatex(extractTagInner(body, "m:e"));
      return `${decodeXmlEntities(beg)}${inner}${decodeXmlEntities(end)}`;
    });
    if (next === out) break;
    out = next;
  }

  // Remaining math text nodes <m:t>...</m:t>
  out = out.replace(/<m:t(?:\s[^>]*)?>([\s\S]*?)<\/m:t>/g, (_m, t: string) =>
    decodeXmlEntities(t),
  );
  // Strip remaining XML tags
  out = out.replace(/<[^>]+>/g, "");
  return decodeXmlEntities(out).replace(/\s+/g, " ").trim();
}

function extractXmlParagraphs(docXml: string): string[] {
  const paragraphs: string[] = [];
  const pRe = /<w:p(?:\s[^>]*)?>([\s\S]*?)<\/w:p>/g;
  let match: RegExpExecArray | null;
  while ((match = pRe.exec(docXml)) !== null) {
    let pXml = match[1]!;
    // Convert OMML math blocks first so they become inline $...$
    pXml = pXml.replace(
      /<m:oMath(?:\s[^>]*)?>([\s\S]*?)<\/m:oMath>/g,
      (_m, mathBody: string) => {
        const latex = ommlToLatex(mathBody);
        return latex ? ` $${latex}$ ` : "";
      },
    );
    // Mark embedded drawings/OLE images so figures aren't silently lost
    pXml = pXml.replace(/<w:drawing[\s\S]*?<\/w:drawing>/g, " 【含配图】 ");
    // Preserve tabs and breaks
    pXml = pXml.replace(/<w:tab\s*\/>/g, " ");
    pXml = pXml.replace(/<w:br(?:\s[^>]*)?\/>/g, "\n");
    // Extract text runs
    const text = pXml
      .replace(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g, (_m, t: string) =>
        decodeXmlEntities(t),
      )
      .replace(/<[^>]+>/g, "");
    const cleaned = decodeXmlEntities(text)
      .replace(/[ \t]{2,}/g, " ")
      .replace(/\s+\n/g, "\n")
      .trim();
    if (cleaned) paragraphs.push(cleaned);
  }
  return paragraphs;
}

export async function extractDocxChunks(
  buffer: Buffer,
): Promise<ExtractedChunk[]> {
  let paragraphs: string[] = [];

  // Prefer direct XML extraction when OMML math is present (mammoth drops <m:oMath>).
  try {
    const docXmlBuf = readZipEntry(buffer, "word/document.xml");
    if (docXmlBuf) {
      const docXml = docXmlBuf.toString("utf8");
      if (docXml.includes("<m:oMath") || docXml.includes("<w:drawing")) {
        paragraphs = extractXmlParagraphs(docXml);
      }
    }
  } catch {
    /* Fall back to mammoth below. */
  }

  if (!paragraphs.length) {
    const result = await mammoth.extractRawText({ buffer });
    const raw = (result.value ?? "")
      .replace(/\r\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    if (!raw) return [];
    paragraphs = raw
      .split(/\n+/)
      .map((p) => p.trim())
      .filter(Boolean);
  }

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

/**
 * Returns true when a split fragment is only an exam banner or section header
 * (e.g. "第十七章因式分解综合检测卷 建议用时：90分钟 满分：120分 一、选择题(本大题共10小题…)")
 * rather than an actual question.
 */
export function isExamHeaderOnly(text: string): boolean {
  const t = text.replace(/\s+/g, " ").trim();
  if (!t || t.length < 4) return true;

  // Contains a numbered question + choices or question prompt -> real question
  if (/(?:^|\s)\d+\s*[.、．)）]\s*[^\s]/.test(t) && t.length >= 16) {
    return false;
  }

  const headerSignals = [
    /(?:综合检测卷|单元测试卷|综合测试卷|同步练习|同步测试|期中|期末|月考|专题训练)/,
    /(?:建议用时|考试时间|满分\s*[:：]?\s*\d+|总分\s*[:：]?\s*\d+)/,
    /(?:学校\s*班级\s*姓名|姓名\s*班级\s*学号)/,
    /^[一二三四五六七八九十]+[、.．]\s*(?:选择题|填空题|解答题|计算题|综合题|应用题|判断题)/,
    /本大题共\s*\d+\s*小题/,
    /^【(?:题干|学生原答|红笔订正\/批注)】/,
  ];

  const matched = headerSignals.some((re) => re.test(t));
  if (!matched) return false;

  // If it's short or has no actual question mark / equals / solve verb, it's just a header.
  const hasQuestionCue = /[？?]|求|计算|解方程|分解因式|已知|下列|如图/.test(t);
  return !hasQuestionCue || t.length <= 120;
}

export function fallbackSplitQuestions(
  text: string,
): { stem: string; referenceAnswer: string }[] {
  const normalized = text.replace(/\r\n/g, "\n").trim();
  if (!normalized) return [];
  // Match common Chinese/Arabic question numbering at line starts: "1.", "1、", "1)", "第1题"
  const parts = normalized
    .split(/(?=(?:^|\n)[ \t]*(?:#{1,6}[ \t]+)?(?:第\s*\d+\s*题|\d+\s*[.、．)）]))/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 4 && !isExamHeaderOnly(s));
  if (parts.length >= 1) {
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
  return isExamHeaderOnly(normalized)
    ? []
    : [{ stem: normalized.slice(0, 3500), referenceAnswer: "" }];
}
