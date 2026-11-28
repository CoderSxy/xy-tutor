import { it, expect, vi } from "vitest";
import { withTestDb } from "../helpers/database.js";
import { AuthService } from "../../apps/server/src/modules/auth/service.js";
import { searchPublishedKnowledge } from "../../apps/server/src/modules/knowledge-base/search.js";
import type { Database } from "../../packages/db/src/client.js";

const password = "test-password-long";

async function source(db: Database) {
  const auth = new AuthService(db);
  const admin = await auth.createAdmin("admin", password);
  const batch = (
    await db.pool.query<{ id: string }>(
      "INSERT INTO knowledge_batches(actor_id,text_content) VALUES($1,'分数加减法') RETURNING id",
      [admin.userId],
    )
  ).rows[0]!;
  const run = (
    await db.pool.query<{ id: string }>(
      "INSERT INTO knowledge_parse_runs(batch_id,status,model,completed_at) VALUES($1,'succeeded','fake',now()) RETURNING id",
      [batch.id],
    )
  ).rows[0]!;
  const item = async (input: {
    title: string;
    summary: string;
    status?: string;
    updatedAt?: string;
  }) =>
    (
      await db.pool.query<{ id: string }>(
        `INSERT INTO knowledge_items(batch_id,parse_run_id,title,summary,status,published_at,updated_at)
         VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
        [
          batch.id,
          run.id,
          input.title,
          input.summary,
          input.status ?? "published",
          input.status === "published" || input.status === undefined
            ? new Date()
            : null,
          input.updatedAt ? new Date(input.updatedAt) : new Date(),
        ],
      )
    ).rows[0]!.id;
  return { item };
}

it("returns nothing from an empty library", async () =>
  withTestDb(async (db) => {
    expect(
      await searchPublishedKnowledge(db, { keywords: "分数", limit: 5 }),
    ).toEqual([]);
  }));

it("matches keywords in titles and summaries", async () =>
  withTestDb(async (db) => {
    const { item } = await source(db);
    const titleHit = await item({
      title: "异分母分数加法",
      summary: "先通分再相加",
    });
    const summaryHit = await item({
      title: "约分",
      summary: "把分数化成最简形式",
    });
    await item({ title: "三角形内角和", summary: "三个内角相加为180度" });

    const hits = await searchPublishedKnowledge(db, {
      keywords: "分数",
      limit: 5,
    });
    expect(hits.map((hit) => hit.id).sort()).toEqual(
      [titleHit, summaryHit].sort(),
    );
    expect(hits[0]).toMatchObject({ id: titleHit, title: "异分母分数加法" });
  }));

it("hides pending and discarded items", async () =>
  withTestDb(async (db) => {
    const { item } = await source(db);
    const published = await item({
      title: "通分",
      summary: "统一分母",
      status: "published",
    });
    await item({
      title: "通分草稿",
      summary: "还没有确认",
      status: "pending_review",
    });
    await item({ title: "通分废弃", summary: "已经丢弃", status: "discarded" });

    const hits = await searchPublishedKnowledge(db, {
      keywords: "通分",
      limit: 5,
    });
    expect(hits.map((hit) => hit.id)).toEqual([published]);
  }));

it("orders title matches before summary matches and newer first", async () =>
  withTestDb(async (db) => {
    const { item } = await source(db);
    const olderTitle = await item({
      title: "分数加减法",
      summary: "旧一点的总结",
      updatedAt: "2026-01-01T00:00:00Z",
    });
    const newerTitle = await item({
      title: "分数乘法",
      summary: "新一点的总结",
      updatedAt: "2026-02-01T00:00:00Z",
    });
    const summaryOnly = await item({
      title: "简便运算",
      summary: "先算分数部分",
      updatedAt: "2026-03-01T00:00:00Z",
    });

    const hits = await searchPublishedKnowledge(db, {
      keywords: "分数",
      limit: 5,
    });
    expect(hits.map((hit) => hit.id)).toEqual([
      newerTitle,
      olderTitle,
      summaryOnly,
    ]);
  }));

it("reflects edits to a published summary in later searches", async () =>
  withTestDb(async (db) => {
    const { item } = await source(db);
    const id = await item({ title: "通分", summary: "统一分母" });

    expect(
      await searchPublishedKnowledge(db, { keywords: "最简", limit: 5 }),
    ).toEqual([]);

    await db.pool.query(
      "UPDATE knowledge_items SET summary=$2, updated_at=now() WHERE id=$1",
      [id, "先统一分母，再化为最简分数"],
    );

    const hits = await searchPublishedKnowledge(db, {
      keywords: "最简",
      limit: 5,
    });
    expect(hits.map((hit) => hit.id)).toEqual([id]);
    expect(hits[0]?.summary).toBe("先统一分母，再化为最简分数");
  }));

it("treats percent and underscore as literal characters", async () =>
  withTestDb(async (db) => {
    const { item } = await source(db);
    const percent = await item({
      title: "正确率 100%",
      summary: "全部答对",
    });
    const underscore = await item({
      title: "变量 x_1",
      summary: "下标写法",
    });
    await item({ title: "正确率 100 分", summary: "没有百分号" });
    await item({ title: "变量 xa1", summary: "没有下划线" });

    const percentHits = await searchPublishedKnowledge(db, {
      keywords: "100%",
      limit: 5,
    });
    expect(percentHits.map((hit) => hit.id)).toEqual([percent]);

    const underscoreHits = await searchPublishedKnowledge(db, {
      keywords: "x_1",
      limit: 5,
    });
    expect(underscoreHits.map((hit) => hit.id)).toEqual([underscore]);
  }));

it("honors the result limit", async () =>
  withTestDb(async (db) => {
    const { item } = await source(db);
    for (let index = 0; index < 4; index += 1)
      await item({
        title: `分数知识点 ${index}`,
        summary: "总结",
        updatedAt: `2026-04-0${index + 1}T00:00:00Z`,
      });

    const hits = await searchPublishedKnowledge(db, {
      keywords: "分数",
      limit: 2,
    });
    expect(hits).toHaveLength(2);
    expect(hits.map((hit) => hit.title)).toEqual([
      "分数知识点 3",
      "分数知识点 2",
    ]);
  }));

it("matches a question that contains a published title", async () =>
  withTestDb(async (db) => {
    const { item } = await source(db);
    const addition = await item({
      title: "异分母分数加法",
      summary: "先通分再相加",
    });
    await item({ title: "三角形内角和", summary: "三个内角相加为180度" });

    const hits = await searchPublishedKnowledge(db, {
      keywords: "怎么做异分母分数加法",
      limit: 5,
    });
    expect(hits[0]?.id).toBe(addition);
    expect(hits.map((hit) => hit.title)).not.toContain("三角形内角和");
  }));

it("returns only the public fields of each hit", async () =>
  withTestDb(async (db) => {
    const { item } = await source(db);
    await item({ title: "等腰三角形", summary: "两底角相等" });
    const hit = (
      await searchPublishedKnowledge(db, { keywords: "等腰", limit: 5 })
    )[0]!;
    expect(Object.keys(hit).sort()).toEqual(["id", "summary", "title"]);
  }));

it("queues published versions once and skips stale jobs before contacting the embedding provider", async () =>
  withTestDb(async (db) => {
    const { KnowledgeEmbeddingService } =
      await import("../../apps/server/src/modules/knowledge-base/embedding.js");
    const { KnowledgeBaseService } =
      await import("../../apps/server/src/modules/knowledge-base/service.js");
    const { JobQueue } = await import("../../apps/server/src/jobs/queue.js");
    const admin = await new AuthService(db).createAdmin(
      "embedding-admin",
      password,
    );
    const calls: string[][] = [];
    const semantic = new KnowledgeEmbeddingService(db, {
      model: "test",
      dimensions: 3,
      embed: async (texts: string[]) => (
        calls.push(texts),
        texts.map(() => [1, 0, 0])
      ),
    });
    const knowledge = new KnowledgeBaseService(
      db,
      new JobQueue(db),
      false,
      semantic,
    );
    const draft = await knowledge.createDraft(admin, {
      title: "等值分数",
      summary: "分子分母同比扩大",
    });
    expect(
      (
        await db.pool.query(
          "SELECT id FROM jobs WHERE kind='knowledge.embedding'",
        )
      ).rowCount,
    ).toBe(0);
    const [published] = await knowledge.publishItems(admin, [draft.id]);
    const {
      rows: [job],
    } = await db.pool.query(
      "SELECT payload FROM jobs WHERE kind='knowledge.embedding'",
    );
    expect(job.payload).toMatchObject({
      itemId: draft.id,
      versionId: published?.versionId,
    });
    await semantic.index(job.payload, AbortSignal.timeout(5000));
    await semantic.index(job.payload, AbortSignal.timeout(5000));
    expect(calls).toHaveLength(1);
    await knowledge.withdrawItems(admin, [draft.id]);
    await semantic.index(job.payload, AbortSignal.timeout(5000));
    expect(calls).toHaveLength(1);
    expect(
      await searchPublishedKnowledge(
        db,
        { keywords: "等值分数", semanticTopic: "同值分数" },
        semantic,
      ),
    ).toEqual([]);
  }));

it("retains the keyword results when the embedding request fails", async () =>
  withTestDb(async (db) => {
    const { KnowledgeEmbeddingService } =
      await import("../../apps/server/src/modules/knowledge-base/embedding.js");
    const { item } = await source(db);
    const id = await item({
      title: "等值分数",
      summary: "分子与分母乘以同一个非零数",
    });
    const semantic = new KnowledgeEmbeddingService(db, {
      model: "failed",
      dimensions: 3,
      embed: async () => {
        throw Error("timeout");
      },
    });
    const nearest = vi
      .spyOn(semantic, "nearest")
      .mockRejectedValue(new Error("timeout"));
    expect(
      await searchPublishedKnowledge(
        db,
        { keywords: "等值分数", semanticTopic: "同值分数" },
        semantic,
      ),
    ).toMatchObject([{ id }]);
    expect(nearest).toHaveBeenCalledOnce();
  }));

it.skipIf(process.env.TEST_PGVECTOR !== "true")(
  "finds a semantic-only result through pgvector and excludes withdrawn versions",
  async () =>
    withTestDb(async (db) => {
      const { KnowledgeEmbeddingService } =
        await import("../../apps/server/src/modules/knowledge-base/embedding.js");
      const { KnowledgeBaseService } =
        await import("../../apps/server/src/modules/knowledge-base/service.js");
      const { JobQueue } = await import("../../apps/server/src/jobs/queue.js");
      const admin = await new AuthService(db).createAdmin(
        "semantic-admin",
        password,
      );
      const embed = vi.fn(async (texts: string[]) =>
        texts.map((text) =>
          text.includes("等值分数") || text === "同值有理数"
            ? [1, 0, 0]
            : [0, 1, 0],
        ),
      );
      const semantic = new KnowledgeEmbeddingService(db, {
        model: "vector-test",
        dimensions: 3,
        embed,
      });
      const knowledge = new KnowledgeBaseService(
        db,
        new JobQueue(db),
        false,
        semantic,
      );
      const query = { keywords: "同值有理数", semanticTopic: "同值有理数" };
      expect(await searchPublishedKnowledge(db, query, semantic)).toEqual([]);
      expect(embed).not.toHaveBeenCalled();
      const relevant = await knowledge.createDraft(admin, {
        title: "等值分数",
        summary: "分子分母同比扩大",
      });
      const unrelated = await knowledge.createDraft(admin, {
        title: "直角",
        summary: "角度九十度",
      });
      await knowledge.publishItems(admin, [relevant.id, unrelated.id]);
      const jobs = (
        await db.pool.query(
          "SELECT payload FROM jobs WHERE kind='knowledge.embedding'",
        )
      ).rows;
      for (const job of jobs)
        await semantic.index(job.payload, AbortSignal.timeout(5000));
      expect(await searchPublishedKnowledge(db, query, semantic)).toMatchObject(
        [{ id: relevant.id, versionId: expect.any(String) }],
      );
      await knowledge.withdrawItems(admin, [relevant.id]);
      expect(await searchPublishedKnowledge(db, query, semantic)).toEqual([]);
    }),
);
