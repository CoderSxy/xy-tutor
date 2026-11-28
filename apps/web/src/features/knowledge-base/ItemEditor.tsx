import { lazy, Suspense, useState } from "react";
import type {
  KnowledgeDocument,
  KnowledgeItemDTO,
} from "../../../../../packages/contracts/src/knowledge-base.js";
import { Button } from "../../components/ui/button";
import { Field, Input, Textarea } from "../../components/ui/field";

const RichDocument = lazy(() => import("./RichDocument"));

export type KnowledgeEditorPatch = {
  title: string;
  summary: string;
  document?: KnowledgeDocument;
};

export function KnowledgeItemEditor({
  item,
  saveLabel = "保存修改",
  suffix = "",
  onSave,
  onCancel,
}: {
  item: Pick<KnowledgeItemDTO, "title" | "summary" | "document">;
  saveLabel?: string;
  suffix?: string;
  onSave: (patch: KnowledgeEditorPatch) => Promise<void>;
  onCancel?: () => void;
}) {
  const [title, setTitle] = useState(item.title);
  const [summary, setSummary] = useState(item.summary);
  const [document, setDocument] = useState(item.document ?? undefined);
  const [busy, setBusy] = useState(false);
  return (
    <div className="form-stack">
      <Field label={`标题${suffix}`}>
        <Input value={title} onChange={(e) => setTitle(e.target.value)} />
      </Field>
      <Field label={`总结${suffix}`}>
        <Textarea
          value={summary}
          onChange={(e) => setSummary(e.target.value)}
        />
      </Field>
      <Suspense fallback={<p role="status">正在加载正文编辑器</p>}>
        <RichDocument document={item.document} onChange={setDocument} />
      </Suspense>
      <div className="form-actions">
        <Button
          disabled={busy || !title.trim() || !summary.trim()}
          onClick={() => {
            setBusy(true);
            void onSave({
              title: title.trim(),
              summary: summary.trim(),
              document,
            }).finally(() => setBusy(false));
          }}
        >
          {saveLabel}
        </Button>
        {onCancel && (
          <Button variant="ghost" disabled={busy} onClick={onCancel}>
            取消编辑
          </Button>
        )}
      </div>
    </div>
  );
}
