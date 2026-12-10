import { createAliyunOcr } from "./aliyun-ocr.js";
import { z } from "zod";
import type { ModelGateway } from "../../agent/provider.js";
export interface OcrProvider {
  recognize(
    input: { bytes: Buffer; contentType: string },
    signal: AbortSignal,
  ): Promise<{ text: string }>;
}
const resultSchema = z.object({ text: z.string().max(200000) });

function createFallbackOcr(
  env: Record<string, string | undefined>,
): OcrProvider | undefined {
  if (env.OCR_PROVIDER === "aliyun") return createAliyunOcr(env);
  if (
    env.OCR_PROVIDER === "http-json-v1" &&
    env.OCR_BASE_URL &&
    env.OCR_API_KEY
  ) {
    const url = env.OCR_BASE_URL;
    if (new URL(url).protocol !== "https:") throw Error("OCR requires HTTPS");
    const key = env.OCR_API_KEY;
    return {
      async recognize(input, signal) {
        const response = await fetch(url, {
          method: "POST",
          redirect: "error",
          signal,
          headers: {
            Authorization: `Bearer ${key}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            imageBase64: input.bytes.toString("base64"),
            mimeType: input.contentType,
          }),
        });
        if (!response.ok) throw Error("OCR_UNAVAILABLE");
        return resultSchema.parse(await response.json());
      },
    };
  }
  return undefined;
}

const REASONING_LINE_RE =
  /^(?:The user wants|Let me\b|Let's\b|Reviewing the image|Everything matches|I will\b|I'll\b|Since there is no|Looking closely|Okay,|Wait[,:]|Actually,|First,|Now let|The prompt says|I need to|Page \d+ left)/i;

export function sanitizeVisionOcrOutput(raw: string): string {
  let text = raw
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/<think>[\s\S]*$/gi, "")
    .trim();

  // If the model emitted English reasoning before a clear 【题干】 header, drop the preamble.
  const stemHeaderIdx = text.indexOf("【题干】");
  if (stemHeaderIdx > 0) {
    const before = text.slice(0, stemHeaderIdx);
    if (/[A-Za-z]{4,}/.test(before) && !/[\u4e00-\u9fa5]{10,}/.test(before)) {
      text = text.slice(stemHeaderIdx);
    }
  }

  // Filter out standalone English chain-of-thought paragraphs that leaked into output.
  const cleanedLines = text.split("\n").filter((line) => {
    const t = line.trim();
    if (!t) return true;
    if (REASONING_LINE_RE.test(t)) return false;
    // Drop pure-English prose lines (5+ English words and no Chinese characters, outside LaTeX).
    const strippedMath = t.replace(/\$[^$]*\$/g, "");
    const engWords = strippedMath.match(/[A-Za-z]{3,}/g) ?? [];
    const hasChinese = /[\u4e00-\u9fa5]/.test(strippedMath);
    if (!hasChinese && engWords.length >= 6) return false;
    return true;
  });

  return cleanedLines
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function createVisionOcr(gateway: ModelGateway): OcrProvider {
  return {
    async recognize(input, signal) {
      const result = await gateway.complete(
        {
          priority: "background",
          context: {
            systemPrompt: [
              "你是精准的中小学学科识图助手。请只转录图片中真实可见的题目、学生原本的做题过程与红笔订正/批注，严格按字迹颜色区分角色。",
              "颜色与角色区分规则：",
              "1. 【题干】：印刷体文字与题号（若只有印刷体试卷且无手写，直接输出题干即可，不要输出空的学生原答/批注栏目）。",
              "2. 【学生原答】：非红色手写笔迹（如黑笔、蓝笔、铅笔等），代表学生原本的做题过程和答案；即使过程有涂改或算错也要如实保留，不要自行改正。",
              "3. 【红笔订正/批注】：红色笔迹（红笔写的步骤/答案、红笔改写、红笔打勾打叉或批注），必须单独放在【红笔订正/批注】下，严禁混入【学生原答】。",
              "格式与禁令：",
              "4. 全部使用简体中文；数学公式、平方、下标、分式、根号用标准 LaTeX $...$ 表示（如 $S_1 = a^2 - b^2$、$\\frac{1}{x^2}$），严禁把手写笔画猜成无意义的英文字母乱码。",
              "5. 若某题配有几何图或示意图，在对应题干中保留「如图」或标注【含配图】。",
              "6. 严禁输出任何思考过程、自我核对说明或英文分析（如 The user wants / Let me / Everything matches 等），第一行直接开始输出转录正文。",
              "7. 确实无法辨认的个别字写 [无法辨认]，绝不凭空编造题目或答案。",
            ].join("\n"),
            messages: [
              {
                role: "user",
                timestamp: Date.now(),
                content: [
                  {
                    type: "text",
                    text: "请直接输出图片中的中文题目与作答转录结果，不要输出任何分析或思考过程。",
                  },
                  {
                    type: "image",
                    data: input.bytes.toString("base64"),
                    mimeType: input.contentType,
                  },
                ],
              },
            ],
          },
        },
        signal,
      );
      const text = sanitizeVisionOcrOutput(result.text);
      if (!text) throw Error("VISION_OCR_EMPTY");
      return { text };
    },
  };
}

export function createOcr(
  env: Record<string, string | undefined>,
  gateway?: ModelGateway,
): OcrProvider | undefined {
  const fallback = createFallbackOcr(env);
  if (gateway?.runtime.model.input.includes("image")) {
    const vision = createVisionOcr(gateway);
    if (!fallback) return vision;
    return {
      async recognize(input, signal) {
        try {
          return await vision.recognize(input, signal);
        } catch (err) {
          if (signal.aborted) throw err;
          return fallback.recognize(input, signal);
        }
      },
    };
  }
  return fallback;
}
