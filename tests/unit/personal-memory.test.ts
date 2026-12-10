import { describe, expect, it } from "vitest";
import {
  buildMemoryContextPayload,
  normalizeMemorySlug,
  parseMemoryExtraction,
} from "../../apps/server/src/modules/personal-memory/service.js";

describe("personal-memory extraction and context helpers", () => {
  it("parses fenced JSON extraction output cleanly", () => {
    const raw = [
      "```json",
      JSON.stringify({
        upsert: [
          {
            kind: "pitfall",
            slug: "sign-flip-brackets",
            label: "去括号遇负号易漏变号",
            detail: "整式加减展开时常忘记括号内第二项变号",
            topic: "整式加减",
          },
          {
            kind: "strength",
            slug: "diff-of-squares",
            label: "平方差公式识别很快",
          },
        ],
        improve: ["factor-common-first"],
      }),
      "```",
    ].join("\n");

    const parsed = parseMemoryExtraction(raw);
    expect(parsed.upsert).toHaveLength(2);
    expect(parsed.upsert[0]?.kind).toBe("pitfall");
    expect(parsed.improve).toEqual(["factor-common-first"]);
  });

  it("normalizes slugs safely for Chinese and ASCII labels", () => {
    expect(normalizeMemorySlug("去括号 遇负号！")).toBe("去括号-遇负号");
    expect(normalizeMemorySlug("  Sign_Flip 123 ")).toBe("sign_flip-123");
    expect(normalizeMemorySlug("!!!")).toBe("note");
  });

  it("ranks active pitfalls by hitCount, promotes improved pitfalls to strengths, and caps payload size", () => {
    const now = new Date("2026-11-30T10:00:00Z");
    const earlier = new Date("2026-11-20T10:00:00Z");
    const payload = buildMemoryContextPayload(
      [
        {
          id: "1",
          memoryKey: "preference",
          kind: "preference",
          content: { value: "分步讲解" },
          taskId: null,
          updatedAt: now,
        },
        {
          id: "2",
          memoryKey: "goal",
          kind: "goal",
          content: { value: "期中数学冲95分" },
          taskId: null,
          updatedAt: now,
        },
        {
          id: "3",
          memoryKey: "pitfall:low",
          kind: "pitfall",
          content: { label: "应用题偶发漏写单位", hitCount: 1, status: "active" },
          taskId: null,
          updatedAt: now,
        },
        {
          id: "4",
          memoryKey: "pitfall:high",
          kind: "pitfall",
          content: {
            label: "去括号遇负号常漏变号",
            detail: "尤其在多项式相减时",
            topic: "整式加减",
            hitCount: 4,
            status: "active",
          },
          taskId: null,
          updatedAt: earlier,
        },
        {
          id: "5",
          memoryKey: "pitfall:fixed",
          kind: "pitfall",
          content: {
            label: "移项忘变号",
            hitCount: 2,
            status: "improved",
          },
          taskId: null,
          updatedAt: now,
        },
        {
          id: "6",
          memoryKey: "preference:short",
          kind: "preference",
          content: { label: "喜欢短句先提示再自己算" },
          taskId: null,
          updatedAt: now,
        },
      ],
      ["去括号符号错误", "去括号符号错误", "漏提公因式"],
    );

    expect(payload).toBeDefined();
    expect(payload?.profile).toEqual({
      preference: "分步讲解",
      goal: "期中数学冲95分",
    });
    expect(payload?.pitfalls?.[0]?.label).toBe("去括号遇负号常漏变号");
    expect(payload?.pitfalls?.[0]?.hitCount).toBe(4);
    expect(payload?.strengths).toContain("已改善：移项忘变号");
    expect(payload?.preferenceNotes).toEqual(["喜欢短句先提示再自己算"]);
    expect(payload?.recentErrorCauses).toEqual(["去括号符号错误", "漏提公因式"]);
  });
});
