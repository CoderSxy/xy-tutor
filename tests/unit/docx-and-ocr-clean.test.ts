import { describe, expect, it } from "vitest";
import { sanitizeVisionOcrOutput } from "../../apps/server/src/jobs/parsers/ocr.js";
import {
  fallbackSplitQuestions,
  isExamHeaderOnly,
  ommlToLatex,
} from "../../apps/server/src/modules/question-bank/docx-parser.js";

describe("sanitizeVisionOcrOutput", () => {
  it("strips leaked English thinking lines and <think> tags while preserving Chinese questions and LaTeX", () => {
    const leaked = [
      "The user wants me to transcribe the image of a math test paper. I need to separate the printed text.",
      "Let's double-check the text. Page 1 left and right column.",
      "Everything matches. Just need to transcribe exactly as seen.",
      "【题干】",
      "1. 下列方程中，关于 $x$ 的一元二次方程是（ ）",
      "A. $x^2 - x + 1 = 0$  B. $\\frac{1}{x^2} + \\frac{1}{x} - 2 = 0$",
      "Let me re-verify Q12. 甲解得 -3 和 5. x1+x2=2.",
      "21. 解方程：（1）$(x-5)^2 = 16$",
    ].join("\n");

    const cleaned = sanitizeVisionOcrOutput(leaked);
    expect(cleaned).not.toContain("The user wants");
    expect(cleaned).not.toContain("Let's double-check");
    expect(cleaned).not.toContain("Everything matches");
    expect(cleaned).not.toContain("Let me re-verify");
    expect(cleaned).toContain("1. 下列方程中");
    expect(cleaned).toContain("$\\frac{1}{x^2} + \\frac{1}{x} - 2 = 0$");
    expect(cleaned).toContain("21. 解方程");
  });
});

describe("ommlToLatex and exam header filtering", () => {
  it("converts Word OMML fractions, superscripts, and radicals into LaTeX", () => {
    const xml =
      "<m:f><m:num><m:r><m:t>1</m:t></m:r></m:num><m:den><m:sSup><m:e><m:r><m:t>x</m:t></m:r></m:e><m:sup><m:r><m:t>2</m:t></m:r></m:sup></m:sSup></m:den></m:f>" +
      "<m:r><m:t>+</m:t></m:r>" +
      "<m:rad><m:e><m:r><m:t>3</m:t></m:r></m:e></m:rad>";
    expect(ommlToLatex(xml)).toBe("\\frac{1}{x^{2}}+\\sqrt{3}");
  });

  it("filters out exam titles and section banners from split questions", () => {
    const header =
      "第十七章因式分解综合检测卷 建议用时：90分钟 满分：120分 一、选择题(本大题共10小题, 每小题3分)";
    expect(isExamHeaderOnly(header)).toBe(true);

    const text = `${header}\n1. 下列各式中，能用平方差公式分解因式的是（ ）A. $x^2+y^2$ B. $x^2-y^2$\n2. 因式分解：$a^2 - 9$。`;
    const items = fallbackSplitQuestions(text);
    expect(items).toHaveLength(2);
    expect(items[0]?.stem).toMatch(/^1\./);
    expect(items[1]?.stem).toMatch(/^2\./);
  });
});
