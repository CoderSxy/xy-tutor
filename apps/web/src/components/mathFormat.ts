const SUPERSCRIPT_MAP: Record<string, string> = {
  "0": "⁰",
  "1": "¹",
  "2": "²",
  "3": "³",
  "4": "⁴",
  "5": "⁵",
  "6": "⁶",
  "7": "⁷",
  "8": "⁸",
  "9": "⁹",
  "+": "⁺",
  "-": "⁻",
  "−": "⁻",
  "(": "⁽",
  ")": "⁾",
  n: "ⁿ",
  i: "ⁱ",
};

function toSuperscript(exp: string): string | null {
  let out = "";
  for (const ch of exp) {
    const mapped = SUPERSCRIPT_MAP[ch];
    if (!mapped) return null;
    out += mapped;
  }
  return out;
}

function replaceBarePowers(segment: string): string {
  // Replace bare exponents like x^2, 4^2, (x+1)^2, a^{2}, x^{-1}, 10^3 with Unicode superscripts
  return segment.replace(
    /([A-Za-z0-9)\]])\^(?:\{([0-9+\-−()ni]{1,6})\}|([0-9]+|n))/g,
    (full, base: string, braced: string | undefined, plain: string | undefined) => {
      const exp = braced ?? plain ?? "";
      const sup = toSuperscript(exp);
      return sup ? `${base}${sup}` : full;
    },
  );
}

/**
 * Normalizes LLM math output so students never see raw `x^2`, `4^2`, or unrendered `\(...\)`.
 * - Preserves fenced and inline code blocks untouched.
 * - Converts `\(...\)` -> `$...$` and `\[...\]` -> `$$...$$` for KaTeX rendering.
 * - Converts bare powers outside `$...$` into readable Unicode superscripts (e.g. `6x²`, `4²`).
 */
export function formatFriendlyMath(input: string): string {
  if (!input) return input;
  // Split out fenced code blocks and inline code first so code is never altered.
  const codeParts = input.split(/(```[\s\S]*?```|`[^`\n]+`)/g);
  return codeParts
    .map((part, idx) => {
      if (idx % 2 === 1) return part;
      // Convert standard LaTeX delimiters \(...\) and \[...\] to $...$ / $$...$$
      const withDollars = part
        .replace(/\\\[([\s\S]*?)\\\]/g, (_m, body: string) => `$$${body}$$`)
        .replace(/\\\(([\s\S]*?)\\\)/g, (_m, body: string) => `$${body}$`);
      // Only convert bare powers outside $...$ and $$...$$ math blocks
      const mathParts = withDollars.split(/(\$\$[\s\S]*?\$\$|\$[^$\n]+\$)/g);
      return mathParts
        .map((seg, sIdx) => (sIdx % 2 === 1 ? seg : replaceBarePowers(seg)))
        .join("");
    })
    .join("");
}
