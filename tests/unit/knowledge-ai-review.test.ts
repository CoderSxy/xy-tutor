import { expect, it } from "vitest";
import {
  inspectKnowledge,
  mayRepair,
} from "../../apps/server/src/modules/knowledge-base/ai-review.js";

it("blocks automatic repair when a diagram is missing", () => {
  const issues = inspectKnowledge({
    title: "几何",
    summary: "如图，求三角形面积",
    document: null,
  });
  expect(issues).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ code: "missing_figure" }),
    ]),
  );
  expect(mayRepair(issues)).toBe(false);
});

it("allows a formatting issue to be proposed for repair", () => {
  const issues = inspectKnowledge({
    title: "分式",
    summary: "计算 $1/x",
    document: null,
  });
  expect(mayRepair(issues)).toBe(true);
});
