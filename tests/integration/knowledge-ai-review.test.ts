import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { withTestDb } from "../helpers/database.js";
import { catalogFixture } from "../helpers/catalog.js";
import type { ModelGateway } from "../../apps/server/src/agent/provider.js";
import { KnowledgeBaseService } from "../../apps/server/src/modules/knowledge-base/service.js";
import {
  KNOWLEDGE_REVIEW_JOB,
  KnowledgeAiReviewService,
} from "../../apps/server/src/modules/knowledge-base/ai-review.js";
import { JobQueue } from "../../apps/server/src/jobs/queue.js";
import { parseKnowledgeRun } from "../../apps/server/src/jobs/knowledge-parse-job.js";

async function fixtures(db: Parameters<Parameters<typeof withTestDb>[0]>[0]) {
  const { admin, scope, uploads } = await catalogFixture(db);
  const complete = vi.fn<(_: unknown) => Promise<{ text: string }>>();
  const gateway = {
    runtime: { model: { id: "fixture-model" } },
    complete,
  } as unknown as ModelGateway;
  const queue = new JobQueue(db);
  const review = new KnowledgeAiReviewService(db, gateway);
  const knowledge = new KnowledgeBaseService(db, queue, true);
  const draft = (summary = "分母相同再相加") =>
    knowledge.createDraft(admin, { title: "分数加法", summary });
  const claim = async () => {
    const job = await queue.claim("test", new Date(), [KNOWLEDGE_REVIEW_JOB]);
    expect(job).not.toBeNull();
    return job!;
  };
  const execute = async () => {
    const job = await claim();
    await review.execute(job, new AbortController().signal);
    await queue.finish(job.id, job.leaseToken, {});
  };
  return {
    admin,
    scope,
    uploads,
    review,
    knowledge,
    gateway,
    complete,
    queue,
    draft,
    claim,
    execute,
  };
}

it("leaves publication to administrators and invalidates old content reviews", async () =>
  withTestDb(async (db) => {
    const f = await fixtures(db);
    const item = await f.draft();
    expect(item.aiStatus).toBe("unreviewed");
    const data = { itemIds: [item.id], requestKey: randomUUID() };
    await expect(f.review.create(f.scope.actor, data)).rejects.toMatchObject({
      status: 403,
    });
    const run = await f.review.create(f.admin, data, false);
    expect((await f.review.create(f.admin, data, false)).id).toBe(run.id);
    f.complete.mockResolvedValue({
      text: JSON.stringify({
        verdict: "fail",
        issues: [{ code: "accuracy", detail: "请核对表述" }],
      }),
    });
    await f.execute();
    expect(
      (
        await f.knowledge.listItems(f.admin, {
          aiStatus: "fail",
          limit: 10,
          offset: 0,
        })
      ).total,
    ).toBe(1);
    await expect(f.knowledge.readPublished(item.id)).rejects.toMatchObject({
      status: 404,
    });
    await f.knowledge.updateItem(f.admin, item.id, {
      title: item.title,
      summary: "先通分，再相加",
    });
    expect(
      (
        await f.knowledge.listItems(f.admin, {
          aiStatus: "stale",
          limit: 10,
          offset: 0,
        })
      ).total,
    ).toBe(1);
    await f.knowledge.publishItems(f.admin, [item.id], "管理员已核对");
    expect(await f.knowledge.readPublished(item.id)).toMatchObject({
      summary: "先通分，再相加",
    });
    expect((await f.review.history(f.admin, item.id))[0]).toMatchObject({
      status: "fail",
      model: "fixture-model",
    });
  }));

it("keeps a failed AI verdict visible when an administrator publishes the same content", async () =>
  withTestDb(async (db) => {
    const f = await fixtures(db);
    const item = await f.draft();
    await f.review.create(f.admin, {
      itemIds: [item.id],
      requestKey: randomUUID(),
    });
    f.complete.mockResolvedValue({
      text: '{"verdict":"fail","issues":[{"code":"accuracy","detail":"请核对原文"}]}',
    });
    await f.execute();
    await f.knowledge.publishItems(f.admin, [item.id], "管理员确认原文");
    expect(await f.knowledge.readPublished(item.id)).toMatchObject({
      summary: item.summary,
    });
    expect(
      await f.knowledge.listItems(f.admin, { limit: 10, offset: 0 }),
    ).toMatchObject({
      items: [{ id: item.id, status: "published", aiStatus: "fail" }],
    });
  }));

it("allows normal jobs while another worker holds the only AI review lease", async () =>
  withTestDb(async (db) => {
    const f = await fixtures(db);
    const first = await f.draft();
    const second = await f.draft();
    for (const itemId of [first.id, second.id])
      await f.review.create(f.admin, {
        itemIds: [itemId],
        requestKey: randomUUID(),
      });
    const claims = await Promise.all(
      [1, 2].map((id) =>
        f.queue.claim(String(id), new Date(), [KNOWLEDGE_REVIEW_JOB]),
      ),
    );
    expect(claims.filter(Boolean)).toHaveLength(1);
    const normal = await f.queue.enqueue(db.pool, {
      kind: "learning.mistake-sync",
      dedupeKey: randomUUID(),
      payload: {},
    });
    expect(
      await f.queue.claim("normal", new Date(), [
        KNOWLEDGE_REVIEW_JOB,
        "learning.mistake-sync",
      ]),
    ).toMatchObject({ id: normal });
  }));

it("resumes an expired lease and records a model failure only after the final attempt", async () =>
  withTestDb(async (db) => {
    const f = await fixtures(db);
    const item = await f.draft();
    const run = await f.review.create(f.admin, {
      itemIds: [item.id],
      requestKey: randomUUID(),
    });
    const lost = await f.claim();
    await db.pool.query(
      "UPDATE jobs SET lease_expires_at=now()-interval '1 second' WHERE id=$1",
      [lost.id],
    );
    const retried = await f.claim();
    expect(retried).toMatchObject({ id: lost.id, attempts: 2 });
    f.complete.mockResolvedValue({ text: "invalid model response" });
    await expect(
      f.review.execute(retried, new AbortController().signal),
    ).rejects.toThrow();
    expect(await f.review.history(f.admin, item.id)).toEqual([]);
    await f.queue.fail(
      retried.id,
      retried.leaseToken,
      "PROCESSING_FAILED",
      new Date(Date.now() - 20000),
    );
    await f.execute();
    expect(await f.review.get(f.admin, run.id)).toMatchObject({
      status: "completed",
      outcomes: { error: 1 },
    });
    expect(await f.review.history(f.admin, item.id)).toMatchObject([
      { phase: "error", status: "error" },
    ]);
  }));

it("generates one independent repair and recheck before explicit adoption", async () =>
  withTestDb(async (db) => {
    const f = await fixtures(db);
    const item = await f.draft("计算 $1/x");
    await f.knowledge.publishItems(f.admin, [item.id]);
    const run = await f.review.create(f.admin, {
      itemIds: [item.id],
      requestKey: randomUUID(),
    });
    f.complete
      .mockResolvedValueOnce({ text: '{"verdict":"pass","issues":[]}' })
      .mockResolvedValueOnce({
        text: '{"title":"分数加法","summary":"计算 $1/x$"}',
      })
      .mockResolvedValueOnce({ text: '{"verdict":"pass","issues":[]}' });
    await f.execute();
    await f.execute();
    await f.execute();
    expect(f.complete).toHaveBeenCalledTimes(3);
    expect(await f.review.get(f.admin, run.id)).toMatchObject({
      outcomes: { repair_ready: 1 },
    });
    expect(
      (
        await f.knowledge.listItems(f.admin, {
          aiStatus: "pass",
          limit: 10,
          offset: 0,
        })
      ).total,
    ).toBe(0);
    const log = await f.review.history(f.admin, item.id);
    expect(log.map((event) => event.phase)).toEqual([
      "recheck",
      "repair",
      "review",
    ]);
    expect(log[0]?.status).toBe("pass");
    expect(await f.knowledge.readPublished(item.id)).toMatchObject({
      summary: "计算 $1/x",
    });
    const adoption = await f.review.adopt(f.admin, log[1]!.id);
    expect(adoption.itemId).not.toBe(item.id);
    await expect(
      f.knowledge.readPublished(adoption.itemId),
    ).rejects.toMatchObject({ status: 404 });
    expect(await f.knowledge.readPublished(item.id)).toMatchObject({
      summary: "计算 $1/x",
    });
  }));

it("pauses between steps, resumes with remaining targets, and rejects an in-flight result after cancellation", async () =>
  withTestDb(async (db) => {
    const f = await fixtures(db);
    const first = await f.draft();
    const second = await f.draft();
    const run = await f.review.create(f.admin, {
      itemIds: [first.id, second.id],
      requestKey: randomUUID(),
    });
    f.complete.mockImplementationOnce(async () => {
      await f.review.action(f.admin, run.id, "pause");
      return { text: '{"verdict":"pass","issues":[]}' };
    });
    await f.execute();
    expect(await f.review.get(f.admin, run.id)).toMatchObject({
      status: "paused",
      processed: 1,
    });
    expect(
      await f.queue.claim("test", new Date(), [KNOWLEDGE_REVIEW_JOB]),
    ).toBeNull();
    await f.review.action(f.admin, run.id, "resume");
    f.complete.mockImplementationOnce(async () => {
      await f.review.action(f.admin, run.id, "cancel");
      return { text: '{"verdict":"pass","issues":[]}' };
    });
    await f.execute();
    expect(await f.review.get(f.admin, run.id)).toMatchObject({
      status: "cancelled",
      processed: 1,
    });
    const logs = await Promise.all([
      f.review.history(f.admin, first.id),
      f.review.history(f.admin, second.id),
    ]);
    expect(logs.flat()).toHaveLength(1);
  }));

it("automatically queues the parsed draft once for an opted-in upload", async () =>
  withTestDb(async (db) => {
    const f = await fixtures(db);
    f.complete.mockResolvedValue({
      text: '{"items":[{"title":"分数","summary":"比较分数大小"}]}',
    });
    const batch = await f.knowledge.createBatch(f.admin, {
      text: "分数大小比较",
      autoAiReview: true,
    });
    const runId = batch.latestRun!.id;
    const parse = () =>
      parseKnowledgeRun(
        db,
        f.gateway,
        f.uploads,
        runId,
        new AbortController().signal,
        { aiReview: f.review },
      );
    await parse();
    await parse();
    expect(await f.review.list(f.admin, 10, 0)).toMatchObject([
      { total: 1, processed: 0 },
    ]);
  }));
