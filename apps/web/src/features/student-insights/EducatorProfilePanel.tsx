import { useEffect, useState, type FormEvent } from "react";
import type {
  EducatorProfileDTO,
  EducatorProfileGender,
} from "../../../../../packages/contracts/src/educator-profile.js";
import { api, errorMessage, jsonBody } from "../../lib/api";
import { useRemote } from "../../lib/useRemote";
import { Button } from "../../components/ui/button";
import { Field, Input, Select, Textarea } from "../../components/ui/field";
import { StatusPanel } from "../../components/StatusPanel";
import { dateTime } from "./format";

const GRADE_SUGGESTIONS = [
  "小学四年级",
  "小学五年级",
  "小学六年级",
  "初一（七年级）",
  "初二（八年级）",
  "初三（九年级）",
  "高一",
  "高二",
  "高三",
];

type FormState = {
  grade: string;
  age: string;
  gender: EducatorProfileGender;
  curriculumProgress: string;
  psychologyNotes: string;
  schoolContext: string;
  familyContext: string;
  socialAndSelfContext: string;
  guidanceDos: string;
  guidanceDonts: string;
};

const EMPTY_FORM: FormState = {
  grade: "",
  age: "",
  gender: "unspecified",
  curriculumProgress: "",
  psychologyNotes: "",
  schoolContext: "",
  familyContext: "",
  socialAndSelfContext: "",
  guidanceDos: "",
  guidanceDonts: "",
};

function fromDto(dto: EducatorProfileDTO): FormState {
  return {
    grade: dto.grade ?? "",
    age: dto.age !== null ? String(dto.age) : "",
    gender: dto.gender ?? "unspecified",
    curriculumProgress: dto.curriculumProgress ?? "",
    psychologyNotes: dto.psychologyNotes ?? "",
    schoolContext: dto.schoolContext ?? "",
    familyContext: dto.familyContext ?? "",
    socialAndSelfContext: dto.socialAndSelfContext ?? "",
    guidanceDos: dto.guidanceDos ?? "",
    guidanceDonts: dto.guidanceDonts ?? "",
  };
}

export function EducatorProfilePanel({ studentId }: { studentId: string }) {
  const endpoint = `/api/admin/student-insights/students/${encodeURIComponent(studentId)}/educator-profile`;
  const remote = useRemote<EducatorProfileDTO>(endpoint);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (remote.data) {
      setForm(fromDto(remote.data));
    }
  }, [remote.data]);

  const setField = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    if (status) setStatus("");
  };

  const handleSave = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    setStatus("");
    try {
      const parsedAge = form.age.trim() ? Number(form.age.trim()) : null;
      if (
        parsedAge !== null &&
        (!Number.isInteger(parsedAge) || parsedAge < 4 || parsedAge > 25)
      ) {
        throw Error("年龄请填写 4 到 25 之间的整数");
      }
      const saved = await api<EducatorProfileDTO>(endpoint, {
        method: "POST",
        ...jsonBody({
          grade: form.grade.trim() || null,
          age: parsedAge,
          gender: form.gender,
          curriculumProgress: form.curriculumProgress.trim() || null,
          psychologyNotes: form.psychologyNotes.trim() || null,
          schoolContext: form.schoolContext.trim() || null,
          familyContext: form.familyContext.trim() || null,
          socialAndSelfContext: form.socialAndSelfContext.trim() || null,
          guidanceDos: form.guidanceDos.trim() || null,
          guidanceDonts: form.guidanceDonts.trim() || null,
        }),
      });
      remote.setData(saved);
      setStatus("教育底色与辅导画像已保存，将在学生下一次对话中生效。");
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel form-stack" aria-labelledby="educator-profile-title">
      <div className="section-head">
        <div>
          <h2 id="educator-profile-title">教育底色与辅导画像</h2>
          <p className="muted text-small">
            帮助 AI 老师理解学生的学段与心理底色；心理与多维背景备注仅管理员与 AI 老师可见，学生端完全隐藏，AI 不会直接向学生复述。
          </p>
        </div>
        <div className="row-actions">
          <span className="badge">学生端隐藏</span>
          {remote.data?.staleReminder && (
            <span className="badge">超过 90 天未更新</span>
          )}
        </div>
      </div>

      {remote.error ? (
        <StatusPanel
          state="error"
          title={remote.error}
          onRetry={remote.reload}
        />
      ) : remote.loading && !remote.data ? (
        <StatusPanel state="loading" title="正在读取辅导画像" />
      ) : (
        <form className="form-stack" onSubmit={(e) => void handleSave(e)}>
          <datalist id="educator-grade-options">
            {GRADE_SUGGESTIONS.map((item) => (
              <option key={item} value={item} />
            ))}
          </datalist>
          <div className="form-grid">
            <Field
              label="年级"
              hint="填写后，AI 出题和讲解会自动对标学段，不再反复询问年级"
            >
              <Input
                list="educator-grade-options"
                maxLength={40}
                placeholder="例如：初一（七年级）"
                value={form.grade}
                onChange={(e) => setField("grade", e.target.value)}
              />
            </Field>
            <Field label="年龄（可选）" hint="4 ~ 25 岁">
              <Input
                type="number"
                min={4}
                max={25}
                placeholder="例如：13"
                value={form.age}
                onChange={(e) => setField("age", e.target.value)}
              />
            </Field>
            <Field label="性别（可选）">
              <Select
                value={form.gender}
                onChange={(e) =>
                  setField("gender", e.target.value as EducatorProfileGender)
                }
              >
                <option value="unspecified">未说明</option>
                <option value="male">男</option>
                <option value="female">女</option>
              </Select>
            </Field>
            <Field
              label="当前教材 / 进度（可选）"
              hint="例如：人教版七下 · 因式分解与全等三角形"
            >
              <Input
                maxLength={120}
                placeholder="填写当前在学章节或备考节点"
                value={form.curriculumProgress}
                onChange={(e) => setField("curriculumProgress", e.target.value)}
              />
            </Field>
          </div>

          <div className="form-grid">
            <Field
              label="心理与情绪底色"
              hint="如：怕犯错、抗压偏弱、完美主义、需要慢节奏高肯定"
            >
              <Textarea
                rows={3}
                maxLength={400}
                placeholder="描述孩子面对难题/犯错时的情绪特点与心理需要…"
                value={form.psychologyNotes}
                onChange={(e) => setField("psychologyNotes", e.target.value)}
              />
            </Field>
            <Field
              label="学校教育情况"
              hint="如：班里进度快、基础稳但压轴题易慌、近期换了任课老师"
            >
              <Textarea
                rows={3}
                maxLength={400}
                placeholder="描述学校课堂节奏、作业压力或学科薄弱背景…"
                value={form.schoolContext}
                onChange={(e) => setField("schoolContext", e.target.value)}
              />
            </Field>
            <Field
              label="家庭教育氛围"
              hint="如：平时家里辅导偏急躁、希望 AI 老师更温和不指责"
            >
              <Textarea
                rows={3}
                maxLength={400}
                placeholder="描述家庭陪伴方式、家长期待或需要缓冲的压力源…"
                value={form.familyContext}
                onChange={(e) => setField("familyContext", e.target.value)}
              />
            </Field>
            <Field
              label="社会 / 兴趣与自我教育"
              hint="如：喜欢篮球/游戏，用生活例子更容易投入；自尊心强，喜欢自己悟出答案"
            >
              <Textarea
                rows={3}
                maxLength={400}
                placeholder="描述孩子的兴趣点、同伴社交特点与自我驱动方式…"
                value={form.socialAndSelfContext}
                onChange={(e) =>
                  setField("socialAndSelfContext", e.target.value)
                }
              />
            </Field>
          </div>

          <div className="form-grid">
            <Field
              label="给 AI 老师的建议（建议多做）"
              hint="如：先肯定做对的一小步、短句拆步、多用生活类比"
            >
              <Textarea
                rows={2}
                maxLength={300}
                placeholder="希望 AI 老师在互动中多采用的方式…"
                value={form.guidanceDos}
                onChange={(e) => setField("guidanceDos", e.target.value)}
              />
            </Field>
            <Field
              label="沟通禁区（避免踩雷）"
              hint="如：不要说“粗心”、不要和别人对比、不要一次给超过 5 行推导"
            >
              <Textarea
                rows={2}
                maxLength={300}
                placeholder="希望 AI 老师严格避免的措辞或做法…"
                value={form.guidanceDonts}
                onChange={(e) => setField("guidanceDonts", e.target.value)}
              />
            </Field>
          </div>

          {error && (
            <p className="error-text" role="alert">
              {error}
            </p>
          )}
          {status && (
            <p className="muted" role="status">
              {status}
            </p>
          )}

          <div className="form-actions">
            <Button type="submit" disabled={busy}>
              {busy ? "正在保存…" : "保存辅导画像"}
            </Button>
            {remote.data?.updatedAt && (
              <small className="muted">
                上次更新：{dateTime(remote.data.updatedAt)}
              </small>
            )}
          </div>
        </form>
      )}
    </section>
  );
}
