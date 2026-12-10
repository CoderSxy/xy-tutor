import { z } from "zod";

const coordSchema = z.tuple([z.number().finite(), z.number().finite()]);
const attachSchema = z
  .enum(["n", "ne", "e", "se", "s", "sw", "w", "nw"])
  .optional();

export const mathDiagramSchema = z.object({
  title: z.string().trim().max(80).optional(),
  viewBox: z
    .object({
      x: coordSchema.optional(),
      y: coordSchema.optional(),
    })
    .optional(),
  grid: z.boolean().optional(),
  points: z
    .array(
      z.object({
        x: z.number().finite(),
        y: z.number().finite(),
        label: z.string().trim().max(24).optional(),
        attach: attachSchema,
        color: z.string().trim().max(32).optional(),
        hidden: z.boolean().optional(),
      }),
    )
    .max(30)
    .default([]),
  segments: z
    .array(
      z.object({
        from: coordSchema,
        to: coordSchema,
        style: z.enum(["solid", "dashed"]).optional(),
        color: z.string().trim().max(32).optional(),
        weight: z.number().min(1).max(6).optional(),
        label: z.string().trim().max(24).optional(),
      }),
    )
    .max(40)
    .default([]),
  polygons: z
    .array(
      z.object({
        points: z.array(coordSchema).min(3).max(20),
        color: z.string().trim().max(32).optional(),
        fillOpacity: z.number().min(0).max(0.8).optional(),
        strokeStyle: z.enum(["solid", "dashed"]).optional(),
        label: z.string().trim().max(24).optional(),
      }),
    )
    .max(20)
    .default([]),
  circles: z
    .array(
      z.object({
        center: coordSchema,
        radius: z.number().positive().max(1000),
        color: z.string().trim().max(32).optional(),
        fillOpacity: z.number().min(0).max(0.8).optional(),
        strokeStyle: z.enum(["solid", "dashed"]).optional(),
      }),
    )
    .max(12)
    .default([]),
  vectors: z
    .array(
      z.object({
        from: coordSchema,
        to: coordSchema,
        color: z.string().trim().max(32).optional(),
      }),
    )
    .max(16)
    .default([]),
  rightAngles: z
    .array(
      z.object({
        vertex: coordSchema,
        p1: coordSchema,
        p2: coordSchema,
        size: z.number().positive().max(2).optional(),
        color: z.string().trim().max(32).optional(),
      }),
    )
    .max(12)
    .default([]),
  functions: z
    .array(
      z.object({
        expr: z.string().trim().min(1).max(80),
        color: z.string().trim().max(32).optional(),
        label: z.string().trim().max(32).optional(),
      }),
    )
    .max(6)
    .default([]),
  labels: z
    .array(
      z.object({
        x: z.number().finite(),
        y: z.number().finite(),
        text: z.string().trim().min(1).max(40),
        color: z.string().trim().max(32).optional(),
        attach: attachSchema,
      }),
    )
    .max(30)
    .default([]),
});

export type MathDiagramSpec = z.infer<typeof mathDiagramSchema>;

export function parseMathDiagramSpec(raw: string): MathDiagramSpec | null {
  try {
    const trimmed = raw.trim();
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    const jsonText =
      start >= 0 && end > start ? trimmed.slice(start, end + 1) : trimmed;
    const parsed = mathDiagramSchema.safeParse(JSON.parse(jsonText));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function extractMathDiagrams(markdown: string): MathDiagramSpec[] {
  if (!markdown || !markdown.includes("math-diagram")) return [];
  const results: MathDiagramSpec[] = [];
  const re = /```math-diagram\s*\n([\s\S]*?)```/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(markdown)) !== null) {
    const spec = parseMathDiagramSpec(match[1] ?? "");
    if (spec) results.push(spec);
  }
  return results;
}

export function computeDiagramViewBox(spec: MathDiagramSpec): {
  x: [number, number];
  y: [number, number];
} {
  if (spec.viewBox?.x && spec.viewBox?.y) {
    return { x: spec.viewBox.x, y: spec.viewBox.y };
  }
  const xs: number[] = [];
  const ys: number[] = [];
  const push = (x: number, y: number) => {
    xs.push(x);
    ys.push(y);
  };
  for (const p of spec.points) push(p.x, p.y);
  for (const s of spec.segments) {
    push(s.from[0], s.from[1]);
    push(s.to[0], s.to[1]);
  }
  for (const poly of spec.polygons) {
    for (const pt of poly.points) push(pt[0], pt[1]);
  }
  for (const c of spec.circles) {
    push(c.center[0] - c.radius, c.center[1] - c.radius);
    push(c.center[0] + c.radius, c.center[1] + c.radius);
  }
  for (const v of spec.vectors) {
    push(v.from[0], v.from[1]);
    push(v.to[0], v.to[1]);
  }
  for (const l of spec.labels) push(l.x, l.y);

  if (!xs.length) {
    return {
      x: spec.viewBox?.x ?? [-5, 5],
      y: spec.viewBox?.y ?? [-4, 4],
    };
  }
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const padX = Math.max(1, (maxX - minX) * 0.22);
  const padY = Math.max(1, (maxY - minY) * 0.25);
  return {
    x: spec.viewBox?.x ?? [minX - padX, maxX + padX],
    y: spec.viewBox?.y ?? [minY - padY, maxY + padY],
  };
}

/**
 * Safe recursive-descent evaluator for single-variable math expressions in `x`.
 * Supports +, -, *, /, ^, parentheses, implicit multiplication (e.g. 2x, 3(x+1)),
 * pi, sin, cos, tan, sqrt, abs. Never uses eval() or Function().
 */
export function evaluateMathExpr(expr: string, x: number): number {
  const tokens: string[] = [];
  const clean = expr.replace(/\s+/g, "").toLowerCase();
  let i = 0;
  while (i < clean.length) {
    const ch = clean[i]!;
    if (/[0-9.]/.test(ch)) {
      let num = ch;
      i++;
      while (i < clean.length && /[0-9.]/.test(clean[i]!)) {
        num += clean[i]!;
        i++;
      }
      tokens.push(num);
    } else if (/[a-z]/.test(ch)) {
      let id = ch;
      i++;
      while (i < clean.length && /[a-z]/.test(clean[i]!)) {
        id += clean[i]!;
        i++;
      }
      tokens.push(id);
    } else if ("+-*/^()".includes(ch)) {
      tokens.push(ch);
      i++;
    } else {
      return Number.NaN;
    }
  }

  // Insert implicit '*' between number/x/')' and x/'('/function
  const expanded: string[] = [];
  for (let idx = 0; idx < tokens.length; idx++) {
    const cur = tokens[idx]!;
    const prev = expanded.at(-1);
    if (
      prev !== undefined &&
      (/^[0-9.]+$/.test(prev) || prev === "x" || prev === "pi" || prev === ")") &&
      (cur === "x" || cur === "pi" || cur === "(" || /^[a-z]{2,}$/.test(cur))
    ) {
      expanded.push("*");
    }
    expanded.push(cur);
  }

  let pos = 0;
  const peek = () => expanded[pos];
  const consume = () => expanded[pos++];

  function parseAddSub(): number {
    let val = parseMulDiv();
    while (peek() === "+" || peek() === "-") {
      const op = consume();
      const rhs = parseMulDiv();
      val = op === "+" ? val + rhs : val - rhs;
    }
    return val;
  }

  function parseMulDiv(): number {
    let val = parseUnary();
    while (peek() === "*" || peek() === "/") {
      const op = consume();
      const rhs = parseUnary();
      val = op === "*" ? val * rhs : val / rhs;
    }
    return val;
  }

  function parseUnary(): number {
    if (peek() === "+") {
      consume();
      return parseUnary();
    }
    if (peek() === "-") {
      consume();
      return -parseUnary();
    }
    return parsePower();
  }

  function parsePower(): number {
    const base = parsePrimary();
    if (peek() === "^") {
      consume();
      const exp = parseUnary();
      return Math.pow(base, exp);
    }
    return base;
  }

  function parsePrimary(): number {
    const tok = peek();
    if (tok === undefined) return Number.NaN;
    if (tok === "(") {
      consume();
      const val = parseAddSub();
      if (peek() === ")") consume();
      return val;
    }
    if (/^[0-9.]+$/.test(tok)) {
      consume();
      return Number(tok);
    }
    if (tok === "x") {
      consume();
      return x;
    }
    if (tok === "pi") {
      consume();
      return Math.PI;
    }
    if (/^(sin|cos|tan|sqrt|abs)$/.test(tok)) {
      consume();
      if (peek() === "(") {
        consume();
        const arg = parseAddSub();
        if (peek() === ")") consume();
        if (tok === "sin") return Math.sin(arg);
        if (tok === "cos") return Math.cos(arg);
        if (tok === "tan") return Math.tan(arg);
        if (tok === "sqrt") return Math.sqrt(arg);
        if (tok === "abs") return Math.abs(arg);
      }
      return Number.NaN;
    }
    return Number.NaN;
  }

  const out = parseAddSub();
  return pos === expanded.length ? out : Number.NaN;
}
