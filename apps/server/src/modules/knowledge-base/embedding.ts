import { z } from "zod";
import type { PoolClient } from "pg";
import { enqueueJob } from "../../jobs/queue.js";
import {
  inTransaction,
  type Database,
} from "../../../../../packages/db/src/client.js";
import type {
  KnowledgeDocument,
  KnowledgeSearchHit,
} from "../../../../../packages/contracts/src/knowledge-base.js";

export const KNOWLEDGE_EMBEDDING_JOB = "knowledge.embedding";
const CHUNKER_VERSION = 1;
const MAX_SEGMENTS = 5000;
const INDEX_BATCH = 8;
const QUERY_TIMEOUT = 550;

export type EmbeddingProvider = {
  model: string;
  dimensions: number;
  embed(texts: string[], signal: AbortSignal): Promise<number[][]>;
};

const apiResponse = z.object({
  data: z.array(
    z.object({
      index: z.number().int().nonnegative(),
      embedding: z.array(z.number()),
    }),
  ),
});

function validateVectors(
  vectors: number[][],
  count: number,
  dimensions: number,
) {
  if (
    vectors.length !== count ||
    vectors.some(
      (vector) =>
        !vector ||
        vector.length !== dimensions ||
        vector.some((value) => !Number.isFinite(Math.fround(value))) ||
        !vector.some((value) => Math.fround(value) !== 0),
    )
  )
    throw Error("INVALID_EMBEDDING");
  return vectors;
}

export function createEmbeddingProvider(
  env: NodeJS.ProcessEnv,
  fetcher = fetch,
): EmbeddingProvider | undefined {
  if (
    env.KNOWLEDGE_SEMANTIC_ENABLED !== "true" ||
    !env.KNOWLEDGE_EMBEDDING_API_KEY
  )
    return;
  const endpoint = new URL(
    env.KNOWLEDGE_EMBEDDING_URL ??
      "https://dashscope.aliyuncs.com/compatible-mode/v1/embeddings",
  );
  if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password)
    throw Error("Invalid embedding endpoint");
  const model = z
    .string()
    .min(1)
    .max(120)
    .parse(env.KNOWLEDGE_EMBEDDING_MODEL ?? "text-embedding-v4");
  const dimensions = z.coerce
    .number()
    .int()
    .min(1)
    .max(2048)
    .parse(env.KNOWLEDGE_EMBEDDING_DIMENSIONS ?? 1024);
  const apiKey = env.KNOWLEDGE_EMBEDDING_API_KEY;
  return {
    model,
    dimensions,
    async embed(texts, signal) {
      const response = await fetcher(endpoint, {
        method: "POST",
        redirect: "error",
        signal,
        headers: {
          Authorization: "Bearer " + apiKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model,
          input: texts,
          dimensions,
          encoding_format: "float",
        }),
      });
      if (!response.ok) throw Error("EMBEDDING_UNAVAILABLE");
      const records = apiResponse
        .parse(await response.json())
        .data.sort((a, b) => a.index - b.index);
      if (records.some((record, index) => record.index !== index))
        throw Error("INVALID_EMBEDDING");
      return validateVectors(
        records.map((record) => record.embedding),
        texts.length,
        dimensions,
      );
    },
  };
}

type Version = {
  id: string;
  title: string;
  summary: string;
  document: KnowledgeDocument | null;
  content_hash: string;
};

function* textParts(node: KnowledgeDocument): Generator<string> {
  if (node.attrs?.latex !== undefined) {
    yield String(node.attrs.latex);
    return;
  }
  if (node.text || node.attrs?.alt)
    yield* splitText(node.text ?? String(node.attrs?.alt));
  if (node.content) for (const child of node.content) yield* textParts(child);
}

function* splitText(text: string): Generator<string> {
  const chars = Array.from(text);
  for (let start = 0; start < chars.length; start += 600)
    yield chars.slice(start, start + 600).join("");
}

export function knowledgeSegments(
  version: Pick<Version, "title" | "summary" | "document">,
) {
  const paragraphs = [
    ...version.summary
      .split(/\n+/)
      .flatMap((paragraph) => [...splitText(paragraph)]),
    ...(version.document?.content ?? []).flatMap((node) => [
      ...textParts(node),
    ]),
  ]
    .map((value) => value.trim())
    .filter(Boolean);
  const chunks: string[] = [];
  let chunk = "";
  for (const paragraph of paragraphs) {
    if (chunk && chunk.length + paragraph.length > 750) {
      chunks.push(chunk);
      chunk = "";
    }
    chunk += (chunk ? "\n" : "") + paragraph;
  }
  if (chunk) chunks.push(chunk);
  return chunks.slice(0, 32).map((value) => version.title + "\n" + value);
}

const indexJobInput = z
  .object({
    itemId: z.uuid(),
    versionId: z.uuid(),
    model: z.string(),
    dimensions: z.number().int(),
  })
  .strict();

export class KnowledgeEmbeddingService {
  constructor(
    readonly db: Database,
    readonly provider: EmbeddingProvider,
  ) {}

  async enqueue(tx: PoolClient, itemId: string, versionId: string) {
    const { model, dimensions } = this.provider;
    return enqueueJob(tx, {
      kind: KNOWLEDGE_EMBEDDING_JOB,
      dedupeKey: `knowledge.embedding:${versionId}:${model}:${dimensions}:${CHUNKER_VERSION}`,
      payload: { itemId, versionId, model, dimensions },
    });
  }

  async index(input: unknown, signal: AbortSignal) {
    const job = indexJobInput.parse(input);
    const { model, dimensions } = this.provider;
    if (model !== job.model || dimensions !== job.dimensions)
      return { skipped: "configuration" };
    const key = [job.versionId, model, dimensions, CHUNKER_VERSION];
    const {
      rows: [version],
    } = await this.db.pool.query<Version>(
      `SELECT v.id,v.title,v.summary,v.document,v.content_hash
       FROM knowledge_items i JOIN knowledge_item_versions v ON v.id=i.current_version_id
       WHERE i.id=$2 AND i.status='published' AND v.id=$1`,
      [job.versionId, job.itemId],
    );
    if (!version) return { skipped: "stale" };
    if (
      (
        await this.db.pool.query(
          "SELECT 1 FROM knowledge_embeddings WHERE version_id=$1 AND model=$2 AND dimensions=$3 AND chunker_version=$4 LIMIT 1",
          key,
        )
      ).rowCount
    )
      return { skipped: "indexed" };
    const chunks = knowledgeSegments(version);
    const vectors: number[][] = [];
    for (let start = 0; start < chunks.length; start += INDEX_BATCH) {
      const batch = chunks.slice(start, start + INDEX_BATCH);
      vectors.push(
        ...validateVectors(
          await this.provider.embed(
            batch,
            AbortSignal.any([signal, AbortSignal.timeout(15000)]),
          ),
          batch.length,
          dimensions,
        ),
      );
    }

    return inTransaction(this.db, async (tx) => {
      const item = await tx.query(
        "SELECT 1 FROM knowledge_items WHERE id=$1 AND current_version_id=$2 AND status='published' FOR UPDATE",
        [job.itemId, job.versionId],
      );
      if (!item.rowCount) return { skipped: "stale" };
      await tx.query(
        "SELECT pg_advisory_xact_lock(hashtext('xy-tutor-knowledge-embeddings'))",
      );
      await tx.query(`DELETE FROM knowledge_embeddings e WHERE NOT EXISTS (
        SELECT 1 FROM knowledge_items i WHERE i.current_version_id=e.version_id AND i.status='published'
      )`);
      const {
        rows: [used],
      } = await tx.query<{ count: number }>(
        "SELECT count(*)::int AS count FROM knowledge_embeddings WHERE model=$1 AND dimensions=$2 AND chunker_version=$3",
        [model, dimensions, CHUNKER_VERSION],
      );
      if (used!.count + vectors.length > MAX_SEGMENTS)
        return { skipped: "capacity" };
      for (const [segment, vector] of vectors.entries()) {
        await tx.query(
          `INSERT INTO knowledge_embeddings(version_id,model,dimensions,chunker_version,content_hash,segment,embedding)
           VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`,
          [...key, version.content_hash, segment, vector],
        );
      }
      return { indexed: vectors.length };
    });
  }

  async nearest(topic: string, limit: number): Promise<KnowledgeSearchHit[]> {
    const cleaned = topic.trim();
    if (
      !/^[\p{Script=Han}a-zA-Z0-9 +−×÷=().、，-]{2,72}$/u.test(cleaned) ||
      /电话|住址|姓名|身份证|联系方式|\d{6,}/u.test(cleaned)
    )
      return [];
    const { model, dimensions } = this.provider;
    const {
      rows: [available],
    } = await this.db.pool.query(
      `SELECT 1 FROM pg_extension e JOIN pg_namespace n ON n.oid=e.extnamespace
       WHERE e.extname='vector' AND n.nspname='public'
       AND EXISTS (
         SELECT 1 FROM knowledge_embeddings k JOIN knowledge_items i ON i.current_version_id=k.version_id
         WHERE i.status='published' AND k.model=$1 AND k.dimensions=$2 AND k.chunker_version=$3
       )`,
      [model, dimensions, CHUNKER_VERSION],
    );
    if (!available) return [];
    const [vector] = validateVectors(
      await this.provider.embed([cleaned], AbortSignal.timeout(QUERY_TIMEOUT)),
      1,
      dimensions,
    );
    const hits = await this.db.pool.query<KnowledgeSearchHit>(
      `SELECT i.id,i.title,i.summary,i.current_version_id AS "versionId",
         min(e.embedding::public.vector OPERATOR(public.<=>) $1::real[]::public.vector) AS distance
       FROM knowledge_embeddings e JOIN knowledge_items i ON i.current_version_id=e.version_id
       WHERE i.status='published' AND e.model=$2 AND e.dimensions=$3 AND e.chunker_version=$4
       GROUP BY i.id
       HAVING min(e.embedding::public.vector OPERATOR(public.<=>) $1::real[]::public.vector) < 0.65
       ORDER BY distance,i.id LIMIT $5`,
      [vector, model, dimensions, CHUNKER_VERSION, limit],
    );
    return hits.rows.map(({ id, title, summary, versionId }) => ({
      id,
      title,
      summary,
      versionId,
    }));
  }

  async enqueuePublished(batchSize: number) {
    const { model, dimensions } = this.provider;
    return inTransaction(this.db, async (tx) => {
      const { rows } = await tx.query<{ id: string; version_id: string }>(
        `SELECT i.id,i.current_version_id AS version_id FROM knowledge_items i
         WHERE i.status='published' AND i.current_version_id IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM knowledge_embeddings e WHERE e.version_id=i.current_version_id
           AND e.model=$1 AND e.dimensions=$2 AND e.chunker_version=$3)
         AND NOT EXISTS (SELECT 1 FROM jobs j
           WHERE j.dedupe_key='knowledge.embedding:' || i.current_version_id::text || ':' || $1 || ':' || $2::int::text || ':' || $3::int::text
           AND j.status IN ('queued','running'))
         ORDER BY i.id LIMIT $4`,
        [model, dimensions, CHUNKER_VERSION, batchSize],
      );
      for (const row of rows) {
        const id = await this.enqueue(tx, row.id, row.version_id);
        await tx.query(
          `UPDATE jobs SET status='queued',attempts=0,available_at=now(),result=NULL,error_code=NULL
           WHERE id=$1 AND status IN ('failed','completed')`,
          [id],
        );
      }
      return rows.length;
    });
  }
}
