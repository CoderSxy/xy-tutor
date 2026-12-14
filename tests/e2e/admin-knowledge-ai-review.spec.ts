import { expect, test } from "@playwright/test";
import { mockLearningApi } from "./fixtures/ui-api";

test("selects knowledge across pages and controls an AI review batch", async ({
  page,
}) => {
  await mockLearningApi(page, "admin");
  const firstId = "83000000-0000-4000-8000-000000000001";
  const secondId = "83000000-0000-4000-8000-000000000002";
  const runId = "84000000-0000-4000-8000-000000000001";
  let selected: string[] = [];
  let status = "queued";
  const entry = (id: string, title: string) => ({
    id,
    title,
    summary: "辅助审核，人工确认后发布。",
    status: "pending_review",
    aiStatus: "unreviewed",
    updatedAt: "2026-12-14T00:00:00Z",
  });
  const run = () => ({
    id: runId,
    status,
    total: 2,
    processed: 0,
    outcomes: { queued: 2 },
    createdAt: "2026-12-14T00:00:00Z",
    targets: [{ itemId: firstId, title: "分数", status: "queued" }],
  });
  await page.route("**/api/admin/knowledge/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/batches"))
      return route.fulfill({ json: { items: [], total: 0 } });
    if (url.pathname.endsWith("/items"))
      return route.fulfill({
        json: {
          total: 31,
          items: url.searchParams.has("offset")
            ? [entry(secondId, "方程")]
            : [entry(firstId, "分数")],
        },
      });
    if (
      route.request().method() === "POST" &&
      url.pathname.endsWith("/ai-reviews")
    ) {
      selected = route.request().postDataJSON().itemIds;
    }
    if (url.pathname.endsWith("/actions")) {
      const action = route.request().postDataJSON().action;
      status =
        action === "pause"
          ? "paused"
          : action === "resume"
            ? "queued"
            : "cancelled";
    }
    return route.fulfill({ json: run() });
  });
  await page.goto("/admin/knowledge");
  await page.getByLabel("账号", { exact: true }).fill("admin");
  await page.getByLabel("密码", { exact: true }).fill("long-password");
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await page.getByRole("checkbox", { name: "批审 分数" }).check();
  await page.getByRole("button", { name: "下一页" }).click();
  await page.getByRole("checkbox", { name: "批审 方程" }).check();
  await page.getByRole("button", { name: "AI 批量审核所选（2）" }).click();
  await expect(
    page.getByRole("link", { name: "查看本次审核进度" }),
  ).toBeVisible();
  expect(selected).toEqual([firstId, secondId]);
  await page.getByRole("link", { name: "查看本次审核进度" }).click();
  await page.getByRole("button", { name: "暂停", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("已暂停");
  await page.getByRole("button", { name: "继续", exact: true }).click();
  await page.getByRole("button", { name: "终止", exact: true }).click();
  await page.getByRole("button", { name: "确认终止", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("已终止");
});

test("refreshes a repaired editor and pages through pending items and historical batches", async ({
  page,
}) => {
  await mockLearningApi(page, "admin");
  const itemId = "82000000-0000-4000-8000-000000000001";
  const batchId = "80000000-0000-4000-8000-000000000001";
  const oldBatchId = "80000000-0000-4000-8000-000000000002";
  const runId = "81000000-0000-4000-8000-000000000001";
  const now = "2026-12-14T10:00:00Z";
  const before = { title: "分数", summary: "计算 $1/x" };
  const after = { title: "分数", summary: "计算 $1/x$" };
  let adopted = false;
  let published: unknown;
  const secondItemId = "82000000-0000-4000-8000-000000000002";
  const batch = {
    id: batchId,
    pendingCount: 120,
    publishedCount: 0,
    files: [],
    latestRun: { status: "succeeded" },
    createdAt: now,
  };
  await page.route("**/api/admin/knowledge/**", async (route) => {
    const url = new URL(route.request().url());
    let json: unknown = batch;
    if (url.pathname.includes("/ai-repairs/")) {
      adopted = true;
      json = { itemId };
    } else if (url.pathname.endsWith("/ai-reviews")) {
      const common = { runId, itemId, createdAt: now, issues: [] };
      json = [
        { ...common, id: "recheck", phase: "recheck", status: "pass" },
        {
          ...common,
          id: "repair",
          phase: "repair",
          status: "repair_pending",
          adopted,
          before,
          after,
        },
      ];
    } else if (url.pathname.endsWith("/items")) {
      const item = {
        id: itemId,
        status: "pending_review",
        aiStatus: adopted ? "stale" : "repair_ready",
        updatedAt: adopted ? "2026-12-14T10:01:00Z" : now,
        ...(adopted ? after : before),
      };
      const second = {
        ...item,
        id: secondItemId,
        title: "第二页条目",
        aiStatus: "pass",
        aiRunId: runId,
      };
      json = {
        total: 120,
        items:
          url.searchParams.get("status") === "published"
            ? []
            : url.searchParams.has("offset") &&
                url.searchParams.get("status") === "pending_review"
              ? [second]
              : [item],
      };
    } else if (url.pathname.endsWith("/publish")) {
      published = route.request().postDataJSON();
      json = [{ id: secondItemId }];
    } else if (url.pathname.endsWith("/batches")) {
      json = {
        total: 11,
        items:
          Number(url.searchParams.get("offset")) > 0
            ? [{ ...batch, id: oldBatchId, files: [{ name: "历史批次.pdf" }] }]
            : [batch],
      };
    }
    await route.fulfill({ json });
  });
  await page.goto("/admin/knowledge/" + batchId);
  await page.getByLabel("账号", { exact: true }).fill("admin");
  await page.getByLabel("密码", { exact: true }).fill("long-password");
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await page.getByRole("button", { name: "审核记录", exact: true }).click();
  await page.getByRole("button", { name: "采纳为待审核内容" }).click();
  await expect(page.getByLabel("总结 1")).toHaveValue(after.summary);
  await page.getByRole("button", { name: "下一页待确认" }).click();
  await expect(page.getByLabel("标题 1")).toHaveValue("第二页条目");
  await page.getByRole("button", { name: "选择本页 AI 通过项" }).click();
  await page.getByRole("button", { name: "确认发布所选" }).click();
  await expect(page.getByText("已发布 1 个知识点")).toBeVisible();
  expect(published).toEqual({
    ids: [secondItemId],
    expectedAiPass: { [secondItemId]: runId },
  });
  await page.getByRole("link", { name: "返回知识点列表" }).click();
  await page.getByRole("button", { name: "较早的资料批次" }).click();
  await page.getByLabel("资料批次").selectOption(oldBatchId);
  await expect(page.getByLabel("资料批次")).toHaveValue(oldBatchId);
});
