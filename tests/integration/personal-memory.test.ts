import { AssessmentService } from "../../apps/server/src/modules/learning/assessments.js";
import { summaryHandler } from "../../apps/server/src/jobs/summary-job.js";
import { catalogFixture } from "../helpers/catalog.js";
import { TaskService } from "../../apps/server/src/modules/learning/tasks.js";
import { MessageService } from "../../apps/server/src/modules/conversations/messages.js";
import { SummaryService } from "../../apps/server/src/modules/learning/summaries.js";
import {
  PersonalMemoryService,
  personalMemoryHandler,
} from "../../apps/server/src/modules/personal-memory/service.js";
import { expect, it } from "vitest";
import { buildApp } from "../../apps/server/src/app.js";
import { loadConfig } from "../../apps/server/src/config.js";
import { AuthService } from "../../apps/server/src/modules/auth/service.js";
import { withTestDb } from "../helpers/database.js";
import { sessionCookie } from "../helpers/student-insights.js";

it("lets only the student manage opted-in memories", async () =>
  withTestDb(async (db) => {
    const auth = new AuthService(db);
    const admin = await auth.createAdmin("admin", "password-long");
    const student = async (login: string) => {
      const invitation = await auth.invite(admin, { login });
      await auth.activate({
        token: invitation.activationToken,
        password: "password-long",
      });
      return auth.login({ login, password: "password-long" });
    };
    const first = await student("student-one");
    const second = await student("student-two");
    const config = loadConfig({
      NODE_ENV: "test",
      PERSONAL_MEMORY_ENABLED: "true",
    });
    const app = buildApp({ database: db, config });
    const headers = {
      ...sessionCookie(first.sessionToken),
      origin: config.origin,
    };
    const url = "/api/personal-memory";
    try {
      expect((await app.inject({ url, headers })).json()).toMatchObject({
        enabled: false,
        items: [],
      });
      expect(
        (
          await app.inject({
            method: "PATCH",
            url,
            headers,
            payload: { enabled: true },
          })
        ).statusCode,
      ).toBe(200);
      const saved = await app.inject({
        method: "PUT",
        url: url + "/profile",
        headers,
        payload: { goal: "练习通分", preference: "多举例子" },
      });
      expect(saved.statusCode).toBe(200);
      expect(saved.json()).toMatchObject({
        enabled: true,
        profile: { goal: "练习通分", preference: "多举例子" },
      });
      const other = await app.inject({
        url: url + "?studentId=" + first.studentId,
        headers: sessionCookie(second.sessionToken),
      });
      expect(other.statusCode).toBe(404);
      const stopped = await app.inject({
        method: "PATCH",
        url,
        headers,
        payload: { enabled: false },
      });
      expect(stopped.json()).toMatchObject({ enabled: false, profile: null });
      expect(
        (await app.inject({ method: "DELETE", url, headers })).statusCode,
      ).toBe(200);
      expect((await app.inject({ url, headers })).json()).toMatchObject({
        enabled: false,
        items: [],
      });
    } finally {
      await app.close();
    }
  }));

it("deduplicates memory jobs and drops edited evidence and old generations", async () =>
  withTestDb(async (db) => {
    const f = await catalogFixture(db);
    const memory = new PersonalMemoryService(db);
    await memory.setEnabled(f.scope, true);
    const tasks = new TaskService(db, f.auth, f.catalog);
    const task = await tasks.create(f.scope, { kind: "free_question" });
    const messages = new MessageService(db, f.auth);
    const message = await messages.append(f.scope, {
      conversationId: task.conversationId,
      role: "user",
      content: "我希望多举例子",
    });
    const q = await tasks.addQuestion(f.scope, task.id, {
      stem: "只填数值：1+1=?",
      referenceAnswer: "2",
      role: "original",
    });
    const attempt = (
      await db.pool.query(
        "INSERT INTO attempts(student_id,task_id,question_version_id,request_key,answer) VALUES($1,$2,$3,'memory-answer','3') RETURNING id",
        [f.scope.studentId, task.id, q.questionVersionId],
      )
    ).rows[0];
    await db.pool.query(
      "INSERT INTO assessments(attempt_id,correctness,verification,hint_dependency,method,verifier_version,evidence) VALUES($1,'incorrect','verified','none','exact','test','{}')",
      [attempt.id],
    );
    await db.pool.query(
      "UPDATE learning_tasks SET status='completed' WHERE id=$1",
      [task.id],
    );
    await new SummaryService(db, f.auth, undefined, true).generate({
      taskId: task.id,
    });
    const {
      rows: [job],
    } = await db.pool.query(
      "SELECT id,kind,payload FROM jobs WHERE kind='learning.personal-memory'",
    );
    const run = () =>
      personalMemoryHandler(db)(
        { ...job, attempts: 1, leaseToken: "test" },
        AbortSignal.timeout(5000),
      );
    await run();
    await run();
    expect((await memory.read(f.scope)).items).toHaveLength(2);
    expect(await memory.context(f.scope)).toMatchObject({
      profile: { preference: "多举例子" },
      scenes: [{ skill: "本次练习", correct: 0, incorrect: 1 }],
    });
    await memory.saveProfile(f.scope, {
      goal: "理解加法",
      preference: "分步讲解",
    });
    expect(await memory.context(f.scope)).toMatchObject({
      profile: { preference: "分步讲解" },
    });
    await db.pool.query(
      "INSERT INTO evidence_invalidations(student_id,evidence_version_id,reason) VALUES($1,$2,'edited')",
      [f.scope.studentId, message.versionId],
    );
    expect(
      (await memory.read(f.scope)).items.filter((i) => i.kind === "preference"),
    ).toHaveLength(1);
    await memory.remove(f.scope);
    await run();
    expect(await memory.context(f.scope)).toBeUndefined();
  }));

it("refreshes an opted-in observation when a completed task is graded late", async () =>
  withTestDb(async (db) => {
    const f = await catalogFixture(db);
    const memory = new PersonalMemoryService(db);
    await memory.setEnabled(f.scope, true);
    const tasks = new TaskService(db, f.auth, f.catalog);
    const task = await tasks.create(f.scope, { kind: "free_question" });
    const question = await tasks.addQuestion(f.scope, task.id, {
      stem: "只填数值：1+1=?",
      referenceAnswer: "2",
      role: "original",
    });
    await db.pool.query(
      "INSERT INTO question_references(question_version_id,answer,answer_type,requires_working,verification,evidence) VALUES($1,'2','number',false,'verified','{}')",
      [question.questionVersionId],
    );
    const attempt = (
      await db.pool.query(
        "INSERT INTO attempts(student_id,task_id,question_version_id,request_key,answer) VALUES($1,$2,$3,'late-answer','3') RETURNING id",
        [f.scope.studentId, task.id, question.questionVersionId],
      )
    ).rows[0];
    await db.pool.query(
      "UPDATE learning_tasks SET status='completed' WHERE id=$1",
      [task.id],
    );
    const summaries = new SummaryService(db, f.auth, undefined, true);
    await summaries.generate({ taskId: task.id });
    const execute = async (
      kind: string,
      handler: ReturnType<typeof summaryHandler>,
    ) => {
      const {
        rows: [job],
      } = await db.pool.query(
        "SELECT id,kind,payload FROM jobs WHERE kind=$1 ORDER BY created_at DESC LIMIT 1",
        [kind],
      );
      expect(job).toBeDefined();
      await handler(
        { ...job, attempts: 1, leaseToken: "test" },
        AbortSignal.timeout(5000),
      );
    };
    await execute("learning.personal-memory", personalMemoryHandler(db));
    expect(await memory.context(f.scope)).toBeUndefined();
    const result = await new AssessmentService(
      db,
      f.auth,
      f.catalog,
    ).assessAttempt(f.scope, attempt.id);
    expect(result).toMatchObject({
      correctness: "incorrect",
      verification: "verified",
    });
    await execute("learning.summary", summaryHandler(summaries));
    await execute("learning.personal-memory", personalMemoryHandler(db));
    expect(await memory.context(f.scope)).toMatchObject({
      scenes: [{ correct: 0, incorrect: 1 }],
    });
    await memory.remove(f.scope);
    await execute("learning.summary", summaryHandler(summaries));
    await execute("learning.personal-memory", personalMemoryHandler(db));
    expect(await memory.context(f.scope)).toBeUndefined();
  }));
