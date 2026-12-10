import { describe, expect, it } from "vitest";
import { formatFriendlyMath } from "../../apps/web/src/components/mathFormat.js";

describe("formatFriendlyMath", () => {
  it("converts bare powers and standard LaTeX delimiters", () => {
    expect(formatFriendlyMath("第1题 (6x^2 - 9x)，以及 \\(x^2 - 4^2\\)")).toBe(
      "第1题 (6x² - 9x)，以及 $x^2 - 4^2$",
    );
  });

  it("places ∵ and ∴ reasoning steps onto separate lines", () => {
    const input = "解：∵ AB = 10，AC = 6，∴ BC 的范围是 4 < BC < 16。";
    expect(formatFriendlyMath(input)).toBe(
      "解：  \n∵ AB = 10，AC = 6，  \n∴ BC 的范围是 4 < BC < 16。",
    );
  });

  it("turns figure references into clickable links when linkFigures is enabled", () => {
    const input = "如图①，△ABC中，如图，求阴影面积（如图所示）。";
    expect(formatFriendlyMath(input, { linkFigures: true })).toBe(
      "[如图①](#xy-figure)，△ABC中，[如图](#xy-figure)，求阴影面积（[如图所示](#xy-figure)）。",
    );
    expect(formatFriendlyMath(input)).toBe(input);
  });

  it("does not alter code blocks or inline code", () => {
    expect(
      formatFriendlyMath("`x^2 ∵ 如图`", { linkFigures: true }),
    ).toBe("`x^2 ∵ 如图`");
  });
});
