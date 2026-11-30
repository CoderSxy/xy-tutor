import { useEffect, useState } from "react";
import type { KnowledgeItemDTO } from "../../../../../packages/contracts/src/knowledge-base.js";
import type {
  QuestionBankImportDTO,
  QuestionBankImportItemDTO,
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
  mergeImportItemWithPrevious,
  publishImportBatch,
  retryQuestionImport,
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
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [itemFilter, setItemFilter] = useState<"all" | "pending" | "duplicate">("all");

  // Poll while any import batch is queued or processing.
  useEffect(() => {
    const running =
      imports.data?.items.some(
        (b) => b.status === "queued" || b.status === "processing",
      ) ||
      detail.data?.import.status === "queued" ||
      detail.data?.import.status === "processing";
    if (!running) return;
    const timer = setTimeout(() => {
      imports.reload();
      if (activeId) detail.reload();
    }, 2500);
    return () => clearTimeout(timer);
  }, [imports.data, detail.data, activeId, imports.reload, detail.reload]);

  // Auto-select non-duplicate pending items when a batch enters review.
  useEffect(() => {
    if (!detail.data) return;
    const pending = detail.data.items
      .filter((i) => i.status === "pending" && !i.duplicateOfEntryId)
      .map((i) => i.id);
    setSelectedIds(pending);
  }, [detail.data?.import.id, detail.data?.items.length]);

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
  const duplicateItems = allItems.filter((i) => !!i.duplicateOfEntryId);
  const publishedItems = allItems.filter((i) => i.status === "published");
  const visibleItems =
    itemFilter === "pending"
      ? pendingItems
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
          <h2>批量导入题库（Word / PDF / 图片）</h2>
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
        onUploaded={async (fileId, name) => {
          setError("");
          setNotice("");
          const created = await createQuestionImport({
            fileId,
            ...(defaultSkillId ? { defaultSkillId } : {}),
            ...(defaultKnowledgeItemId ? { defaultKnowledgeItemId } : {}),
            ...(sourceRef.trim() || name
              ? { sourceRef: sourceRef.trim() || name }
              : {}),
          });
          setActiveId(created.id);
          setNotice("文件已上传，正在后台自动解析拆题…");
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
                <Button
                  variant={activeId === batch.id ? "primary" : "outline"}
                  onClick={() =>
                    setActiveId(activeId === batch.id ? undefined : batch.id)
                  }
                >
                  {activeId === batch.id ? "收起审核" : "审核题目"}
                </Button>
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
            {pendingItems.length > 0 && (
              <div className="row-actions">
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
              </div>
            )}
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
                      </div>
                      {item.status !== "published" && (
                        <div className="row-actions">
                          {idx > 0 && isPending && (
                            <Button
                              variant="ghost"
                              disabled={busy}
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
                            disabled={busy}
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
                        </div>
                      )}
                    </div>

                    {isEditing ? (
                      <div className="form-stack">
                        <Field label="题干">
                          <Textarea
                            value={editDraft.stem}
                            onChange={(e) =>
                              setEditDraft({ ...editDraft, stem: e.target.value })
                            }
                          />
                        </Field>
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
