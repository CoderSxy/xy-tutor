import { describe, expect, it } from "vitest";
import {
  DOCX_MIME,
  fileTooLarge,
} from "../../packages/contracts/src/file-limits.js";
import { fallbackSplitQuestions } from "../../apps/server/src/modules/question-bank/docx-parser.js";
import { formatFriendlyMath } from "../../apps/web/src/components/mathFormat.js";
import { inspectStudentText } from "../../apps/server/src/modules/question-bank/student-language.js";

describe("question bank import helpers", () => {
  it("enforces size limits for docx, pdf, and 20MB images", () => {
    expect(
      fileTooLarge("question_bank_import", DOCX_MIME, 15 * 1024 ** 2),
    ).toBe(false);
    expect(
      fileTooLarge("question_bank_import", DOCX_MIME, 21 * 1024 ** 2),
    ).toBe(true);
    expect(
      fileTooLarge("question_bank_import", "application/pdf", 25 * 1024 ** 2),
    ).toBe(false);
    expect(
      fileTooLarge("question_bank_import", "image/png", 18 * 1024 ** 2),
    ).toBe(false);
    expect(
      fileTooLarge("question_bank_import", "image/png", 21 * 1024 ** 2),
    ).toBe(true);
    expect(fileTooLarge("student_material", "image/jpeg", 19 * 1024 ** 2)).toBe(
      false,
    );
  });

  it("splits numbered questions and extracts inline answers in fallback mode", () => {
    const sample = [
      "1. 计算 3/8 + 1/8 的值。参考答案：1/2",
      "2. 解方程 2x - 4 = 10。答案：x = 7",
      "3. 已知二次函数 f(x) = x^2 - 2x + 3，求最小值。",
    ].join("\n");
    const items = fallbackSplitQuestions(sample);
    expect(items).toHaveLength(3);
    expect(items[0]?.stem).toContain("3/8 + 1/8");
    expect(items[0]?.referenceAnswer).toBe("1/2");
    expect(items[1]?.referenceAnswer).toBe("x = 7");
    expect(items[2]?.referenceAnswer).toBe("");
  });

  it("formats bare powers into friendly superscripts while keeping code and KaTeX intact", () => {
    expect(formatFriendlyMath("第 1 题 (6x^2 - 9x) 和 (x^2 - 4^2)")).toBe(
      "第 1 题 (6x² - 9x) 和 (x² - 4²)",
    );
    expect(formatFriendlyMath("计算 \\(x^2 + 1\\) 和 \\[a^3\\]")).toBe(
      "计算 $x^2 + 1$ 和 $$a^3$$",
    );
    expect(formatFriendlyMath("保留 `$x^2$` 和 `x^2`")).toBe(
      "保留 `$x^2$` 和 `x^2`",
    );
  });

  it("catches stray single English prose words while allowing variables and math", () => {
    expect(inspectStudentText("Factorize 6x^2 - 9x").status).toBe(
      "repair_required",
    );
    expect(inspectStudentText("因式分解 6x² - 9x，求 x 的值").status).toBe(
      "accepted",
    );
  });
});

it("splits numbered Markdown headings and preserves formulas", () => {
  const items = fallbackSplitQuestions("## 1. 计算 $x^2$。\n\n## 2. 求 $y^2$ 的值。");
  expect(items.map(({ stem }) => stem)).toEqual([
    "## 1. 计算 $x^2$。",
    "## 2. 求 $y^2$ 的值。",
  ]);
});

it("reads UTF-8 Markdown as document text without OCR", async () => {
  const { parseDocument } =
    await import("../../apps/server/src/jobs/parsers/pdf-process.js");
  const text = "## 1. 计算 $x^2$\n\n答案：4";
  const pages = [];
  for await (const page of parseDocument({
    bytes: Buffer.from("\uFEFF" + text),
    contentType: "text/markdown",
    signal: new AbortController().signal,
  })) {
    pages.push(page);
  }
  expect(pages).toEqual([{ pdfPageIndex: 0, text, status: "ready" }]);
});
