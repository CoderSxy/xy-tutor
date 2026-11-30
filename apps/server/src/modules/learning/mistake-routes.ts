import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  mistakeListQuerySchema,
  type MistakeListQuery,
} from "../../../../../packages/contracts/src/mistakes.js";
import type { MistakeRelatedDTO } from "../../../../../packages/contracts/src/question-bank.js";
import type { KnowledgeEmbeddingService } from "../knowledge-base/embedding.js";
import type { QuestionEmbeddingService } from "../question-bank/embedding.js";
import type { MistakeService } from "./mistakes.js";
import { CorrectionService } from "./corrections.js";
import { scopeForRequest } from "./routes.js";
export function registerMistakes(
  app: FastifyInstance,
  s: MistakeService,
  related?: {
    questionEmbedding: QuestionEmbeddingService;
    knowledgeEmbedding?: KnowledgeEmbeddingService;
  },
) {
  const id = z.object({ id: z.uuid() });
  app.get("/api/mistakes", async (req) => {
    const query = mistakeListQuerySchema.parse(req.query) as MistakeListQuery;
    const raw = (req.query ?? {}) as Record<string, unknown>;
    const scope = await scopeForRequest(s.auth, req);
    const filter = {
      includeArchived: query.includeArchived,
      questionId: query.questionId,
      origin: query.origin,
      status: query.status,
    };
    if ("page" in raw || "pageSize" in raw)
      return s.listPage(scope, {
        ...filter,
        page: query.page ?? 1,
        pageSize: query.pageSize ?? 20,
      });
    return s.list(scope, filter);
  });
  app.post("/api/mistakes", async (req) =>
    s.add(await scopeForRequest(s.auth, req), req.body),
  );
  app.get("/api/mistakes/:id", async (req) =>
    s.get(await scopeForRequest(s.auth, req), id.parse(req.params).id),
  );
  app.get("/api/mistakes/:id/history", async (req) =>
    s.history(await scopeForRequest(s.auth, req), id.parse(req.params).id),
  );
  app.post("/api/mistakes/:id/start", async (req) =>
    s.start(await scopeForRequest(s.auth, req), id.parse(req.params).id),
  );
  app.get("/api/mistakes/:id/related", async (req): Promise<MistakeRelatedDTO> => {
    const scope = await scopeForRequest(s.auth, req);
    const mistake = await s.get(scope, id.parse(req.params).id);
    if (!related) return { knowledge: [], questions: [] };
    const skillRow = (
      await s.db.pool.query<{ skill_id: string }>(
        `SELECT l.skill_id FROM question_bank_entries e
         JOIN question_skill_links l ON l.entry_id = e.id AND l.is_primary
         WHERE e.question_version_id = $1 LIMIT 1`,
        [mistake.questionVersionId],
      )
    ).rows[0];
    const [knowledgeHits, questions] = await Promise.all([
      related.knowledgeEmbedding
        ? related.knowledgeEmbedding.nearest(mistake.stem.slice(0, 70), 2).catch(() => [])
        : Promise.resolve([]),
      related.questionEmbedding.findSimilar(mistake.stem, {
        limit: 3,
        excludeVersionIds: [mistake.questionVersionId],
        skillId: skillRow?.skill_id ?? null,
      }),
    ]);
    let knowledge = knowledgeHits.map(({ id: kId, title, summary }) => ({
      id: kId,
      title,
      summary,
    }));
    if (!knowledge.length && skillRow?.skill_id) {
      const linked = await s.db.pool.query<{ id: string; title: string; summary: string }>(
        `SELECT ki.id, ki.title, ki.summary
           FROM skill_content_links scl
           JOIN knowledge_items ki ON ki.id = scl.knowledge_item_id
          WHERE scl.skill_id = $1 AND ki.status = 'published'
          LIMIT 2`,
        [skillRow.skill_id],
      );
      knowledge = linked.rows;
    }
    return { knowledge, questions };
  });
  app.post("/api/evidence/invalidate", async (req) => {
    await new CorrectionService(s).invalidate(
      await scopeForRequest(s.auth, req),
      z
        .object({ evidenceId: z.uuid(), reason: z.string() })
        .strict()
        .parse(req.body),
    );
    return { ok: true };
  });
}
