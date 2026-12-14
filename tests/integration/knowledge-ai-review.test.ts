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
  const { admin, scope, uploads, store } = await catalogFixture(db);
  const complete = vi.fn<(_: unknown) => Promise<{ text: string }>>();
  const gateway = {
    runtime: { model: { id: "fixture-model" } },
    complete,
  } as unknown as ModelGateway;
  const queue = new JobQueue(db);
  const review = new KnowledgeAiReviewService(db, gateway, { store });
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
    store,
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

it("rejects changed drafts selected by AI verdict and preserves explicit human publication", async () =>
  withTestDb(async (db) => {
    const f = await fixtures(db);
    const item = await f.draft();
    f.complete.mockResolvedValue({ text: '{"verdict":"pass","issues":[]}' });
    const run = await f.review.create(f.admin, {
      itemIds: [item.id],
      requestKey: randomUUID(),
    });
    await f.execute();
    const selected = { [item.id]: run.id };
    await f.knowledge.updateItem(f.admin, item.id, {
      title: item.title,
      summary: "先通分",
    });
    await expect(
      f.knowledge.publishItems(f.admin, [item.id], undefined, selected),
    ).rejects.toMatchObject({ status: 409 });
    await expect(f.knowledge.readPublished(item.id)).rejects.toMatchObject({
      status: 404,
    });
    await f.knowledge.publishItems(f.admin, [item.id]);
    expect(await f.knowledge.readPublished(item.id)).toMatchObject({
      summary: "先通分",
    });
  }));

it("records a distinct stale event when the draft changes before the repair phase", async () =>
  withTestDb(async (db) => {
    const f = await fixtures(db);
    const item = await f.draft("计算 $1/x");
    const run = await f.review.create(f.admin, {
      itemIds: [item.id],
      requestKey: randomUUID(),
    });
    f.complete.mockResolvedValue({ text: '{"verdict":"pass","issues":[]}' });
    await f.execute();
    await f.knowledge.updateItem(f.admin, item.id, {
      title: item.title,
      summary: "计算 $1/y$",
    });
    await f.execute();
    expect(await f.review.get(f.admin, run.id)).toMatchObject({
      outcomes: { stale: 1 },
    });
    expect(await f.review.history(f.admin, item.id)).toMatchObject([
      { phase: "invalidate", status: "stale" },
      { phase: "review", status: "fail" },
    ]);
    expect(f.complete).toHaveBeenCalledTimes(1);
  }));

it("requires human confirmation when a replacement would publish an unreviewed inherited document", async () =>
  withTestDb(async (db) => {
    const f = await fixtures(db);
    const original = await f.knowledge.createDraft(f.admin, {
      title: "分数",
      summary: "原总结",
      document: {
        type: "doc",
        content: [
          { type: "paragraph", content: [{ type: "text", text: "原正文" }] },
        ],
      },
    });
    const [published] = await f.knowledge.publishItems(f.admin, [original.id]);
    const replacement = await f.knowledge.createDraft(f.admin, {
      title: "分数",
      summary: "新总结",
      replacesItemId: original.id,
      baseVersionId: published!.versionId,
    });
    const run = await f.review.create(f.admin, {
      itemIds: [replacement.id],
      requestKey: randomUUID(),
    });
    f.complete.mockResolvedValue({ text: '{"verdict":"pass","issues":[]}' });
    await f.execute();
    await expect(
      f.knowledge.publishItems(f.admin, [replacement.id], undefined, {
        [replacement.id]: run.id,
      }),
    ).rejects.toMatchObject({ status: 409 });
    await f.knowledge.publishItems(f.admin, [replacement.id]);
    expect(await f.knowledge.readPublished(original.id)).toMatchObject({
      summary: "新总结",
    });
  }));

it("recovers historical file evidence and sends unreadable source-backed items to human review", async () =>
  withTestDb(async (db) => {
    const f = await fixtures(db);
    const source = Buffer.from("分母相同，分子直接相加。");
    const file = await f.uploads.create(f.admin, {
      purpose: "knowledge_source",
      name: "分数.txt",
      size: source.length,
      contentType: "text/plain",
    });
    f.store.put(file.key, {
      size: source.length,
      contentType: "text/plain",
      prefix: source,
    });
    await f.uploads.complete(f.admin, file.fileId);
    const batch = await f.knowledge.createBatch(f.admin, {
      fileIds: [file.fileId],
    });
    const parseRunId = batch.latestRun!.id;
    await db.pool.query(
      "UPDATE knowledge_parse_runs SET status='succeeded' WHERE id=$1",
      [parseRunId],
    );
    const {
      rows: [item],
    } = await db.pool.query<{ id: string }>(
      "INSERT INTO knowledge_items(batch_id,parse_run_id,title,summary,status) VALUES($1,$2,'分数','同分母相加','pending_review') RETURNING id",
      [batch.id, parseRunId],
    );
    f.complete.mockResolvedValue({ text: '{"verdict":"pass","issues":[]}' });
    await f.review.create(f.admin, {
      itemIds: [item!.id],
      requestKey: randomUUID(),
    });
    await f.execute();
    expect(f.complete).toHaveBeenCalledWith(
      expect.objectContaining({
        context: expect.objectContaining({
          messages: [
            expect.objectContaining({
              content: expect.stringContaining(source.toString()),
            }),
          ],
        }),
      }),
      expect.any(AbortSignal),
    );

    await db.pool.query(
      "UPDATE knowledge_parse_runs SET review_source_text=NULL WHERE id=$1",
      [parseRunId],
    );
    const withoutStore = new KnowledgeAiReviewService(db, f.gateway);
    const second = await withoutStore.create(f.admin, {
      itemIds: [item!.id],
      requestKey: randomUUID(),
    });
    const job = await f.claim();
    await withoutStore.execute(job, new AbortController().signal);
    await f.queue.finish(job.id, job.leaseToken, {});
    expect(await withoutStore.get(f.admin, second.id)).toMatchObject({
      outcomes: { needs_human: 1 },
    });
    expect(f.complete).toHaveBeenCalledTimes(1);
  }));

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
