import type { KnowledgeAiReviewService } from "./ai-review.js";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireSession } from "../auth/routes.js";
import {
  itemIdsInput,
  listItemsQuery,
  reparsePromptInput,
  type KnowledgeBaseService,
} from "./service.js";

const pageInput = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});

export function registerKnowledgeBase(
  app: FastifyInstance,
  service: KnowledgeBaseService,
  aiReview?: KnowledgeAiReviewService,
) {
  app.post("/api/admin/knowledge/batches", async (req) =>
    service.createBatch(requireSession(req).actor, req.body),
  );
  app.get("/api/admin/knowledge/batches", async (req) =>
    service.listBatches(requireSession(req).actor, pageInput.parse(req.query)),
  );
  app.get("/api/admin/knowledge/batches/:id", async (req) =>
    service.getBatch(
      requireSession(req).actor,
      z.object({ id: z.uuid() }).parse(req.params).id,
    ),
  );
  app.get("/api/admin/knowledge/items", async (req) =>
    service.listItems(
      requireSession(req).actor,
      listItemsQuery.parse(req.query),
    ),
  );
  app.post("/api/admin/knowledge/items/drafts", async (req) =>
    service.createDraft(requireSession(req).actor, req.body),
  );
  app.post("/api/admin/knowledge/items/withdraw", async (req) => {
    await service.withdrawItems(
      requireSession(req).actor,
      itemIdsInput.parse(req.body).ids,
    );
    return { ok: true };
  });
  app.get("/api/knowledge/items/:id", async (req) => {
    requireSession(req);
    return service.readPublished(
      z.object({ id: z.uuid() }).parse(req.params).id,
    );
  });
  app.patch("/api/admin/knowledge/items/:id", async (req) =>
    service.updateItem(
      requireSession(req).actor,
      z.object({ id: z.uuid() }).parse(req.params).id,
      req.body,
    ),
  );
  app.post("/api/admin/knowledge/items/discard", async (req) =>
    service.discardItems(
      requireSession(req).actor,
      itemIdsInput.parse(req.body).ids,
    ),
  );
  app.post("/api/admin/knowledge/items/publish", async (req) => {
    const { ids, note, expectedAiPass } = itemIdsInput
      .extend({
        note: z.string().trim().max(600).optional(),
        expectedAiPass: z.record(z.uuid(), z.uuid()).optional(),
      })
      .refine(({ ids, expectedAiPass }) =>
        Object.keys(expectedAiPass ?? {}).every((id) => ids.includes(id)),
      )
      .parse(req.body);
    return service.publishItems(
      requireSession(req).actor,
      ids,
      note,
      expectedAiPass,
    );
  });
  if (aiReview) {
    const base = "/api/admin/knowledge";
    const id = (params: unknown) => z.object({ id: z.uuid() }).parse(params).id;
    app.post(base + "/ai-reviews", async (req) =>
      aiReview.create(requireSession(req).actor, req.body),
    );
    app.get(base + "/ai-reviews", async (req) => {
      const { limit, offset } = pageInput.parse(req.query);
      return aiReview.list(requireSession(req).actor, limit, offset);
    });
    app.get(base + "/ai-reviews/:id", async (req) =>
      aiReview.get(requireSession(req).actor, id(req.params)),
    );
    app.post(base + "/ai-reviews/:id/actions", async (req) =>
      aiReview.action(
        requireSession(req).actor,
        id(req.params),
        z
          .object({ action: z.enum(["pause", "resume", "cancel"]) })
          .strict()
          .parse(req.body).action,
      ),
    );
    app.post(base + "/items/:id/ai-review", async (req) =>
      aiReview.create(
        requireSession(req).actor,
        {
          itemIds: [id(req.params)],
          ...z.object({ requestKey: z.uuid() }).strict().parse(req.body),
        },
        false,
      ),
    );
    app.get(base + "/items/:id/ai-reviews", async (req) =>
      aiReview.history(
        requireSession(req).actor,
        id(req.params),
        z.object({ runId: z.uuid().optional() }).strict().parse(req.query)
          .runId,
      ),
    );
    app.post(base + "/ai-repairs/:id/adopt", async (req) =>
      aiReview.adopt(requireSession(req).actor, id(req.params)),
    );
  }
  app.post("/api/admin/knowledge/batches/:id/reparse", async (req) =>
    service.reparseBatch(
      requireSession(req).actor,
      z.object({ id: z.uuid() }).parse(req.params).id,
      reparsePromptInput.parse(req.body),
    ),
  );
  app.post("/api/admin/knowledge/items/:id/reparse", async (req) =>
    service.reparsePublished(
      requireSession(req).actor,
      z.object({ id: z.uuid() }).parse(req.params).id,
      reparsePromptInput.parse(req.body),
    ),
  );
}
