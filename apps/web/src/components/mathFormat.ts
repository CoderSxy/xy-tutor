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

function formatProofSteps(segment: string): string {
  // Ensure each ∵ / ∴ (or $\because / $\therefore) starts cleanly on its own line like code.
  return segment
    .replace(/([^\n\s])[ \t]*([∵∴])/g, "$1  \n$2")
    .replace(/([^\n\s])[ \t]*(\$\s*\\(?:because|therefore)\b)/g, "$1  \n$2");
}

function linkFigureRefs(segment: string): string {
  // Preserve existing markdown links while turning figure references like 如图 / 如图① / 如图所示 into clickable chips.
  const linkParts = segment.split(/(\[[^\]]*\]\([^)]*\))/g);
  return linkParts
    .map((chunk, idx) => {
      if (idx % 2 === 1) return chunk;
      return chunk.replace(
        /(如图所示|如图[①②③④⑤⑥⑦⑧⑨⑩\d]*|图[①②③④⑤⑥⑦⑧⑨⑩\d]+)/g,
        "[$1](#xy-figure)",
      );
    })
    .join("");
}

/**
 * Normalizes LLM math output so students never see raw `x^2`, `4^2`, or unrendered `\(...\)`.
 * - Preserves fenced and inline code blocks untouched.
 * - Converts `\(...\)` -> `$...$` and `\[...\]` -> `$$...$$` for KaTeX rendering.
 * - Converts bare powers outside `$...$` into readable Unicode superscripts (e.g. `6x²`, `4²`).
 * - Breaks `∵` and `∴` reasoning steps onto their own lines for readability.
 * - Optionally turns figure references (`如图`, `如图①`, `如图所示`) into clickable links.
 */
export function formatFriendlyMath(
  input: string,
  options?: { linkFigures?: boolean },
): string {
  if (!input) return input;
  // Split out fenced code blocks and inline code first so code is never altered.
  const codeParts = input.split(/(```[\s\S]*?```|`[^`\n]+`)/g);
  return codeParts
    .map((part, idx) => {
      if (idx % 2 === 1) return part;
      // Convert standard LaTeX delimiters \(...\) and \[...\] to $...$ / $$...$$
      const withDollars = formatProofSteps(
        part
          .replace(/\\\[([\s\S]*?)\\\]/g, (_m, body: string) => `$$${body}$$`)
          .replace(/\\\(([\s\S]*?)\\\)/g, (_m, body: string) => `$${body}$`),
      );
      // Only convert bare powers and figure refs outside $...$ and $$...$$ math blocks
      const mathParts = withDollars.split(/(\$\$[\s\S]*?\$\$|\$[^$\n]+\$)/g);
      return mathParts
        .map((seg, sIdx) => {
          if (sIdx % 2 === 1) return seg;
          const powered = replaceBarePowers(seg);
          return options?.linkFigures ? linkFigureRefs(powered) : powered;
        })
        .join("");
    })
    .join("");
}
