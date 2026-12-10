import { describe, expect, it } from "vitest";
import { educatorProfileInputSchema } from "../../packages/contracts/src/educator-profile.js";
import { buildEducatorContextPayload } from "../../apps/server/src/modules/student-insights/educator-profile.js";

describe("educator profile contracts and context builder", () => {
  it("normalizes blank strings to null and validates age bounds", () => {
    const parsed = educatorProfileInputSchema.parse({
      grade: "  初一（七年级） ",
      age: 13,
      gender: "female",
      curriculumProgress: "   ",
      psychologyNotes: "怕犯错，需要温和鼓励",
    });
    expect(parsed.grade).toBe("初一（七年级）");
    expect(parsed.curriculumProgress).toBeNull();
    expect(parsed.psychologyNotes).toBe("怕犯错，需要温和鼓励");

    expect(() =>
      educatorProfileInputSchema.parse({ age: 2 }),
    ).toThrow();
  });

  it("separates basicInfo and privateNotes cleanly and omits unspecified gender", () => {
    const payload = buildEducatorContextPayload({
      studentId: "00000000-0000-0000-0000-000000000001",
      grade: "初一",
      age: 13,
      gender: "unspecified",
      curriculumProgress: "因式分解",
      psychologyNotes: "怕被催促，需要先肯定做对的一步",
      schoolContext: "班里进度偏快",
      familyContext: "家长辅导偏急躁",
      socialAndSelfContext: "喜欢篮球，自尊心强",
      guidanceDos: "短句拆步，多用生活例子",
      guidanceDonts: "不要说粗心",
      updatedAt: new Date().toISOString(),
      staleReminder: false,
    });

    expect(payload?.basicInfo).toEqual({
      年级: "初一",
      年龄: 13,
      当前进度: "因式分解",
    });
    expect(payload?.privateNotes).toEqual({
      心理与情绪底色: "怕被催促，需要先肯定做对的一步",
      学校教育情况: "班里进度偏快",
      家庭教育氛围: "家长辅导偏急躁",
      社会与自我教育: "喜欢篮球，自尊心强",
      建议多做: "短句拆步，多用生活例子",
      避免踩雷: "不要说粗心",
    });
  });

  it("returns undefined when all fields are empty", () => {
    expect(
      buildEducatorContextPayload({
        studentId: "00000000-0000-0000-0000-000000000001",
        grade: null,
        age: null,
        gender: "unspecified",
        curriculumProgress: null,
        psychologyNotes: null,
        schoolContext: null,
        familyContext: null,
        socialAndSelfContext: null,
        guidanceDos: null,
        guidanceDonts: null,
        updatedAt: null,
        staleReminder: false,
      }),
    ).toBeUndefined();
  });
});
