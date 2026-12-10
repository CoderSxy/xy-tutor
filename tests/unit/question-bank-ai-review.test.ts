import { describe, expect, it } from "vitest";
import {
  mergeReviewResults,
  runDeterministicQuestionChecks,
} from "../../apps/server/src/modules/question-bank/ai-review.js";

describe("question-bank AI review deterministic checks & verdict merge", () => {
  it("flags exam header only entries as non-auto-fixable error", () => {
    const issues = runDeterministicQuestionChecks({
      stem: "第十七章因式分解综合检测卷 建议用时：90分钟 满分：120分 一、选择题（本大题共10小题）",
      referenceAnswer: "",
    });
    expect(issues.some((i) => i.code === "EXAM_HEADER_ONLY")).toBe(true);
    const merged = mergeReviewResults(issues, undefined);
    expect(merged.verdict).toBe("needs_human");
  });

  it("flags garbled PUA / box glyphs as needs_human", () => {
    const issues = runDeterministicQuestionChecks({
      stem: "下列方程中，□□□12□□xx 是一元二次方程的是（）",
      referenceAnswer: "A",
    });
    expect(issues.some((i) => i.code === "GARBLED_GLYPHS")).toBe(true);
    const merged = mergeReviewResults(issues, undefined);
    expect(merged.verdict).toBe("needs_human");
  });

  it("flags leaked English thinking as auto-fixable fail", () => {
    const issues = runDeterministicQuestionChecks({
      stem: "Let me double-check this equation. 已知 $x^2 - 4 = 0$，求 $x$ 的值。",
      referenceAnswer: "$x = \\pm 2$",
    });
    expect(issues.some((i) => i.code === "LEAKED_THINKING")).toBe(true);
    const merged = mergeReviewResults(issues, undefined);
    expect(merged.verdict).toBe("fail");
  });

  it("flags unclosed LaTeX dollar sign as auto-fixable fail", () => {
    const issues = runDeterministicQuestionChecks({
      stem: "计算 $\\frac{1}{x^2} + 1 的值。",
      referenceAnswer: "2",
    });
    expect(issues.some((i) => i.code === "UNCLOSED_LATEX")).toBe(true);
    const merged = mergeReviewResults(issues, undefined);
    expect(merged.verdict).toBe("fail");
  });

  it("flags missing figure reference as needs_human", () => {
    const issues = runDeterministicQuestionChecks({
      stem: "如图，在 $\\triangle ABC$ 中，$AB = AC$，求 $\\angle B$ 的度数。",
      referenceAnswer: "$60^\\circ$",
    });
    expect(issues.some((i) => i.code === "MISSING_FIGURE")).toBe(true);
    const merged = mergeReviewResults(issues, undefined);
    expect(merged.verdict).toBe("needs_human");
  });

  it("passes clean math question with answer", () => {
    const issues = runDeterministicQuestionChecks({
      stem: "已知一元二次方程 $x^2 - 5x + 6 = 0$，求该方程的两个实数根。",
      referenceAnswer: "$x_1 = 2, x_2 = 3$",
    });
    expect(issues).toEqual([]);
    const merged = mergeReviewResults(issues, {
      verdict: "pass",
      summary: "题干清晰、公式规范、答案准确",
      issues: [],
    });
    expect(merged.verdict).toBe("pass");
    expect(merged.summary).toBe("题干清晰、公式规范、答案准确");
  });

  it("merges LLM fail with deterministic warning and preserves highest severity", () => {
    const ruleIssues = runDeterministicQuestionChecks({
      stem: "因式分解：$x^2 - 9$",
      referenceAnswer: "",
    });
    expect(ruleIssues.some((i) => i.code === "MISSING_ANSWER")).toBe(true);
    const merged = mergeReviewResults(ruleIssues, {
      verdict: "fail",
      summary: "缺少参考答案",
      issues: [
        {
          code: "MISSING_ANSWER",
          category: "答案核验",
          severity: "warning",
          summary: "未提供参考答案",
          detail: "建议补充参考答案 $(x+3)(x-3)$。",
          suggestion: "使用 AI 修复补充参考答案。",
          autoFixable: true,
        },
      ],
    });
    expect(merged.verdict).toBe("fail");
    // Deduplicates identical code
    expect(merged.issues.filter((i) => i.code === "MISSING_ANSWER")).toHaveLength(1);
  });
});
