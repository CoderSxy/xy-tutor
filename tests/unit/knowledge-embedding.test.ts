import { expect, it, vi } from "vitest";
import {
  createEmbeddingProvider,
  knowledgeSegments,
} from "../../apps/server/src/modules/knowledge-base/embedding.js";

it("keeps whole formulas while bounding ordinary text blocks", () => {
  const formula = "\\frac{1}{2}".repeat(100);
  const result = knowledgeSegments({
    title: "题目",
    summary: "例".repeat(1200),
    document: {
      type: "doc",
      content: [{ type: "blockMath", attrs: { latex: formula } }],
    },
  });
  expect(result).toHaveLength(3);
  expect(result[2]).toBe("题目\n" + formula);
});

it("validates model dimensions and provider order before storing any vectors", async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
    new Response(
      JSON.stringify({
        data: [
          { index: 1, embedding: [0, 1] },
          { index: 0, embedding: [1, 0] },
        ],
      }),
    ),
  );
  const provider = createEmbeddingProvider(
    {
      KNOWLEDGE_SEMANTIC_ENABLED: "true",
      KNOWLEDGE_EMBEDDING_API_KEY: "test-key",
      KNOWLEDGE_EMBEDDING_DIMENSIONS: "2",
    },
    fetcher,
  )!;
  const result = await provider.embed(
    ["正数", "负数"],
    AbortSignal.timeout(1000),
  );
  expect(result).toEqual([
    [1, 0],
    [0, 1],
  ]);
  expect(JSON.parse(fetcher.mock.calls[0]![1]!.body as string)).toMatchObject({
    model: "text-embedding-v4",
    input: ["正数", "负数"],
    dimensions: 2,
  });
  fetcher.mockResolvedValueOnce(
    new Response(JSON.stringify({ data: [{ index: 0, embedding: [0] }] })),
  );
  await expect(
    provider.embed(["分数"], AbortSignal.timeout(1000)),
  ).rejects.toThrow("INVALID_EMBEDDING");
});
