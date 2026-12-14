import { useEffect, useState } from "react";
import type { KnowledgeItemDTO } from "../../../../../packages/contracts/src/knowledge-base.js";
import type {
  AiReviewIssue,
  QuestionBankImportDTO,
  QuestionBankImportItemDTO,
  QuestionBankImportReviewDTO,
  SkillDTO,
} from "../../../../../packages/contracts/src/question-bank.js";
import { errorMessage } from "../../lib/api";
import { Button } from "../../components/ui/button";
import { Field, Input, Select, Textarea } from "../../components/ui/field";
import { Markdown } from "../../components/Markdown";
import { StatusPanel } from "../../components/StatusPanel";
import { UploadInput } from "../uploads/UploadInput";
import {
  createQuestionImport,
  deleteQuestionImport,
  fetchItemReviews,
  mergeImportItemWithPrevious,
  publishImportBatch,
  retryQuestionImport,
  triggerBatchAiReview,
  triggerItemAiRepair,
  triggerItemAiReview,
  updateImportItem,
  useQuestionImportDetail,
  useQuestionImports,
} from "./api";

const importStatusLabels: Record<QuestionBankImportDTO["status"], string> = {
  queued: "排队中",
  processing: "解析拆题中",
  review: "待审核发布",
  published: "已全部发布",
  failed: "解析失败",
};

const reviewActionLabels: Record<QuestionBankImportReviewDTO["action"], string> = {
  ai_review: "AI 初审",
  ai_repair: "AI 修复并重审",
};

const verdictLabels: Record<QuestionBankImportReviewDTO["verdict"], string> = {
  pass: "通过",
  fail: "未通过",
  needs_human: "需人工核对",
};

function formatReviewTime(iso: string) {
  try {
    return new Date(iso).toLocaleString("zh-CN", {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    return iso;
  }
}

function AiReviewStatusBadge({
  item,
  isOpen,
  onToggle,
}: {
  item: QuestionBankImportItemDTO;
  isOpen: boolean;
  onToggle: () => void;
}) {
  const status = item.aiReviewStatus ?? "none";
  if (status === "none") return null;
  if (status === "queued") {
    return <span className="badge badge-muted">AI 初审中…</span>;
  }
  if (status === "pass") {
    return <span className="badge badge-success">AI 通过</span>;
  }
  const issues: AiReviewIssue[] = item.aiReviewIssues ?? [];
  const label =
    status === "needs_human"
      ? `需人工核对${issues.length ? ` · ${issues.length}项` : ""}`
      : `AI 未通过${issues.length ? ` · ${issues.length}项` : ""}`;
  const badgeClass =
    status === "needs_human" ? "badge badge-warning" : "badge badge-danger";

  return (
    <span className={`ai-review-tip-wrap${isOpen ? " is-open" : ""}`}>
      <button
        type="button"
        className={`${badgeClass} ai-review-tip-trigger`}
        aria-expanded={isOpen}
        onClick={(e) => {
          e.stopPropagation();
          onToggle();
        }}
        title="悬停或点击查看详细不通过原因"
      >
        {label} ⓘ
      </button>
      <div className="ai-review-popover" role="tooltip">
        <div className="ai-review-popover-head">
          <strong>
            {status === "needs_human" ? "AI 判定需人工核对" : "AI 初审未通过详情"}
          </strong>
          {item.aiReviewSummary && (
            <p className="muted text-small" style={{ margin: "4px 0 0" }}>
              {item.aiReviewSummary}
            </p>
          )}
        </div>
        {issues.length > 0 ? (
          <ul className="ai-review-issue-list">
            {issues.map((issue, idx) => (
              <li key={`${issue.code}-${idx}`} className="ai-review-issue-item">
                <div className="ai-review-issue-meta">
                  <span className="badge badge-muted">{issue.category}</span>
                  <span
                    className={
                      issue.severity === "error"
                        ? "badge badge-danger"
                        : "badge badge-warning"
                    }
                  >
                    {issue.severity === "error" ? "阻塞" : "提示"}
                  </span>
                  <span className="muted text-small">
                    {issue.autoFixable ? "可 AI 修复" : "需人工核对"}
                  </span>
                </div>
                <p className="ai-review-issue-summary">{issue.summary}</p>
                {issue.detail && (
                  <p className="ai-review-issue-detail">{issue.detail}</p>
                )}
                {issue.suggestion && (
                  <p className="ai-review-issue-suggestion">
                    建议：{issue.suggestion}
                  </p>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted text-small" style={{ margin: "6px 0 0" }}>
            {item.aiReviewSummary || "未返回具体问题明细。"}
          </p>
        )}
      </div>
    </span>
  );
}

export function BatchImportPanel({
  skills,
  knowledgeItems,
  onPublished,
}: {
  skills: SkillDTO[];
  knowledgeItems: KnowledgeItemDTO[];
  onPublished: () => void;
}) {
  const imports = useQuestionImports();
  const [activeId, setActiveId] = useState<string>();
  const detail = useQuestionImportDetail(activeId);

  const [defaultSkillId, setDefaultSkillId] = useState("");
  const [defaultKnowledgeItemId, setDefaultKnowledgeItemId] = useState("");
  const [sourceRef, setSourceRef] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [editingId, setEditingId] = useState<string>();
  const [editDraft, setEditDraft] = useState<{
    stem: string;
    referenceAnswer: string;
    skillId: string;
    difficultyBand: "easy" | "medium" | "challenge";
    complexityBand: number;
  }>({
    stem: "",
    referenceAnswer: "",
    skillId: "",
    difficultyBand: "medium",
    complexityBand: 1,
  });
  const [busy, setBusy] = useState(false);
  const [itemBusyId, setItemBusyId] = useState<string>();
  const [itemBusyAction, setItemBusyAction] = useState<"review" | "repair">();
  const [confirmDeleteId, setConfirmDeleteId] = useState<string>();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [itemFilter, setItemFilter] = useState<
    "all" | "pending" | "ai_pass" | "ai_fail" | "duplicate"
  >("all");
  const [openPopoverId, setOpenPopoverId] = useState<string>();
  const [openHistoryId, setOpenHistoryId] = useState<string>();
  const [historyByItem, setHistoryByItem] = useState<
    Record<string, QuestionBankImportReviewDTO[]>
  >({});
  const [historyLoadingId, setHistoryLoadingId] = useState<string>();

  const loadItemHistory = async (importId: string, itemId: string) => {
    setHistoryLoadingId(itemId);
    try {
      const res = await fetchItemReviews(importId, itemId);
      setHistoryByItem((prev) => ({ ...prev, [itemId]: res.items }));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setHistoryLoadingId(undefined);
    }
  };

  const toggleHistory = (itemId: string) => {
    if (!activeId) return;
    if (openHistoryId === itemId) {
      setOpenHistoryId(undefined);
      return;
    }
    setOpenHistoryId(itemId);
    void loadItemHistory(activeId, itemId);
  };

  const handleBatchAiReview = async (batchId: string, label: string) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await triggerBatchAiReview(batchId);
      setActiveId(batchId);
      setNotice(
        `已启动「${label}」AI 初审（共 ${res.total} 道待审核题目），后台将分批使用默认模型审核…`,
      );
      imports.reload();
      if (activeId === batchId) detail.reload();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const handleSingleAiReview = async (itemId: string) => {
    if (!activeId) return;
    setItemBusyId(itemId);
    setItemBusyAction("review");
    setError("");
    setNotice("");
    try {
      const res = await triggerItemAiReview(activeId, itemId);
      setNotice(
        `第 ${res.item.ordinal} 题 AI 重审完成：${verdictLabels[res.review.verdict]}${res.review.summary ? `（${res.review.summary}）` : ""}`,
      );
      detail.reload();
      if (openHistoryId === itemId) {
        await loadItemHistory(activeId, itemId);
      }
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setItemBusyId(undefined);
      setItemBusyAction(undefined);
    }
  };

  const handleSingleAiRepair = async (itemId: string) => {
    if (!activeId) return;
    setItemBusyId(itemId);
    setItemBusyAction("repair");
    setError("");
    setNotice("");
    try {
      const res = await triggerItemAiRepair(activeId, itemId);
      setNotice(
        res.repaired
          ? `第 ${res.item.ordinal} 题 AI 修复并重审完成：${verdictLabels[res.review.verdict]}${res.reason ? `（${res.reason}）` : ""}`
          : `第 ${res.item.ordinal} 题无法自动修复：${res.reason || "需对照原件人工补全"}`,
      );
      detail.reload();
      if (openHistoryId === itemId) {
        await loadItemHistory(activeId, itemId);
      }
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setItemBusyId(undefined);
      setItemBusyAction(undefined);
    }
  };

  const handleDeleteBatch = async (batchId: string, label: string) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await deleteQuestionImport(batchId);
      setConfirmDeleteId(undefined);
      if (activeId === batchId) {
        setActiveId(undefined);
        setEditingId(undefined);
        setSelectedIds([]);
      }
      setNotice(`已删除导入批次「${label}」（已发布到题库的题目不受影响）。`);
      imports.reload();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  // Poll while any import batch is queued/processing or AI review is running.
  useEffect(() => {
    const running =
      imports.data?.items.some(
        (b) =>
          b.status === "queued" ||
          b.status === "processing" ||
          b.aiReviewStatus === "queued" ||
          b.aiReviewStatus === "running",
      ) ||
      detail.data?.import.status === "queued" ||
      detail.data?.import.status === "processing" ||
      detail.data?.import.aiReviewStatus === "queued" ||
      detail.data?.import.aiReviewStatus === "running";
    if (!running) return;
    const timer = setTimeout(() => {
      imports.reload();
      if (activeId) detail.reload();
    }, 2500);
    return () => clearTimeout(timer);
  }, [imports.data, detail.data, activeId, imports.reload, detail.reload]);

  // Auto-select non-duplicate pending items that are not AI-failed / needs_human.
  useEffect(() => {
    if (!detail.data) return;
    const pending = detail.data.items
      .filter(
        (i) =>
          i.status === "pending" &&
          !i.duplicateOfEntryId &&
          i.aiReviewStatus !== "fail" &&
          i.aiReviewStatus !== "needs_human",
      )
      .map((i) => i.id);
    setSelectedIds(pending);
  }, [
    detail.data?.import.id,
    detail.data?.items.length,
    detail.data?.import.aiReviewStatus,
  ]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const startEdit = (item: QuestionBankImportItemDTO) => {
    setEditingId(item.id);
    setEditDraft({
      stem: item.stem,
      referenceAnswer: item.referenceAnswer,
      skillId: item.skillId ?? defaultSkillId,
      difficultyBand: item.difficultyBand,
      complexityBand: item.complexityBand,
    });
  };

  const saveEdit = async (itemId: string) => {
    if (!activeId) return;
    setBusy(true);
    setError("");
    try {
      await updateImportItem(activeId, itemId, {
        stem: editDraft.stem.trim(),
        referenceAnswer: editDraft.referenceAnswer.trim(),
        skillId: editDraft.skillId || null,
        difficultyBand: editDraft.difficultyBand,
        complexityBand: editDraft.complexityBand,
      });
      setEditingId(undefined);
      detail.reload();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const allItems = detail.data?.items ?? [];
  const pendingItems = allItems.filter((i) => i.status === "pending");
  const aiPassItems = allItems.filter((i) => i.aiReviewStatus === "pass");
  const aiFailItems = allItems.filter(
    (i) => i.aiReviewStatus === "fail" || i.aiReviewStatus === "needs_human",
  );
  const duplicateItems = allItems.filter((i) => !!i.duplicateOfEntryId);
  const publishedItems = allItems.filter((i) => i.status === "published");
  const visibleItems =
    itemFilter === "pending"
      ? pendingItems
      : itemFilter === "ai_pass"
        ? aiPassItems
        : itemFilter === "ai_fail"
          ? aiFailItems
          : itemFilter === "duplicate"
            ? duplicateItems
            : allItems;
  const pendingIdSet = new Set(pendingItems.map((i) => i.id));
  const effectiveSelectedIds = selectedIds.filter((id) => pendingIdSet.has(id));

  const publishSelected = async () => {
    if (!activeId || !effectiveSelectedIds.length) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await publishImportBatch(
        activeId,
        effectiveSelectedIds,
        defaultSkillId || undefined,
      );
      setNotice(
        `已发布 ${res.publishedCount} 道题到公共题库并入队向量索引${res.skippedDuplicates ? `（自动跳过 ${res.skippedDuplicates} 道重复题）` : ""}。`,
      );
      detail.reload();
      imports.reload();
      onPublished();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel">
      <div className="section-head">
        <div>
          <h2>批量导入题库（Markdown / Word / PDF / 图片）</h2>
          <p className="muted text-small" style={{ margin: 0 }}>
            自动跨页拆题、配对卷尾答案并查重；所有候选题审核发布后才会对学生可见并同步至向量知识库。
          </p>
        </div>
      </div>

      {error && (
        <p role="alert" className="error-text">
          {error}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}

      <div className="form-grid" style={{ marginBottom: 16 }}>
        <Field label="默认归属技能（推荐先选）">
          <Select
            value={defaultSkillId}
            onChange={(e) => setDefaultSkillId(e.target.value)}
          >
            <option value="">由系统自动匹配或审核时再选</option>
            {skills.map((skill) => (
              <option value={skill.id} key={skill.id}>
                {skill.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="默认关联知识点（可选）">
          <Select
            value={defaultKnowledgeItemId}
            onChange={(e) => setDefaultKnowledgeItemId(e.target.value)}
          >
            <option value="">不指定</option>
            {knowledgeItems.map((item) => (
              <option value={item.id} key={item.id}>
                {item.title}
              </option>
            ))}
          </Select>
        </Field>
      </div>

      <Field label="来源说明（可选）">
        <Input
          value={sourceRef}
          onChange={(e) => setSourceRef(e.target.value)}
          placeholder="例如：2026 期中数学试卷"
        />
      </Field>

      <UploadInput
        purpose="question_bank_import"
        multiple
        onUploaded={async (fileId, name) => {
          setError("");
          const created = await createQuestionImport({
            fileId,
            ...(defaultSkillId ? { defaultSkillId } : {}),
            ...(defaultKnowledgeItemId ? { defaultKnowledgeItemId } : {}),
            ...(sourceRef.trim() || name
              ? { sourceRef: sourceRef.trim() || name }
              : {}),
          });
          setActiveId(created.id);
          setNotice(`「${name}」已上传，正在后台自动解析拆题…`);
          imports.reload();
        }}
      />

      {!!imports.data?.items.length && (
        <div className="section-spacer">
          <h3>最近导入批次</h3>
          {imports.data.items.map((batch) => (
            <div className="list-row" key={batch.id}>
              <div className="grow">
                <strong>{batch.sourceRef || batch.fileName}</strong>
                <p className="muted text-small">
                  {importStatusLabels[batch.status]} ·{" "}
                  {batch.totalPages > 0
                    ? `已解析 ${batch.processedPages}/${batch.totalPages} 页 · `
                    : ""}
                  拆出 {batch.candidateCount} 题 · 已发布 {batch.publishedCount}{" "}
                  题
                  {batch.aiReviewStatus === "running" ||
                  batch.aiReviewStatus === "queued"
                    ? ` · AI 初审中 ${batch.aiReviewedCount}/${batch.candidateCount}`
                    : batch.aiReviewStatus === "done"
                      ? ` · AI 已初审 ${batch.aiReviewedCount} 题`
                      : batch.aiReviewStatus === "failed"
                        ? " · AI 初审中断"
                        : ""}
                </p>
              </div>
              <div className="row-actions">
                {batch.status === "failed" && (
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={async () => {
                      setBusy(true);
                      try {
                        await retryQuestionImport(batch.id);
                        setActiveId(batch.id);
                        imports.reload();
                      } catch (e) {
                        setError(errorMessage(e));
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    重试解析
                  </Button>
                )}
                {batch.status === "review" && batch.candidateCount > 0 && (
                  <Button
                    variant="outline"
                    disabled={
                      busy ||
                      batch.aiReviewStatus === "queued" ||
                      batch.aiReviewStatus === "running"
                    }
                    onClick={() =>
                      void handleBatchAiReview(
                        batch.id,
                        batch.sourceRef || batch.fileName,
                      )
                    }
                  >
                    {batch.aiReviewStatus === "queued" ||
                    batch.aiReviewStatus === "running"
                      ? `AI 初审中 (${batch.aiReviewedCount}/${batch.candidateCount})`
                      : batch.aiReviewStatus === "done"
                        ? "重新 AI 初审"
                        : "AI 初审"}
                  </Button>
                )}
                <Button
                  variant={activeId === batch.id ? "primary" : "outline"}
                  onClick={() =>
                    setActiveId(activeId === batch.id ? undefined : batch.id)
                  }
                >
                  {activeId === batch.id ? "收起审核" : "审核题目"}
                </Button>
                {confirmDeleteId === batch.id ? (
                  <>
                    <Button
                      variant="danger"
                      disabled={busy}
                      onClick={() =>
                        void handleDeleteBatch(
                          batch.id,
                          batch.sourceRef || batch.fileName,
                        )
                      }
                    >
                      确认删除
                    </Button>
                    <Button
                      variant="ghost"
                      disabled={busy}
                      onClick={() => setConfirmDeleteId(undefined)}
                    >
                      取消
                    </Button>
                  </>
                ) : (
                  <Button
                    variant="ghost"
                    disabled={busy}
                    onClick={() => setConfirmDeleteId(batch.id)}
                  >
                    删除导入
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {activeId && detail.data && (
        <div className="section-spacer">
          <div className="section-head">
            <div>
              <h3>
                审核批次：{detail.data.import.sourceRef || detail.data.import.fileName}
              </h3>
              <p className="muted text-small" style={{ margin: 0 }}>
                状态：{importStatusLabels[detail.data.import.status]} · 待发布{" "}
                {pendingItems.length} 题
              </p>
            </div>
            <div className="row-actions">
              {pendingItems.length > 0 && (
                <>
                  <Button
                    variant="outline"
                    disabled={
                      busy ||
                      detail.data.import.aiReviewStatus === "queued" ||
                      detail.data.import.aiReviewStatus === "running"
                    }
                    onClick={() =>
                      void handleBatchAiReview(
                        detail.data!.import.id,
                        detail.data!.import.sourceRef ||
                          detail.data!.import.fileName,
                      )
                    }
                  >
                    {detail.data.import.aiReviewStatus === "queued" ||
                    detail.data.import.aiReviewStatus === "running"
                      ? `AI 初审中 (${detail.data.import.aiReviewedCount}/${pendingItems.length})`
                      : detail.data.import.aiReviewStatus === "done"
                        ? "重新 AI 初审"
                        : "AI 初审"}
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() =>
                      setSelectedIds(
                        effectiveSelectedIds.length === pendingItems.length
                          ? []
                          : pendingItems.map((i) => i.id),
                      )
                    }
                  >
                    {effectiveSelectedIds.length === pendingItems.length
                      ? "取消全选"
                      : "全选待发布"}
                  </Button>
                  <Button
                    disabled={busy || !effectiveSelectedIds.length}
                    onClick={() => void publishSelected()}
                  >
                    {busy
                      ? "正在发布…"
                      : `一键批量发布（${effectiveSelectedIds.length} 题）`}
                  </Button>
                </>
              )}
              {confirmDeleteId === detail.data.import.id ? (
                <>
                  <Button
                    variant="danger"
                    disabled={busy}
                    onClick={() =>
                      void handleDeleteBatch(
                        detail.data!.import.id,
                        detail.data!.import.sourceRef ||
                          detail.data!.import.fileName,
                      )
                    }
                  >
                    确认删除导入
                  </Button>
                  <Button
                    variant="ghost"
                    disabled={busy}
                    onClick={() => setConfirmDeleteId(undefined)}
                  >
                    取消
                  </Button>
                </>
              ) : (
                <Button
                  variant="danger"
                  disabled={busy}
                  onClick={() => setConfirmDeleteId(detail.data!.import.id)}
                >
                  删除导入
                </Button>
              )}
            </div>
          </div>

          {detail.data.import.status === "queued" ||
          detail.data.import.status === "processing" ? (
            <StatusPanel
              state="loading"
              title={`正在解析拆题（${detail.data.import.processedPages}/${detail.data.import.totalPages || "?"} 页）`}
            />
          ) : allItems.length ? (
            <>
              <dl className="import-summary-grid" aria-label="导入拆题总结">
                <div className="import-summary-tile">
                  <dt>拆出总题数</dt>
                  <dd>{allItems.length}</dd>
                </div>
                <div className="import-summary-tile is-primary">
                  <dt>待审核发布</dt>
                  <dd>{pendingItems.length}</dd>
                </div>
                <div className="import-summary-tile is-success">
                  <dt>AI 初审通过</dt>
                  <dd>{aiPassItems.length}</dd>
                </div>
                <div className="import-summary-tile is-warning">
                  <dt>AI 未通过/核对</dt>
                  <dd>{aiFailItems.length}</dd>
                </div>
                <div className="import-summary-tile is-warning">
                  <dt>疑似重复</dt>
                  <dd>{duplicateItems.length}</dd>
                </div>
                <div className="import-summary-tile is-success">
                  <dt>已发布入库</dt>
                  <dd>{publishedItems.length}</dd>
                </div>
              </dl>
              <div className="filter-bar filter-bar--origin" role="tablist" aria-label="候选题筛选">
                {(
                  [
                    ["all", `全部 ${allItems.length}`],
                    ["pending", `待审核 ${pendingItems.length}`],
                    ["ai_pass", `AI 通过 ${aiPassItems.length}`],
                    ["ai_fail", `AI 未通过 ${aiFailItems.length}`],
                    ["duplicate", `疑似重复 ${duplicateItems.length}`],
                  ] as const
                ).map(([value, label]) => (
                  <Button
                    key={value}
                    role="tab"
                    aria-selected={itemFilter === value}
                    variant={itemFilter === value ? "primary" : "outline"}
                    onClick={() => setItemFilter(value)}
                  >
                    {label}
                  </Button>
                ))}
              </div>
              <div className="list-stack">
                {visibleItems.map((item, idx) => {
                const isEditing = editingId === item.id;
                const isPending = item.status === "pending";
                const isItemBusy = itemBusyId === item.id;
                const isAiFailed =
                  item.aiReviewStatus === "fail" ||
                  item.aiReviewStatus === "needs_human";
                const isHistoryOpen = openHistoryId === item.id;
                const itemReviews = historyByItem[item.id];
                return (
                  <article className="recognition-question" key={item.id}>
                    <div className="section-head">
                      <div className="row-actions">
                        {isPending && (
                          <label className="checkline" style={{ minHeight: 44 }}>
                            <input
                              type="checkbox"
                              checked={selectedIds.includes(item.id)}
                              onChange={() => toggleSelect(item.id)}
                            />
                            <strong>第 {item.ordinal} 题</strong>
                          </label>
                        )}
                        {!isPending && <strong>第 {item.ordinal} 题</strong>}
                        {item.pageRange && (
                          <span className="badge badge-muted">
                            {item.pageRange}
                          </span>
                        )}
                        {item.duplicateOfEntryId && (
                          <span className="badge badge-warning">
                            疑似重复
                            {item.duplicateSimilarity
                              ? ` ${Math.round(item.duplicateSimilarity * 100)}%`
                              : ""}
                          </span>
                        )}
                        <span className="badge">
                          {item.status === "published"
                            ? "已发布"
                            : item.status === "skipped"
                              ? "已跳过"
                              : "待审核"}
                        </span>
                        <AiReviewStatusBadge
                          item={item}
                          isOpen={openPopoverId === item.id}
                          onToggle={() =>
                            setOpenPopoverId(
                              openPopoverId === item.id ? undefined : item.id,
                            )
                          }
                        />
                      </div>
                      <div className="row-actions">
                        {item.status !== "published" && isAiFailed && (
                          <Button
                            variant="primary"
                            disabled={busy || isItemBusy}
                            onClick={() => void handleSingleAiRepair(item.id)}
                          >
                            {isItemBusy && itemBusyAction === "repair"
                              ? "AI 修复中…"
                              : "AI 修复"}
                          </Button>
                        )}
                        {item.status !== "published" && (
                          <Button
                            variant="outline"
                            disabled={busy || isItemBusy}
                            onClick={() => void handleSingleAiReview(item.id)}
                          >
                            {isItemBusy && itemBusyAction === "review"
                              ? "AI 审核中…"
                              : item.aiReviewStatus === "none"
                                ? "AI 初审"
                                : "AI 重审"}
                          </Button>
                        )}
                        <Button
                          variant="ghost"
                          disabled={busy}
                          onClick={() => toggleHistory(item.id)}
                        >
                          {isHistoryOpen ? "收起审核记录" : "审核记录"}
                        </Button>
                        {item.status !== "published" && (
                          <>
                            {idx > 0 && isPending && (
                              <Button
                                variant="ghost"
                                disabled={busy || isItemBusy}
                                onClick={async () => {
                                  setBusy(true);
                                  try {
                                    await mergeImportItemWithPrevious(
                                      activeId,
                                      item.id,
                                    );
                                    detail.reload();
                                  } catch (e) {
                                    setError(errorMessage(e));
                                  } finally {
                                    setBusy(false);
                                  }
                                }}
                              >
                                合并到上一题
                              </Button>
                            )}
                            <Button
                              variant="outline"
                              onClick={() =>
                                isEditing
                                  ? setEditingId(undefined)
                                  : startEdit(item)
                              }
                            >
                              {isEditing ? "取消编辑" : "编辑"}
                            </Button>
                            <Button
                              variant="ghost"
                              disabled={busy || isItemBusy}
                              onClick={async () => {
                                setBusy(true);
                                try {
                                  await updateImportItem(activeId, item.id, {
                                    status: isPending ? "skipped" : "pending",
                                  });
                                  detail.reload();
                                } catch (e) {
                                  setError(errorMessage(e));
                                } finally {
                                  setBusy(false);
                                }
                              }}
                            >
                              {isPending ? "跳过" : "恢复待审核"}
                            </Button>
                          </>
                        )}
                      </div>
                    </div>

                    {isAiFailed && (
                      <div
                        className={`ai-review-inline-alert${item.aiReviewStatus === "needs_human" ? " is-warning" : " is-danger"}`}
                      >
                        <span>
                          <strong>
                            {item.aiReviewStatus === "needs_human"
                              ? "需人工核对："
                              : "AI 初审未通过："}
                          </strong>
                          {item.aiReviewSummary ||
                            item.aiReviewIssues?.[0]?.summary ||
                            "请悬停或点击上方标签查看详细问题"}
                        </span>
                        <span className="muted text-small">
                          悬停/点击状态徽章查看明细
                        </span>
                      </div>
                    )}

                    {isEditing ? (
                      <div className="form-stack">
                        <Field
                          label="题干"
                          hint="数学公式用 $...$ 包裹（如 $\frac{1}{x^2}$），下方实时预览渲染效果"
                        >
                          <Textarea
                            rows={5}
                            value={editDraft.stem}
                            onChange={(e) =>
                              setEditDraft({ ...editDraft, stem: e.target.value })
                            }
                          />
                        </Field>
                        {editDraft.stem.trim() && (
                          <div className="import-card-answer">
                            <span className="muted text-small">公式实时预览：</span>
                            <Markdown>{editDraft.stem}</Markdown>
                          </div>
                        )}
                        <Field label="参考答案">
                          <Textarea
                            value={editDraft.referenceAnswer}
                            onChange={(e) =>
                              setEditDraft({
                                ...editDraft,
                                referenceAnswer: e.target.value,
                              })
                            }
                          />
                        </Field>
                        <div className="form-grid">
                          <Field label="所属技能">
                            <Select
                              value={editDraft.skillId}
                              onChange={(e) =>
                                setEditDraft({
                                  ...editDraft,
                                  skillId: e.target.value,
                                })
                              }
                            >
                              <option value="">选择技能</option>
                              {skills.map((s) => (
                                <option value={s.id} key={s.id}>
                                  {s.name}
                                </option>
                              ))}
                            </Select>
                          </Field>
                          <Field label="难度">
                            <Select
                              value={editDraft.difficultyBand}
                              onChange={(e) =>
                                setEditDraft({
                                  ...editDraft,
                                  difficultyBand: e.target.value as
                                    | "easy"
                                    | "medium"
                                    | "challenge",
                                })
                              }
                            >
                              <option value="easy">基础</option>
                              <option value="medium">进阶</option>
                              <option value="challenge">挑战</option>
                            </Select>
                          </Field>
                        </div>
                        <div className="form-actions">
                          <Button
                            disabled={busy || !editDraft.stem.trim()}
                            onClick={() => void saveEdit(item.id)}
                          >
                            保存修改
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <div className="import-card-preview">
                        <div className="import-card-stem">
                          <Markdown>{item.stem}</Markdown>
                        </div>
                        <div className="import-card-answer">
                          <span className="muted text-small">参考答案：</span>
                          {item.referenceAnswer ? (
                            <Markdown>{item.referenceAnswer}</Markdown>
                          ) : (
                            <span className="muted text-small">（待补充）</span>
                          )}
                        </div>
                        <p className="muted text-small" style={{ margin: "6px 0 0" }}>
                          技能：
                          {skills.find((s) => s.id === item.skillId)?.name ??
                            "未指定（将使用默认技能）"}
                        </p>
                      </div>
                    )}

                    {isHistoryOpen && (
                      <div className="ai-review-history">
                        <div className="ai-review-history-head">
                          <strong>审核与修复记录</strong>
                          <Button
                            variant="ghost"
                            disabled={historyLoadingId === item.id}
                            onClick={() =>
                              activeId && void loadItemHistory(activeId, item.id)
                            }
                          >
                            {historyLoadingId === item.id ? "刷新中…" : "刷新"}
                          </Button>
                        </div>
                        {historyLoadingId === item.id && !itemReviews ? (
                          <p className="muted text-small">正在加载审核记录…</p>
                        ) : itemReviews && itemReviews.length > 0 ? (
                          <ol className="ai-review-timeline">
                            {itemReviews.map((rec) => (
                              <li key={rec.id} className="ai-review-timeline-item">
                                <div className="ai-review-timeline-meta">
                                  <span className="badge badge-muted">
                                    {reviewActionLabels[rec.action]}
                                  </span>
                                  <span
                                    className={
                                      rec.verdict === "pass"
                                        ? "badge badge-success"
                                        : rec.verdict === "needs_human"
                                          ? "badge badge-warning"
                                          : "badge badge-danger"
                                    }
                                  >
                                    {verdictLabels[rec.verdict]}
                                  </span>
                                  {rec.modelId && (
                                    <span className="muted text-small">
                                      模型：{rec.modelId}
                                    </span>
                                  )}
                                  <span className="muted text-small">
                                    {formatReviewTime(rec.createdAt)}
                                  </span>
                                </div>
                                {rec.summary && (
                                  <p className="ai-review-timeline-summary">
                                    {rec.summary}
                                  </p>
                                )}
                                {rec.issues.length > 0 && (
                                  <ul className="ai-review-issue-list">
                                    {rec.issues.map((iss, i) => (
                                      <li
                                        key={`${rec.id}-${iss.code}-${i}`}
                                        className="ai-review-issue-item"
                                      >
                                        <div className="ai-review-issue-meta">
                                          <span className="badge badge-muted">
                                            {iss.category}
                                          </span>
                                          <span>{iss.summary}</span>
                                        </div>
                                        {iss.detail && (
                                          <p className="ai-review-issue-detail">
                                            {iss.detail}
                                          </p>
                                        )}
                                        {iss.suggestion && (
                                          <p className="ai-review-issue-suggestion">
                                            建议：{iss.suggestion}
                                          </p>
                                        )}
                                      </li>
                                    ))}
                                  </ul>
                                )}
                                {(rec.beforeStem || rec.afterStem) && (
                                  <div className="ai-review-diff-grid">
                                    <div className="ai-review-diff-box">
                                      <div className="muted text-small">
                                        修复前题干
                                      </div>
                                      <Markdown>{rec.beforeStem ?? ""}</Markdown>
                                      {rec.beforeAnswer && (
                                        <>
                                          <div className="muted text-small">
                                            修复前答案
                                          </div>
                                          <Markdown>{rec.beforeAnswer}</Markdown>
                                        </>
                                      )}
                                    </div>
                                    <div className="ai-review-diff-box is-after">
                                      <div className="muted text-small">
                                        修复后题干
                                      </div>
                                      <Markdown>{rec.afterStem ?? ""}</Markdown>
                                      {rec.afterAnswer && (
                                        <>
                                          <div className="muted text-small">
                                            修复后答案
                                          </div>
                                          <Markdown>{rec.afterAnswer}</Markdown>
                                        </>
                                      )}
                                    </div>
                                  </div>
                                )}
                              </li>
                            ))}
                          </ol>
                        ) : (
                          <p className="muted text-small">
                            暂无审核记录，点击「AI 初审」后将自动记录每次审核与修复详情。
                          </p>
                        )}
                      </div>
                    )}
                  </article>
                );
              })}
              </div>
            </>
          ) : (
            <StatusPanel title="未识别到题目">
              可以检查文件清晰度后重新上传。
            </StatusPanel>
          )}
        </div>
      )}
    </section>
  );
}
