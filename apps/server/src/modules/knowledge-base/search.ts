import type { KnowledgeEmbeddingService } from "./embedding.js";
import type { KnowledgeSearchHit } from "../../../../../packages/contracts/src/knowledge-base.js";
import type { Database } from "../../../../../packages/db/src/client.js";

export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

export function knowledgeSearchTerms(keywords: string): string[] {
  const phrase = keywords.trim();
  const terms = new Set<string>();
  if (phrase) terms.add(escapeLike(phrase));
  for (const segment of phrase.split(/[\s,，。！？、；;：:]+/)) {
    if (!segment || segment === phrase) continue;
    terms.add(escapeLike(segment));
    addHanWindows(terms, segment);
  }
  addHanWindows(terms, phrase);
  return [...terms].slice(0, 24);
}

function addHanWindows(terms: Set<string>, segment: string) {
  if (!/^[\p{Script=Han}]{4,}$/u.test(segment)) return;
  for (let size = Math.min(4, segment.length); size >= 2; size -= 1)
    for (let index = 0; index <= segment.length - size; index += 1) {
      terms.add(escapeLike(segment.slice(index, index + size)));
      if (terms.size >= 24) return;
    }
}

async function searchKeywords(
  db: Database,
  input: { keywords: string; limit?: number },
  withVersion: boolean,
): Promise<KnowledgeSearchHit[]> {
  const terms = knowledgeSearchTerms(input.keywords);
  if (!terms.length) return [];
  const rows = await db.pool.query<KnowledgeSearchHit>(
    `SELECT id,title,summary${withVersion ? ',current_version_id AS "versionId"' : ""} FROM knowledge_items
     WHERE status='published'
       AND EXISTS (
         SELECT 1 FROM unnest($1::text[]) AS pattern
         WHERE title ILIKE '%' || pattern || '%' ESCAPE '\\'
            OR summary ILIKE '%' || pattern || '%' ESCAPE '\\'
            OR document_text ILIKE '%' || pattern || '%' ESCAPE '\\'
       )
     ORDER BY (
         SELECT coalesce(max(char_length(pattern)), 0)
         FROM unnest($1::text[]) AS pattern
         WHERE title ILIKE '%' || pattern || '%' ESCAPE '\\'
       ) DESC,
       (
         SELECT coalesce(max(char_length(pattern)), 0)
         FROM unnest($1::text[]) AS pattern
         WHERE summary ILIKE '%' || pattern || '%' ESCAPE '\\'
       ) DESC,
       updated_at DESC,
       id DESC
     LIMIT $2`,
    [terms, input.limit ?? 5],
  );
  return rows.rows;
}

export async function searchPublishedKnowledge(
  db: Database,
  input: { keywords: string; limit?: number; semanticTopic?: string },
  semantic?: KnowledgeEmbeddingService,
): Promise<KnowledgeSearchHit[]> {
  if (!semantic || !input.semanticTopic)
    return searchKeywords(db, input, false);
  const limit = input.limit ?? 5;
  const semanticHits = await semantic
    .nearest(input.semanticTopic, limit * 2)
    .catch(() => []);
  const keywords = await searchKeywords(
    db,
    { keywords: input.keywords, limit: limit * 2 },
    true,
  );
  if (!semanticHits.length) return keywords.slice(0, limit);
  const scores = new Map<string, { hit: KnowledgeSearchHit; score: number }>();
  for (const list of [keywords, semanticHits]) {
    list.forEach((hit, index) => {
      const previous = scores.get(hit.id);
      if (!previous) scores.set(hit.id, { hit, score: 1 / (60 + index + 1) });
      else if (previous.hit.versionId === hit.versionId)
        previous.score += 1 / (60 + index + 1);
    });
  }
  const { rows } = await db.pool.query<{
    id: string;
    versionId: string | null;
  }>(
    `SELECT id,current_version_id AS "versionId" FROM knowledge_items
     WHERE id=ANY($1::uuid[]) AND status='published'`,
    [[...scores.keys()]],
  );
  const active = new Map(rows.map((row) => [row.id, row.versionId]));
  return [...scores.values()]
    .filter(({ hit }) => active.get(hit.id) === hit.versionId)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ hit }) => hit);
}
