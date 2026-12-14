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
