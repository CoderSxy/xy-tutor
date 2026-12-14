import {
  ItemAiReview,
  ReviewLaunchFeedback,
  reviewPage,
  useReviewPolling,
  useStartKnowledgeReview,
} from "../../features/knowledge-base/AiReviewControls";
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import type { KnowledgeItemDTO } from "../../../../../packages/contracts/src/knowledge-base.js";
import { useAuth } from "../../lib/auth";
import { api, jsonBody, errorMessage } from "../../lib/api";
import { Button } from "../../components/ui/button";
import { Field, Textarea } from "../../components/ui/field";
import { StatusPanel } from "../../components/StatusPanel";
import {
  useKnowledgeBatch,
  useKnowledgeItems,
} from "../../features/knowledge-base/api";
import {
  KnowledgeItemEditor,
  type KnowledgeEditorPatch,
} from "../../features/knowledge-base/ItemEditor";
import {
  knowledgeStatus,
  knowledgeRunStatus,
  knowledgeParseError,
  REPARSE_SUBMITTED,
} from "../../features/knowledge-base/status";

const pendingPageSize = 30;
const maxSelected = 100;

export function KnowledgeReview() {
  const { batchId } = useParams();
  return <KnowledgeReviewBatch key={batchId} batchId={batchId} />;
}

function KnowledgeReviewBatch({ batchId }: { batchId?: string }) {
  const a = useAuth();
  const [offset, setOffset] = useState(0);
  const batch = useKnowledgeBatch(batchId);
  const items = useKnowledgeItems({
    batchId,
    status: "pending_review",
    limit: pendingPageSize,
    offset,
  });
  const review = useStartKnowledgeReview(items.reload);
  useReviewPolling(items.data?.items, items.reload);
  const publishedItems = useKnowledgeItems({
    batchId,
    status: "published",
    limit: 100,
  });
  const [selection, setSelection] = useState<Record<string, string | null>>({});
  const selected = Object.keys(selection);
  const [publicationNote, setPublicationNote] = useState("");
  const [reparsePrompt, setReparsePrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");

  const runStatus = batch.data?.latestRun?.status;
  useEffect(() => {
    if (runStatus === "queued" || runStatus === "processing") {
      const timer = setInterval(() => {
        batch.reload();
        items.reload();
        publishedItems.reload();
      }, 2500);
      return () => clearInterval(timer);
    }
  }, [runStatus, batch.reload, items.reload, publishedItems.reload]);
  useEffect(() => {
    if (
      items.isCurrent &&
      items.data &&
      offset > 0 &&
      offset >= items.data.total
    )
      setOffset(
        Math.max(0, Math.ceil(items.data.total / pendingPageSize) - 1) *
          pendingPageSize,
      );
  }, [items.isCurrent, items.data, offset]);

  if (a.session?.actor.role !== "admin")
    return <StatusPanel state="error" title="需要管理员权限" />;
  if (batch.loading && !batch.data)
    return <StatusPanel state="loading" title="正在读取解析批次" />;
  if (batch.error || !batch.data)
    return (
      <StatusPanel
        state="error"
        title={batch.error || "解析批次不存在"}
        onRetry={batch.reload}
      />
    );

  const batchData = batch.data;
  const run = batchData.latestRun;
  const publishedTitle = new Map(
    (publishedItems.data?.items ?? []).map((item) => [item.id, item.title]),
  );
  const pending = items.isCurrent ? (items.data?.items ?? []) : [];
  const passes = pending.filter(
    (item) => item.aiStatus === "pass" && item.aiRunId,
  );
  const toggle = (id: string) => {
    setPublicationNote("");
    setSelection((current) => {
      const next = { ...current };
      if (id in next) delete next[id];
      else if (Object.keys(next).length < maxSelected) next[id] = null;
      return next;
    });
  };

  const saveItem = async (
    item: KnowledgeItemDTO,
    patch: KnowledgeEditorPatch,
  ) => {
    setError("");
    try {
      await api(`/api/admin/knowledge/items/${item.id}`, {
        method: "PATCH",
        ...jsonBody(patch),
      });
      setStatus("知识点已保存");
      items.reload();
      publishedItems.reload();
      batch.reload();
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const publish = async () => {
    if (!selected.length) return;
    setBusy(true);
    setError("");
    try {
      const expectedAiPass = Object.fromEntries(
        Object.entries(selection).filter(([, runId]) => runId !== null),
      );
      const published = await api<KnowledgeItemDTO[]>(
        "/api/admin/knowledge/items/publish",
        {
          method: "POST",
          ...jsonBody({
            ids: selected,
            ...(Object.keys(expectedAiPass).length ? { expectedAiPass } : {}),
            ...(publicationNote.trim() ? { note: publicationNote.trim() } : {}),
          }),
        },
      );
      setSelection({});
      setPublicationNote("");
      setStatus(`已发布 ${published.length} 个知识点`);
      items.reload();
      publishedItems.reload();
      batch.reload();
    } catch (e) {
      setError(errorMessage(e));
      items.reload();
    } finally {
      setBusy(false);
    }
  };

  const discard = async () => {
    if (!selected.length) return;
    setBusy(true);
    setError("");
    try {
      await api("/api/admin/knowledge/items/discard", {
        method: "POST",
        ...jsonBody({ ids: selected }),
      });
      setStatus(`已丢弃 ${selected.length} 个知识点`);
      setSelection({});
      setPublicationNote("");
      items.reload();
      publishedItems.reload();
      batch.reload();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const submitReparse = async () => {
    if (!reparsePrompt.trim()) return;
    setBusy(true);
    setError("");
    try {
      await api(`/api/admin/knowledge/batches/${batchId}/reparse`, {
        method: "POST",
        ...jsonBody({ extraPrompt: reparsePrompt.trim() }),
      });
      setReparsePrompt("");
      setStatus(REPARSE_SUBMITTED);
      batch.reload();
      items.reload();
      publishedItems.reload();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="section-head">
        <div className="page-heading">
          <h1>检查知识点</h1>
          <p>逐条修改标题与总结后确认发布；未确认的内容不会展示给学生。</p>
        </div>
        <Button asChild variant="outline">
          <Link to="/admin/knowledge">返回知识点列表</Link>
        </Button>
      </div>
      {error && (
        <p role="alert" className="error-text">
          {error}
        </p>
      )}
      {status && <p role="status">{status}</p>}
      <div className="section-head">
        <span className="badge">
          {run ? knowledgeRunStatus[run.status] : "等待解析"} · 待确认{" "}
          {batchData.pendingCount} · 已发布 {batchData.publishedCount}
        </span>
      </div>
      {run?.notice && <p className="notice">{run.notice}</p>}
      {run?.status === "failed" && (
        <p className="notice error-text" role="alert">
          {knowledgeParseError(run.errorCode)}
        </p>
      )}
      {(run?.status === "queued" || run?.status === "processing") && (
        <StatusPanel state="queued" title="正在解析知识点">
          解析完成后条目会出现在下方，确认发布前不会对学生可见。
        </StatusPanel>
      )}
      {batchData.textContent && (
        <section className="panel">
          <p className="muted text-small">资料文本</p>
          <p>{batchData.textContent}</p>
        </section>
      )}
      {batchData.files.length > 0 && (
        <section className="panel">
          <p className="muted text-small">资料文件</p>
          <p>{batchData.files.map((file) => file.name).join("、")}</p>
        </section>
      )}
      <section className="panel section-spacer">
        <div className="section-head">
          <h2>待确认知识点</h2>
          <div className="row-actions">
            <Button
              disabled={!selected.length || busy}
              onClick={() => void publish()}
            >
              确认发布所选
            </Button>
            <Button
              variant="danger"
              disabled={!selected.length || busy}
              onClick={() => void discard()}
            >
              丢弃所选
            </Button>
          </div>
        </div>
        {selected.length > 0 && (
          <Field label="人工发布备注（选填）">
            <Textarea
              value={publicationNote}
              maxLength={600}
              onChange={(event) => setPublicationNote(event.target.value)}
            />
          </Field>
        )}
        <div className="form-actions">
          <Button
            variant="outline"
            disabled={!batchId || !batchData.pendingCount || review.busy}
            onClick={() => batchId && void review.start({ batchId })}
          >
            AI 批量审核
          </Button>
          <Button
            variant="outline"
            disabled={!selected.length || review.busy}
            onClick={() => void review.start({ itemIds: selected })}
          >
            AI 审核所选
          </Button>
          <Button
            variant="outline"
            disabled={
              !passes.length ||
              items.loading ||
              busy ||
              selected.length +
                passes.filter((item) => !(item.id in selection)).length >
                maxSelected
            }
            onClick={() => {
              setPublicationNote("");
              setSelection({
                ...selection,
                ...Object.fromEntries(
                  passes.map((item) => [item.id, item.aiRunId!]),
                ),
              });
            }}
          >
            选择本页 AI 通过项
          </Button>
          {selected.length > 0 && (
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() => {
                setSelection({});
                setPublicationNote("");
              }}
            >
              清空选择（{selected.length}）
            </Button>
          )}
          <Link className="text-link" to={reviewPage}>
            AI 批量审核记录
          </Link>
        </div>
        <ReviewLaunchFeedback runId={review.runId} error={review.error} />
        {items.loading && !items.isCurrent ? (
          <StatusPanel state="loading" title="正在读取知识点" />
        ) : items.error ? (
          <StatusPanel
            state="error"
            title={items.error}
            onRetry={items.reload}
          />
        ) : pending.length ? (
          pending.map((item, index) => (
            <div className="list-row knowledge-item-row" key={item.id}>
              <label className="checkline">
                <input
                  type="checkbox"
                  checked={item.id in selection}
                  disabled={
                    busy ||
                    (selected.length >= maxSelected && !(item.id in selection))
                  }
                  onChange={() => toggle(item.id)}
                  aria-label={`选择 ${item.title}`}
                />
                选择此知识点
              </label>
              <span className="badge">{knowledgeStatus[item.status]}</span>
              <ItemAiReview item={item} onChange={items.reload} />
              {item.replacesItemId ? (
                <p className="muted text-small">
                  确认后将更新「
                  {publishedTitle.get(item.replacesItemId) ?? "已发布知识点"}
                  」，不另外新增。
                </p>
              ) : batchData.publishedCount > 0 ? (
                <p className="muted text-small">
                  确认后将新增一条，已发布的知识点会保留。
                </p>
              ) : null}
              <div className="grow">
                <KnowledgeItemEditor
                  key={item.updatedAt}
                  item={item}
                  suffix={` ${index + 1}`}
                  onSave={(patch) => saveItem(item, patch)}
                />
              </div>
            </div>
          ))
        ) : (
          <StatusPanel title="没有待确认的知识点">
            {run?.status === "failed"
              ? "修正资料或补充要求后重新解析。"
              : "解析完成或已全部确认，可返回列表查看已发布内容。"}
          </StatusPanel>
        )}
        {(offset > 0 || (items.data?.total ?? 0) > pendingPageSize) && (
          <div className="form-actions">
            <Button
              variant="outline"
              disabled={items.loading || !offset}
              onClick={() => setOffset(offset - pendingPageSize)}
            >
              上一页待确认
            </Button>
            <Button
              variant="outline"
              disabled={
                items.loading ||
                offset + pendingPageSize >= (items.data?.total ?? 0)
              }
              onClick={() => setOffset(offset + pendingPageSize)}
            >
              下一页待确认
            </Button>
          </div>
        )}
      </section>
      <section className="panel section-spacer">
        <Field
          label="补充解析要求"
          hint="重新解析会带上原始资料。标明了原标题的条目，确认后就地更新那一条；没有对应到来源的，确认后会新增，已发布内容仍保留。"
        >
          <Textarea
            value={reparsePrompt}
            onChange={(e) => setReparsePrompt(e.target.value)}
            placeholder="例如：把通分步骤拆得更细"
          />
        </Field>
        <div className="form-actions">
          <Button
            disabled={!reparsePrompt.trim() || busy}
            onClick={() => void submitReparse()}
          >
            提交再解析
          </Button>
        </div>
      </section>
    </>
  );
}
