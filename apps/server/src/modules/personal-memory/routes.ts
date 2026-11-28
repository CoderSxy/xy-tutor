import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AuthService } from "../auth/service.js";
import { scopeForRequest } from "../learning/routes.js";
import type { PersonalMemoryService } from "./service.js";

export function registerPersonalMemory(
  app: FastifyInstance,
  auth: AuthService,
  memory: PersonalMemoryService,
) {
  const path = "/api/personal-memory";
  app.get(path, async (req) => memory.read(await scopeForRequest(auth, req)));
  app.patch(path, async (req) =>
    memory.setEnabled(
      await scopeForRequest(auth, req),
      z.object({ enabled: z.boolean() }).strict().parse(req.body).enabled,
    ),
  );
  app.put(path + "/profile", async (req) =>
    memory.saveProfile(await scopeForRequest(auth, req), req.body),
  );
  app.delete(path, async (req) =>
    memory.remove(await scopeForRequest(auth, req)),
  );
  app.delete(path + "/:id", async (req) =>
    memory.remove(
      await scopeForRequest(auth, req),
      z.object({ id: z.uuid() }).parse(req.params).id,
    ),
  );
}
