import { it, expect } from "vitest";
import { withTestDb } from "../helpers/database.js";
import { catalogFixture } from "../helpers/catalog.js";
import { MistakeService } from "../../apps/server/src/modules/learning/mistakes.js";
import { MaterialService } from "../../apps/server/src/modules/materials/service.js";
import { TaskService } from "../../apps/server/src/modules/learning/tasks.js";
it("confirms selected private questions and preserves cross-page sources and teacher annotations", async () =>
  withTestDb(async (db) => {
    const f = await catalogFixture(db);
    const r = await f.publish("人教版", "通分");
    const upload = await f.uploads.create(f.scope.actor, {
      studentId: f.scope.studentId,
      purpose: "student_material",
      name: "试卷.pdf",
      size: 100,
      contentType: "application/pdf",
    });
    f.store.put(upload.key, {
      size: 100,
      contentType: "application/pdf",
      prefix: Buffer.from("%PDF-1.7"),
    });
    await f.uploads.complete(f.scope.actor, upload.fileId);
    const s = new MaterialService(db, f.auth, f.uploads, f.catalog);
    const m = await s.create(f.scope, {
      fileId: upload.fileId,
      type: "exam",
      revisionId: r.id,
    });
    await s.saveExtraction(m.id, {
      pages: [
        { pdfPageIndex: 0, text: "题目和答案", status: "ready" },
        { pdfPageIndex: 1, text: "续页", status: "ready" },
      ],
      questions: [
        {
          candidateId: "one",
          stem: "1/2+1/2=?",
          studentAnswer: "2",
          teacherAnnotation: "错误",
          sources: [
            { pageIndex: 0, bbox: [0, 0, 1, 1] },
            { pageIndex: 1, bbox: [0, 0, 1, 1] },
          ],
        },
        {
          candidateId: "two",
          stem: "另一道题",
          sources: [{ pageIndex: 1, bbox: [0, 0, 1, 1] }],
        },
      ],
    });
    const extracted = await s.getExtraction(f.scope, m.id);
    const result = await s.confirm(f.scope, {
      materialId: m.id,
      extractionVersion: extracted.version,
      questions: [
        {
          candidateIds: ["one"],
          stem: "1/2+1/2=?",
          studentAnswer: "2",
          teacherAnnotation: "错误",
          sources: [
            { pageIndex: 0, bbox: [0, 0, 1, 1] },
            { pageIndex: 1, bbox: [0, 0, 1, 1] },
          ],
        },
      ],
    });
    expect(result.questionVersionIds).toHaveLength(1);
    expect(await new MistakeService(db, f.auth).list(f.scope)).toEqual([]);
    expect((await db.pool.query("SELECT answer FROM attempts")).rows).toEqual([
      { answer: "2" },
    ]);
    expect(
      (await db.pool.query("SELECT count(*)::int AS n FROM question_sources"))
        .rows[0].n,
    ).toBe(2);
    const task = await new TaskService(db, f.auth, f.catalog).create(f.scope, {
      revisionId: r.id,
      kind: "material_tutoring",
    });
    await s.attachToTask(f.scope, task.id, result.questionVersionIds);
    expect(
      (await db.pool.query("SELECT count(*)::int AS n FROM task_items")).rows[0]
        .n,
    ).toBe(1);
  }));
it("keeps revisions when correcting confirmed recognition and prevents duplicate confirmation", async () =>
  withTestDb(async (db) => {
    const f = await catalogFixture(db);
    const r = await f.publish("人教版", "通分");
    const file = await f.uploads.create(f.scope.actor, {
      studentId: f.scope.studentId,
      purpose: "student_material",
      name: "题目.pdf",
      size: 100,
      contentType: "application/pdf",
    });
    f.store.put(file.key, {
      size: 100,
      contentType: "application/pdf",
      prefix: Buffer.from("%PDF-1.7"),
    });
    await f.uploads.complete(f.scope.actor, file.fileId);
    const s = new MaterialService(db, f.auth, f.uploads, f.catalog);
    const m = await s.create(f.scope, {
      fileId: file.fileId,
      type: "mistake",
      revisionId: r.id,
    });
    await s.saveExtraction(m.id, {
      pages: [{ pdfPageIndex: 0, text: "题目", status: "ready" }],
      questions: [
        {
          candidateId: "one",
          stem: "原识别",
          sources: [{ pageIndex: 0, bbox: [0, 0, 1, 1] }],
        },
      ],
    });
    const e = await s.getExtraction(f.scope, m.id);
    const input = {
      materialId: m.id,
      extractionVersion: e.version,
      questions: [
        {
          candidateIds: ["one"],
          stem: "确认题干",
          sources: [{ pageIndex: 0, bbox: [0, 0, 1, 1] }],
        },
      ],
    };
    const a = await s.confirm(f.scope, input);
    const b = await s.confirm(f.scope, input);
    expect(a.questionVersionIds).toEqual(b.questionVersionIds);
    expect(await new MistakeService(db, f.auth).list(f.scope, { origin: "uploaded" }))
      .toMatchObject([{ questionVersionId: a.questionVersionIds[0], originCategory: "uploaded" }]);
    const q = (
      await db.pool.query(
        "SELECT question_id FROM question_versions WHERE id=$1",
        [a.questionVersionIds[0]],
      )
    ).rows[0].question_id;
    await s.correctQuestion(f.scope, {
      questionId: q,
      expectedVersion: 1,
      stem: "更正后的题干",
    });
    expect(
      (
        await db.pool.query(
          "SELECT stem FROM question_versions WHERE question_id=$1 ORDER BY version_no",
          [q],
        )
      ).rows.map((x) => x.stem),
    ).toEqual(["确认题干", "更正后的题干"]);
  }));
