import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import type { KnowledgeItemDTO } from "../../../../../packages/contracts/src/knowledge-base.js";
import type {
  KnowledgeAiStatus,
  KnowledgeReviewEvent,
  KnowledgeReviewRun,
} from "../../../../../packages/contracts/src/knowledge-review.js";
import { Button } from "../../components/ui/button";
import { StatusPanel } from "../../components/StatusPanel";
import { api, jsonBody, errorMessage } from "../../lib/api";
import { useRemote } from "../../lib/useRemote";

export const aiLabels: Record<KnowledgeAiStatus, string> = {
  unreviewed: "未审",
  queued: "排队中",
  running: "审核中",
  pass: "通过",
  fail: "未通过",
  needs_human: "需人工核对",
  repair_pending: "修复待重审",
  repair_ready: "修复稿已通过",
  stale: "结果已过期",
  error: "执行失败",
};

export const reviewApi = "/api/admin/knowledge";
export const reviewPage = "/admin/knowledge/review-runs";

export function useStartKnowledgeReview(onChange: () => void) {
  const [runId, setRunId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inFlight = useRef(false);
  const request = useRef<{ scope: string; key: string }>(null);
  async function start(
    scope: { batchId: string } | { itemIds: string[] } | { itemId: string },
  ) {
    if (inFlight.current) return;
    inFlight.current = true;
    const scopeKey = JSON.stringify(scope);
    if (request.current?.scope !== scopeKey)
      request.current = { scope: scopeKey, key: crypto.randomUUID() };
    setError("");
    setBusy(true);
    try {
      const single = "itemId" in scope;
      const result = await api<KnowledgeReviewRun>(
        single
          ? `${reviewApi}/items/${scope.itemId}/ai-review`
          : reviewApi + "/ai-reviews",
        {
          method: "POST",
          ...jsonBody({
            ...(single ? {} : scope),
            requestKey: request.current.key,
          }),
        },
      );
      setRunId(result.id);
      request.current = null;
      onChange();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  return { runId, busy, error, start };
}

export function ReviewLaunchFeedback({
  runId,
  error,
}: {
  runId: string;
  error: string;
}) {
  return (
    <>
      {runId && (
        <Link className="text-link" to={`${reviewPage}/${runId}`}>
          查看本次审核进度
        </Link>
      )}
      {error && (
        <p role="alert" className="error-text">
          {error}
        </p>
      )}
    </>
  );
}

export const reviewInProgress = (status?: string) =>
  ["queued", "running", "pausing", "repair_pending"].includes(status ?? "");

export function useReviewPolling(
  items: KnowledgeItemDTO[] | undefined,
  reload: () => void,
) {
  useEffect(() => {
    if (!items?.some((item) => reviewInProgress(item.aiStatus))) return;
    const timer = window.setInterval(reload, 2500);
    return () => window.clearInterval(timer);
  }, [items, reload]);
}

const phaseLabels: Record<KnowledgeReviewEvent["phase"], string> = {
  review: "初审",
  repair: "修复",
  recheck: "修复后重审",
  adopt: "人工采纳修复",
  error: "执行失败",
  invalidate: "内容变更",
};

export function ReviewHistory({
  itemId,
  enabled,
  runId,
  onChange,
}: {
  itemId: string;
  enabled: boolean;
  runId?: string;
  onChange: () => void;
}) {
  const history = useRemote<KnowledgeReviewEvent[]>(
    enabled
      ? `${reviewApi}/items/${itemId}/ai-reviews${runId ? `?runId=${runId}` : ""}`
      : null,
  );
  const [error, setError] = useState("");
  const [adopting, setAdopting] = useState(false);
  async function adopt(id: string) {
    setError("");
    setAdopting(true);
    try {
      await api(`${reviewApi}/ai-repairs/${id}/adopt`, { method: "POST" });
      history.reload();
      onChange();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setAdopting(false);
    }
  }

  if (!enabled) return null;
  if (history.loading && !history.data)
    return <p role="status">正在读取审核记录</p>;
  if (history.error)
    return (
      <StatusPanel
        state="error"
        title={history.error}
        onRetry={history.reload}
      />
    );
  const events = history.data ?? [];
  if (!events.length) return <p className="muted">暂无审核记录</p>;
  return (
    <div className="form-stack">
      {error && <p role="alert">{error}</p>}
      {events.map((event) => (
        <article key={event.id}>
          <strong>
            {phaseLabels[event.phase]}
            {event.phase !== "adopt" && ` · ${aiLabels[event.status]}`}
          </strong>
          <p className="muted">
            {new Date(event.createdAt).toLocaleString()}{" "}
            {event.model && ` · ${event.model}`} · {event.ruleVersion}
          </p>
          {event.issues.length > 0 && (
            <ul>
              {event.issues.map((issue, index) => (
                <li key={index}>{issue.detail}</li>
              ))}
            </ul>
          )}
          {event.phase === "repair" && event.before && event.after && (
            <div className="form-stack">
              <div>
                <strong>修复前</strong>
                <p>{event.before.title}</p>
                <p>{event.before.summary}</p>
              </div>
              <div>
                <strong>修复后</strong>
                <p>{event.after.title}</p>
                <p>{event.after.summary}</p>
              </div>
              {!event.adopted &&
                events.some(
                  (entry) =>
                    entry.runId === event.runId &&
                    entry.itemId === event.itemId &&
                    entry.phase === "recheck" &&
                    entry.status === "pass",
                ) && (
                  <div>
                    <Button
                      variant="outline"
                      disabled={adopting}
                      onClick={() => void adopt(event.id)}
                    >
                      采纳为待审核内容
                    </Button>
                  </div>
                )}
            </div>
          )}
        </article>
      ))}
    </div>
  );
}

export function ItemAiReview({
  item,
  onChange,
}: {
  item: KnowledgeItemDTO;
  onChange: () => void;
}) {
  const [open, setOpen] = useState(false);
  const review = useStartKnowledgeReview(onChange);
  const status = item.aiStatus ?? "unreviewed";
  const eligible =
    item.status === "pending_review" || item.status === "published";
  return (
    <div className="form-stack">
      <div className="row-actions">
        <span className="badge">AI {aiLabels[status]}</span>
        {eligible && (
          <Button
            variant="outline"
            disabled={review.busy || reviewInProgress(status)}
            onClick={() => void review.start({ itemId: item.id })}
          >
            {status === "unreviewed" ? "AI 审核" : "AI 重审"}
          </Button>
        )}
        <Button
          variant="ghost"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          审核记录
        </Button>
      </div>
      {!!item.aiIssueSummary && (
        <p className="muted" title={item.aiIssueSummary}>
          {item.aiIssueSummary}
        </p>
      )}
      <ReviewLaunchFeedback runId={review.runId} error={review.error} />
      <ReviewHistory
        key={`${item.aiRunId}:${status}`}
        itemId={item.id}
        enabled={open}
        onChange={onChange}
      />
    </div>
  );
}
