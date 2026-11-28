import { z } from "zod";
import { createDb } from "../../../../packages/db/src/client.js";
import {
  createEmbeddingProvider,
  KnowledgeEmbeddingService,
} from "../modules/knowledge-base/embedding.js";

const batchSize = z.coerce
  .number()
  .int()
  .min(1)
  .max(100)
  .parse(process.argv[2] ?? 20);
const provider = createEmbeddingProvider(process.env);
if (!provider || !process.env.DATABASE_URL)
  throw Error(
    "Enable the knowledge embedding provider and configure DATABASE_URL",
  );

const db = createDb(process.env.DATABASE_URL);
try {
  const queued = await new KnowledgeEmbeddingService(
    db,
    provider,
  ).enqueuePublished(batchSize);
  console.log(JSON.stringify({ queued, batchSize }));
} finally {
  await db.close();
}
