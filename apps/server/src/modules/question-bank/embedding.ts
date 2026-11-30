import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import { z } from "zod";
import { enqueueJob } from "../../jobs/queue.js";
import type { EmbeddingProvider } from "../knowledge-base/embedding.js";
import type { RelatedQuestionHit } from "../../../../../packages/contracts/src/question-bank.js";
import {
  inTransaction,
  type Database,
} from "../../../../../packages/db/src/client.js";

export const QUESTION_EMBEDDING_JOB = "question_bank.embedding";
const QUERY_TIMEOUT = 1500;

const indexJobInput = z
  .object({
    entryId: z.uuid(),
    model: z.string(),
    dimensions: z.number().int(),
  })
  .strict();

function hashStem(stem: string) {
  return createHash("sha256").update(stem.trim()).digest("hex");
}

function extractKeywords(text: string): string[] {
  const cleaned = text
    .replace(/\$[^$]*\$/g, " ")
    .replace(/[^\p{Script=Han}a-zA-Z0-9]+/gu, " ")
    .trim();
  const tokens = cleaned
    .split(/\s+/)
    .filter((token) => token.length >= 2)
    .slice(0, 6);
  if (tokens.length) return tokens;
  const trimmed = text.replace(/\s+/g, "").slice(0, 12);
  return trimmed.length >= 2 ? [trimmed] : [];
}

export class QuestionEmbeddingService {
  constructor(
    readonly db: Database,
    readonly provider?: EmbeddingProvider,
  ) {}

  async enqueue(tx: PoolClient, entryId: string) {
    if (!this.provider) return;
    const { model, dimensions } = this.provider;
    await enqueueJob(tx, {
      kind: QUESTION_EMBEDDING_JOB,
      dedupeKey: `${QUESTION_EMBEDDING_JOB}:${entryId}:${model}:${dimensions}`,
      payload: { entryId, model, dimensions },
    });
  }

  async remove(tx: PoolClient, entryId: string) {
    await tx.query("DELETE FROM question_embeddings WHERE entry_id=$1", [
      entryId,
    ]);
  }

  async index(input: unknown, signal: AbortSignal) {
    if (!this.provider) return { skipped: "disabled" };
    const job = indexJobInput.parse(input);
    const { model, dimensions } = this.provider;
    if (model !== job.model || dimensions !== job.dimensions)
      return { skipped: "configuration" };

    const {
      rows: [entry],
    } = await this.db.pool.query<{ id: string; stem: string }>(
      `SELECT e.id, qv.stem
         FROM question_bank_entries e
         JOIN question_versions qv ON qv.id = e.question_version_id
        WHERE e.id = $1 AND e.status = 'published' AND e.visibility = 'shared'`,
      [job.entryId],
    );
    if (!entry) {
      await this.db.pool.query(
        "DELETE FROM question_embeddings WHERE entry_id=$1",
        [job.entryId],
      );
      return { skipped: "stale" };
    }
    const contentHash = hashStem(entry.stem);
    const existing = await this.db.pool.query(
      `SELECT 1 FROM question_embeddings
        WHERE entry_id=$1 AND model=$2 AND dimensions=$3 AND content_hash=$4`,
      [entry.id, model, dimensions, contentHash],
    );
    if (existing.rowCount) return { skipped: "indexed" };

    const [vector] = await this.provider.embed(
      [entry.stem.slice(0, 1200)],
      AbortSignal.any([signal, AbortSignal.timeout(15000)]),
    );
    if (!vector || vector.length !== dimensions)
      throw Error("INVALID_EMBEDDING");

    return inTransaction(this.db, async (tx) => {
      const stillPublished = await tx.query(
        "SELECT 1 FROM question_bank_entries WHERE id=$1 AND status='published' AND visibility='shared' FOR UPDATE",
        [entry.id],
      );
      if (!stillPublished.rowCount) return { skipped: "stale" };
      await tx.query(
        `INSERT INTO question_embeddings(entry_id,model,dimensions,content_hash,embedding,updated_at)
         VALUES($1,$2,$3,$4,$5,now())
         ON CONFLICT(entry_id,model,dimensions) DO UPDATE
           SET content_hash=EXCLUDED.content_hash,
               embedding=EXCLUDED.embedding,
               updated_at=now()`,
        [entry.id, model, dimensions, contentHash, vector],
      );
      return { indexed: 1 };
    });
  }

  async findSimilar(
    text: string,
    options: {
      limit?: number;
      maxDistance?: number;
      excludeVersionIds?: string[];
      skillId?: string | null;
    } = {},
  ): Promise<RelatedQuestionHit[]> {
    const limit = options.limit ?? 3;
    const maxDistance = options.maxDistance ?? 0.55;
    const exclude = options.excludeVersionIds ?? [];
    const cleaned = text.trim();
    if (cleaned.length < 2) return [];

    if (this.provider) {
      try {
        const { model, dimensions } = this.provider;
        const {
          rows: [available],
        } = await this.db.pool.query(
          `SELECT 1 FROM pg_extension e JOIN pg_namespace n ON n.oid=e.extnamespace
            WHERE e.extname='vector' AND n.nspname='public'
              AND EXISTS (
                SELECT 1 FROM question_embeddings qe
                JOIN question_bank_entries qbe ON qbe.id=qe.entry_id
                WHERE qbe.status='published' AND qbe.visibility='shared'
                  AND qe.model=$1 AND qe.dimensions=$2
              )`,
          [model, dimensions],
        );
        if (available) {
          const [vector] = await this.provider.embed(
            [cleaned.slice(0, 1200)],
            AbortSignal.timeout(QUERY_TIMEOUT),
          );
          if (vector && vector.length === dimensions) {
            const { rows } = await this.db.pool.query<{
              entryId: string;
              questionVersionId: string;
              skillId: string;
              skillName: string;
              stem: string;
              difficultyBand: RelatedQuestionHit["difficultyBand"];
              distance: number;
            }>(
              `SELECT e.id AS "entryId",
                      e.question_version_id AS "questionVersionId",
                      l.skill_id AS "skillId",
                      s.name AS "skillName",
                      qv.stem,
                      e.difficulty_band AS "difficultyBand",
                      (qe.embedding::public.vector OPERATOR(public.<=>) $1::real[]::public.vector) AS distance
                 FROM question_embeddings qe
                 JOIN question_bank_entries e ON e.id = qe.entry_id
                 JOIN question_versions qv ON qv.id = e.question_version_id
                 JOIN question_skill_links l ON l.entry_id = e.id AND l.is_primary
                 JOIN skills s ON s.id = l.skill_id
                WHERE e.status = 'published'
                  AND e.visibility = 'shared'
                  AND qe.model = $2
                  AND qe.dimensions = $3
                  AND (cardinality($4::uuid[]) = 0 OR e.question_version_id <> ALL($4::uuid[]))
                  AND (qe.embedding::public.vector OPERATOR(public.<=>) $1::real[]::public.vector) < $5
                ORDER BY distance ASC, e.id ASC
                LIMIT $6`,
              [vector, model, dimensions, exclude, maxDistance, limit],
            );
            if (rows.length) {
              return rows.map((row) => ({
                entryId: row.entryId,
                questionVersionId: row.questionVersionId,
                skillId: row.skillId,
                skillName: row.skillName,
                stem: row.stem,
                difficultyBand: row.difficultyBand,
                similarity: Number(Math.max(0, 1 - Number(row.distance)).toFixed(3)),
              }));
            }
          }
        }
      } catch {
        /* Fall back to lexical/skill matching below. */
      }
    }

    // Fallback: match by skillId first, or keyword overlap on stem.
    const keywords = extractKeywords(cleaned);
    const patterns = keywords.map((k) => `%${k}%`);
    const { rows } = await this.db.pool.query<{
      entryId: string;
      questionVersionId: string;
      skillId: string;
      skillName: string;
      stem: string;
      difficultyBand: RelatedQuestionHit["difficultyBand"];
    }>(
      `SELECT e.id AS "entryId",
              e.question_version_id AS "questionVersionId",
              l.skill_id AS "skillId",
              s.name AS "skillName",
              qv.stem,
              e.difficulty_band AS "difficultyBand"
         FROM question_bank_entries e
         JOIN question_versions qv ON qv.id = e.question_version_id
         JOIN question_skill_links l ON l.entry_id = e.id AND l.is_primary
         JOIN skills s ON s.id = l.skill_id
        WHERE e.status = 'published'
          AND e.visibility = 'shared'
          AND (cardinality($1::uuid[]) = 0 OR e.question_version_id <> ALL($1::uuid[]))
          AND (
            ($2::uuid IS NOT NULL AND l.skill_id = $2::uuid)
            OR (cardinality($3::text[]) > 0 AND qv.stem ILIKE ANY($3::text[]))
          )
        ORDER BY ($2::uuid IS NOT NULL AND l.skill_id = $2::uuid) DESC, e.published_at DESC NULLS LAST, e.id DESC
        LIMIT $4`,
      [exclude, options.skillId ?? null, patterns, limit],
    );
    return rows.map((row) => ({
      ...row,
      similarity: options.skillId && row.skillId === options.skillId ? 0.75 : 0.6,
    }));
  }
}
