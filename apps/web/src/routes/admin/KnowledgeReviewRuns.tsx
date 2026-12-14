import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import type {
  KnowledgeAiStatus,
  KnowledgeReviewRun,
} from "../../../../../packages/contracts/src/knowledge-review.js";
import { Button } from "../../components/ui/button";
import { StatusPanel } from "../../components/StatusPanel";
import {
  aiLabels,
  ReviewHistory,
  reviewApi,
  reviewInProgress,
  reviewPage,
} from "../../features/knowledge-base/AiReviewControls";
import { api, errorMessage, jsonBody } from "../../lib/api";
import { useRemote } from "../../lib/useRemote";

type RunDetail = KnowledgeReviewRun & {
  targets: { itemId: string; title: string; status: KnowledgeAiStatus }[];
};
const labels: Record<KnowledgeReviewRun["status"], string> = {
  queued: "排队中",
  running: "审核中",
  pausing: "暂停中",
  paused: "已暂停",
  completed: "已完成",
  cancelled: "已终止",
  failed: "失败",
};
function targetLabel(
  status: KnowledgeAiStatus,
  runStatus: KnowledgeReviewRun["status"],
) {
  if (reviewInProgress(status)) {
    if (runStatus === "cancelled") return "终止时未完成";
    if (runStatus === "failed") return "执行失败";
    if (runStatus === "paused") return "等待继续";
  }
  return aiLabels[status];
}

export function KnowledgeReviewRuns() {
  const { id } = useParams();
  const [offset, setOffset] = useState(0);
  const [expanded, setExpanded] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [confirmStop, setConfirmStop] = useState(false);
  const [error, setError] = useState("");
  const base = reviewApi + "/ai-reviews";
  const list = useRemote<KnowledgeReviewRun[]>(
    id ? null : `${base}?limit=20&offset=${offset}`,
  );
  const detail = useRemote<RunDetail>(id ? `${base}/${id}` : null);
  const active = id
    ? reviewInProgress(detail.data?.status)
    : list.data?.some((run) => reviewInProgress(run.status));
  const reload = id ? detail.reload : list.reload;
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(reload, 2500);
    return () => window.clearInterval(timer);
  }, [active, reload]);

  async function action(value: "pause" | "resume" | "cancel") {
    setBusy(true);
    setError("");
    try {
      detail.setData(
        await api<RunDetail>(`${base}/${id}/actions`, {
          method: "POST",
          ...jsonBody({ action: value }),
        }),
      );
      setConfirmStop(false);
    } catch (cause) {
      setError(errorMessage(cause));
      detail.reload();
    } finally {
      setBusy(false);
    }
  }

  const run = detail.data?.id === id ? detail.data : undefined;
  const remote = id ? detail : list;
  return (
    <section className="panel form-stack">
      <div className="section-head">
        <h1>{id ? "批量审核详情" : "AI 批量审核记录"}</h1>
        <Link className="text-link" to={id ? reviewPage : "/admin/knowledge"}>
          {id ? "全部审核记录" : "返回知识点"}
        </Link>
      </div>
      {remote.error && (
        <StatusPanel state="error" title={remote.error} onRetry={reload} />
      )}
      {error && (
        <p role="alert" className="error-text">
          {error}
        </p>
      )}
      {remote.loading && !remote.data && <p role="status">正在读取审核批次</p>}
      {id ? (
        run && (
          <>
            <p role="status">
              {labels[run.status]} · 已处理 {run.processed} / {run.total} 条
            </p>
            <div className="form-actions">
              {["queued", "running"].includes(run.status) && (
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => void action("pause")}
                >
                  暂停
                </Button>
              )}
              {run.status === "paused" && (
                <Button disabled={busy} onClick={() => void action("resume")}>
                  继续
                </Button>
              )}
              {(active || run.status === "paused") &&
                (confirmStop ? (
                  <>
                    <Button
                      variant="danger"
                      disabled={busy}
                      onClick={() => void action("cancel")}
                    >
                      确认终止
                    </Button>
                    <Button
                      variant="outline"
                      disabled={busy}
                      onClick={() => setConfirmStop(false)}
                    >
                      取消
                    </Button>
                  </>
                ) : (
                  <Button
                    variant="ghost"
                    disabled={busy}
                    onClick={() => setConfirmStop(true)}
                  >
                    终止
                  </Button>
                ))}
            </div>
            <p>
              {Object.entries(run.outcomes)
                .map(
                  ([status, n]) =>
                    `${targetLabel(status as KnowledgeAiStatus, run.status)} ${n} 条`,
                )
                .join(" · ")}
            </p>
            {run.targets.map((target) => (
              <div className="list-row" key={target.itemId}>
                <div className="grow">
                  <h3>{target.title}</h3>
                  <span className="badge">
                    {targetLabel(target.status, run.status)}
                  </span>
                  <Button
                    variant="ghost"
                    aria-expanded={expanded === target.itemId}
                    onClick={() =>
                      setExpanded(
                        expanded === target.itemId ? undefined : target.itemId,
                      )
                    }
                  >
                    审核详情
                  </Button>
                  {expanded === target.itemId && (
                    <ReviewHistory
                      key={`${target.itemId}:${target.status}`}
                      itemId={target.itemId}
                      enabled
                      runId={id}
                      onChange={detail.reload}
                    />
                  )}
                </div>
              </div>
            ))}
          </>
        )
      ) : (
        <>
          {list.data?.length === 0 && <p className="muted">暂无批量审核记录</p>}
          {list.data?.map((entry) => (
            <div className="list-row" key={entry.id}>
              <div className="grow">
                {new Date(entry.createdAt).toLocaleString()} ·{" "}
                {labels[entry.status]} · {entry.processed} / {entry.total} 条
              </div>
              <Button variant="outline" asChild>
                <Link to={`${reviewPage}/${entry.id}`}>打开批次</Link>
              </Button>
            </div>
          ))}
          <div className="form-actions">
            <Button
              variant="outline"
              disabled={!offset || list.loading}
              onClick={() => setOffset(offset - 20)}
            >
              上一页
            </Button>
            <Button
              variant="outline"
              disabled={list.loading || list.data?.length !== 20}
              onClick={() => setOffset(offset + 20)}
            >
              下一页
            </Button>
          </div>
        </>
      )}
    </section>
  );
}
