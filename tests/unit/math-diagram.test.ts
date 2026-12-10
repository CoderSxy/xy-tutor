import { describe, expect, it } from "vitest";
import {
  computeDiagramViewBox,
  evaluateMathExpr,
  extractMathDiagrams,
  parseMathDiagramSpec,
} from "../../apps/web/src/components/mathDiagramSchema.js";

describe("mathDiagramSchema and safe evaluator", () => {
  it("parses valid math-diagram JSON and extracts blocks from markdown", () => {
    const md = [
      "如图①，在 △ABC 中，AB=10，AC=6，AD 为 BC 边中线。",
      "```math-diagram",
      JSON.stringify({
        title: "图① △ABC与中线AD",
        points: [
          { x: 0, y: 0, label: "B", attach: "sw" },
          { x: 6, y: 0, label: "C", attach: "se" },
          { x: 2, y: 4, label: "A", attach: "n" },
          { x: 3, y: 0, label: "D", attach: "s" },
        ],
        segments: [
          { from: [0, 0], to: [6, 0] },
          { from: [0, 0], to: [2, 4], label: "10" },
          { from: [6, 0], to: [2, 4], label: "6" },
          { from: [2, 4], to: [3, 0], style: "dashed" },
        ],
      }),
      "```",
    ].join("\n");

    const diagrams = extractMathDiagrams(md);
    expect(diagrams).toHaveLength(1);
    expect(diagrams[0]?.title).toBe("图① △ABC与中线AD");
    expect(diagrams[0]?.points).toHaveLength(4);
    expect(diagrams[0]?.segments[3]?.style).toBe("dashed");

    const vb = computeDiagramViewBox(diagrams[0]!);
    expect(vb.x[0]).toBeLessThan(0);
    expect(vb.x[1]).toBeGreaterThan(6);
    expect(vb.y[0]).toBeLessThan(0);
    expect(vb.y[1]).toBeGreaterThan(4);
  });

  it("returns null on malformed diagram JSON", () => {
    expect(parseMathDiagramSpec("{ bad json")).toBeNull();
    expect(parseMathDiagramSpec('{"circles":[{"center":[0,0],"radius":-1}]}')).toBeNull();
  });

  it("evaluates safe math expressions without eval", () => {
    expect(evaluateMathExpr("x^2 - 4", 3)).toBe(5);
    expect(evaluateMathExpr("2x + 1", 4)).toBe(9);
    expect(evaluateMathExpr("-x^2 + 2x", 2)).toBe(0);
    expect(evaluateMathExpr("sqrt(x + 1)", 8)).toBe(3);
    expect(evaluateMathExpr("abs(-2x)", 3)).toBe(6);
    expect(Number.isNaN(evaluateMathExpr("process.exit(1)", 1))).toBe(true);
  });
});
