import { lazy, Suspense } from "react";
import { useParams } from "react-router-dom";
import type { KnowledgeItemDTO } from "../../../../packages/contracts/src/knowledge-base.js";
import { StatusPanel } from "../components/StatusPanel";
import { Markdown } from "../components/Markdown";
import { useRemote } from "../lib/useRemote";

const RichDocument = lazy(
  () => import("../features/knowledge-base/RichDocument"),
);

export function KnowledgeArticle() {
  const { id } = useParams();
  const entry = useRemote<KnowledgeItemDTO>(
    id ? `/api/knowledge/items/${id}` : null,
  );
  if (entry.loading)
    return <StatusPanel state="loading" title="正在读取知识点" />;
  if (!entry.data)
    return (
      <StatusPanel
        state="error"
        title={entry.error || "知识点不可用"}
        onRetry={entry.reload}
      />
    );
  return (
    <article className="panel form-stack">
      <h1>{entry.data.title}</h1>
      <Markdown>{entry.data.summary}</Markdown>
      {entry.data.document && (
        <Suspense fallback={<p role="status">正在加载正文</p>}>
          <RichDocument document={entry.data.document} />
        </Suspense>
      )}
    </article>
  );
}
