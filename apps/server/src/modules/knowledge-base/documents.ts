import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import { z } from "zod";
import { AppError } from "../../../../../packages/contracts/src/api.js";
import type { KnowledgeDocument } from "../../../../../packages/contracts/src/knowledge-base.js";

const nodes = new Set([
  "doc",
  "paragraph",
  "text",
  "heading",
  "bulletList",
  "orderedList",
  "listItem",
  "blockquote",
  "codeBlock",
  "hardBreak",
  "horizontalRule",
  "table",
  "tableRow",
  "tableHeader",
  "tableCell",
  "inlineMath",
  "blockMath",
  "knowledgeImage",
]);
const marks = new Set([
  "bold",
  "italic",
  "strike",
  "code",
  "underline",
  "link",
]);
const nodeInput = z
  .object({
    type: z.string(),
    text: z.string().optional(),
    attrs: z.record(z.string(), z.unknown()).optional(),
    marks: z
      .array(
        z
          .object({
            type: z.string(),
            attrs: z.record(z.string(), z.unknown()).optional(),
          })
          .strict(),
      )
      .max(12)
      .optional(),
    content: z.array(z.unknown()).optional(),
  })
  .strict();

export function readDocument(input: unknown) {
  const text: string[] = [];
  const files = new Set<string>();
  let count = 0;
  function invalid(): never {
    throw new AppError("VALIDATION", 422, "正文包含不支持的内容或超过大小限制");
  }
  function visit(raw: unknown, depth: number): KnowledgeDocument {
    if (++count > 2500 || depth > 24) invalid();
    const parsed = nodeInput.safeParse(raw);
    if (!parsed.success) return invalid();
    const node = parsed.data;
    if (!nodes.has(node.type) || (node.type === "doc") !== (depth === 0))
      invalid();
    if (node.text) text.push(node.text);
    let attrs: KnowledgeDocument["attrs"];
    switch (node.type) {
      case "heading":
        attrs = {
          level: z.number().int().min(1).max(6).parse(node.attrs?.level),
        };
        break;
      case "orderedList":
        attrs = {
          start: z
            .number()
            .int()
            .min(1)
            .max(9999)
            .parse(node.attrs?.start ?? 1),
        };
        break;
      case "tableCell":
      case "tableHeader":
        attrs = {
          colspan: z
            .number()
            .int()
            .min(1)
            .max(20)
            .parse(node.attrs?.colspan ?? 1),
          rowspan: z
            .number()
            .int()
            .min(1)
            .max(20)
            .parse(node.attrs?.rowspan ?? 1),
        };
        break;
      case "inlineMath":
      case "blockMath": {
        const latex = z.string().min(1).max(2000).parse(node.attrs?.latex);
        attrs = { latex };
        text.push(latex);
        break;
      }
      case "knowledgeImage": {
        const fileId = z.uuid().parse(node.attrs?.fileId);
        attrs = {
          fileId,
          alt: z
            .string()
            .max(120)
            .parse(node.attrs?.alt ?? ""),
        };
        files.add(fileId);
        break;
      }
    }
    const safeMarks = node.marks?.map((mark) => {
      if (!marks.has(mark.type)) return invalid();
      if (mark.type !== "link") return { type: mark.type };
      const href = z
        .string()
        .max(2048)
        .regex(/^https?:\/\//i)
        .parse(mark.attrs?.href);
      return { type: mark.type, attrs: { href } };
    });
    return {
      type: node.type,
      ...(node.text === undefined ? {} : { text: node.text }),
      ...(attrs ? { attrs } : {}),
      ...(safeMarks ? { marks: safeMarks } : {}),
      ...(node.content
        ? { content: node.content.map((child) => visit(child, depth + 1)) }
        : {}),
    };
  }
  if (Buffer.byteLength(JSON.stringify(input) ?? "") > 150_000) invalid();
  const document = visit(input, 0);
  return { document, text: text.join(" "), fileIds: [...files] };
}

export async function snapshotKnowledge(tx: PoolClient, itemId: string) {
  const {
    rows: [row],
  } = await tx.query(
    "SELECT title,summary,document,document_text FROM knowledge_items WHERE id=$1",
    [itemId],
  );
  const hash = createHash("sha256").update(JSON.stringify(row)).digest("hex");
  const {
    rows: [version],
  } = await tx.query<{ id: string }>(
    `INSERT INTO knowledge_item_versions(item_id,title,summary,document,document_text,content_hash)
     VALUES($1,$2,$3,$4,$5,$6) RETURNING id`,
    [itemId, row.title, row.summary, row.document, row.document_text, hash],
  );
  await tx.query(
    "UPDATE knowledge_items SET current_version_id=$2 WHERE id=$1",
    [itemId, version!.id],
  );
  return version!.id;
}
