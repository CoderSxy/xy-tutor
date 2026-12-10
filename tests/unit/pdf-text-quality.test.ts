import { describe, expect, it } from "vitest";
import { hasCorruptedPdfText } from "../../apps/server/src/jobs/parsers/pdf-text-quality.js";

describe("hasCorruptedPdfText", () => {
  it("flags empty or whitespace-only pages for visual OCR", () => {
    expect(hasCorruptedPdfText("")).toBe(true);
    expect(hasCorruptedPdfText("   \n\t  ")).toBe(true);
  });

  it("keeps clean Chinese and math PDF text without unnecessary OCR", () => {
    const clean =
      "一、选择题（48分）1. 下列方程中，关于 x 的一元二次方程是（ ）A. x^2 - x + 1 = 0";
    expect(hasCorruptedPdfText(clean)).toBe(false);
    expect(hasCorruptedPdfText("请勾选：□ 同意")).toBe(false);
  });

  it("flags MathType / WPS broken-CMap PDF text containing PUA glyphs or repeated □□", () => {
    const puaSample =
      "1. 下列方程中，关于x的一元二次方程是（）(A) \uF02B\uF02D\uF03D12x";
    expect(hasCorruptedPdfText(puaSample)).toBe(true);

    const boxSample =
      "用配方法解 6632□□xx 配方得（ ）A. □□312□□x B. □□322□□x";
    expect(hasCorruptedPdfText(boxSample)).toBe(true);
  });
});
