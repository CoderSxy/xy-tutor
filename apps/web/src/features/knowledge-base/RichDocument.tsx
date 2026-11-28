import { useState } from "react";
import {
  EditorContent,
  Node,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  useEditor,
  type NodeViewProps,
} from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { TableKit } from "@tiptap/extension-table";
import katex from "katex";
import type { KnowledgeDocument } from "../../../../../packages/contracts/src/knowledge-base.js";
import { Button } from "../../components/ui/button";
import { Field, Input } from "../../components/ui/field";
import { useRemote } from "../../lib/useRemote";
import { UploadInput } from "../uploads/UploadInput";
import "./document.css";

function Formula({ node }: NodeViewProps) {
  const latex = String(node.attrs.latex);
  return (
    <NodeViewWrapper
      as={node.isInline ? "span" : "div"}
      className="knowledge-formula"
      dangerouslySetInnerHTML={{
        __html: katex.renderToString(latex, {
          trust: false,
          throwOnError: false,
          displayMode: !node.isInline,
        }),
      }}
    />
  );
}

const formulaNode = (inline: boolean) =>
  Node.create({
    name: inline ? "inlineMath" : "blockMath",
    inline,
    group: inline ? "inline" : "block",
    atom: true,
    addAttributes: () => ({ latex: { default: "" } }),
    renderHTML: ({ node }) => [
      inline ? "span" : "div",
      {},
      String(node.attrs.latex),
    ],
    addNodeView: () =>
      ReactNodeViewRenderer(Formula, { as: inline ? "span" : "div" }),
  });

function KnowledgeImage({ node }: NodeViewProps) {
  const image = useRemote<{ url: string }>(
    `/api/files/${node.attrs.fileId}/download`,
  );
  const alt = String(node.attrs.alt ?? "");
  return (
    <NodeViewWrapper>
      {image.data ? (
        <img src={image.data.url} alt={alt} />
      ) : (
        <p role="status">{image.error ? "图片暂不可用" : "正在读取图片"}</p>
      )}
    </NodeViewWrapper>
  );
}

const extensions = [
  StarterKit.configure({
    link: { openOnClick: false, defaultProtocol: "https" },
  }),
  TableKit,
  formulaNode(true),
  formulaNode(false),
  Node.create({
    name: "knowledgeImage",
    group: "block",
    atom: true,
    addAttributes: () => ({ fileId: { default: null }, alt: { default: "" } }),
    renderHTML: ({ node }) => ["div", {}, String(node.attrs.alt ?? "")],
    addNodeView: () => ReactNodeViewRenderer(KnowledgeImage),
  }),
];

export default function RichDocument({
  document,
  onChange,
}: {
  document?: KnowledgeDocument | null;
  onChange?: (document: KnowledgeDocument) => void;
}) {
  const [latex, setLatex] = useState("");
  const [showFormula, setShowFormula] = useState(false);
  const [showUpload, setShowUpload] = useState(false);
  const [alt, setAlt] = useState("");
  const [preview, setPreview] = useState(false);
  const editor = useEditor({
    extensions,
    content: document ?? { type: "doc", content: [{ type: "paragraph" }] },
    editable: !!onChange,
    editorProps: { attributes: { "aria-label": "知识点正文" } },
    onUpdate: ({ editor }) => onChange?.(editor.getJSON() as KnowledgeDocument),
  });

  if (!editor) return null;
  return (
    <div className="knowledge-document">
      {onChange && (
        <div className="form-actions" role="group" aria-label="正文工具">
          {!preview && (
            <>
              <Button
                type="button"
                variant="outline"
                onClick={() =>
                  editor.chain().focus().toggleHeading({ level: 2 }).run()
                }
              >
                小标题
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => editor.chain().focus().toggleBold().run()}
              >
                加粗
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => editor.chain().focus().toggleBulletList().run()}
              >
                列表
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() =>
                  editor
                    .chain()
                    .focus()
                    .insertTable({ rows: 2, cols: 2, withHeaderRow: true })
                    .run()
                }
              >
                插入表格
              </Button>
              <Button
                type="button"
                variant="outline"
                aria-expanded={showFormula}
                onClick={() => setShowFormula(!showFormula)}
              >
                插入公式
              </Button>
              <Button
                type="button"
                variant="outline"
                aria-expanded={showUpload}
                onClick={() => setShowUpload(!showUpload)}
              >
                插入图片
              </Button>
            </>
          )}
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              editor.setEditable(preview, false);
              setPreview(!preview);
            }}
          >
            {preview ? "继续编辑" : "预览正文"}
          </Button>
        </div>
      )}
      {onChange && !preview && showFormula && (
        <div className="form-stack">
          <Field label="公式 LaTeX">
            <Input
              value={latex}
              maxLength={2000}
              onChange={(event) => setLatex(event.target.value)}
            />
          </Field>
          <Button
            type="button"
            disabled={!latex.trim()}
            onClick={() => {
              editor
                .chain()
                .focus()
                .insertContent({
                  type: "blockMath",
                  attrs: { latex: latex.trim() },
                })
                .run();
              setLatex("");
              setShowFormula(false);
            }}
          >
            添加公式
          </Button>
        </div>
      )}
      {onChange && !preview && showUpload && (
        <div className="form-stack">
          <Field label="图片说明">
            <Input
              value={alt}
              maxLength={120}
              onChange={(event) => setAlt(event.target.value)}
            />
          </Field>
          <UploadInput
            purpose="knowledge_source"
            imagesOnly
            onUploaded={async (fileId) => {
              editor
                .chain()
                .focus()
                .insertContent({
                  type: "knowledgeImage",
                  attrs: { fileId, alt },
                })
                .run();
              setAlt("");
              setShowUpload(false);
            }}
          />
        </div>
      )}
      <EditorContent editor={editor} className="knowledge-document-content" />
    </div>
  );
}
