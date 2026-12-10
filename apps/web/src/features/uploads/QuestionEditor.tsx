import { useState } from "react";
import { Button } from "../../components/ui/button";
import { Field, Input, Textarea } from "../../components/ui/field";
import { Markdown } from "../../components/Markdown";

export type EditableQuestion = {
  key: string;
  candidateIds: string[];
  stem: string;
  studentAnswer?: string;
  teacherAnnotation?: string;
  sources: { pageIndex: number; bbox: number[] }[];
  selected: boolean;
};

export function QuestionEditor({
  question,
  index,
  onChange,
  onSplit,
  onView,
}: {
  question: EditableQuestion;
  index: number;
  onChange: (patch: Partial<EditableQuestion>) => void;
  onSplit: () => void;
  onView: () => void;
}) {
  const [editing, setEditing] = useState(!question.stem.trim());

  return (
    <section className="recognition-question">
      <div className="section-head">
        <label className="checkline">
          <input
            type="checkbox"
            checked={question.selected}
            onChange={(e) => onChange({ selected: e.target.checked })}
            aria-label={`选择第${index + 1}题`}
          />
          <strong>第 {index + 1} 题</strong>
        </label>
        <div className="row-actions">
          <Button variant="ghost" size="small" onClick={onView}>
            核对原图
          </Button>
          <Button
            variant="ghost"
            size="small"
            onClick={() => setEditing((v) => !v)}
          >
            {editing ? "完成编辑" : "编辑"}
          </Button>
          <Button variant="ghost" size="small" onClick={onSplit}>
            拆分
          </Button>
        </div>
      </div>

      {editing ? (
        <>
          <Field label={`第${index + 1}题题干`}>
            <Textarea
              rows={5}
              value={question.stem}
              onChange={(e) => onChange({ stem: e.target.value })}
            />
          </Field>
          <div className="form-grid">
            <Field
              label={`第${index + 1}题学生原答（可选）`}
              hint="非红笔手写：学生原本的做题过程与作答"
            >
              <Input
                value={question.studentAnswer ?? ""}
                onChange={(e) => onChange({ studentAnswer: e.target.value })}
              />
            </Field>
            <Field
              label={`第${index + 1}题红笔订正 / 批注（可选）`}
              hint="红笔字迹：学生重新对的答案或老师批改"
            >
              <Input
                value={question.teacherAnnotation ?? ""}
                onChange={(e) =>
                  onChange({ teacherAnnotation: e.target.value })
                }
              />
            </Field>
          </div>
        </>
      ) : (
        <div className="recognition-preview">
          <div className="recognition-preview-stem">
            <Markdown onFigureClick={() => onView()}>{question.stem}</Markdown>
          </div>
          {question.studentAnswer && (
            <div className="import-card-answer">
              <span className="muted text-small">学生原答：</span>
              <Markdown>{question.studentAnswer}</Markdown>
            </div>
          )}
          {question.teacherAnnotation && (
            <div className="import-card-answer">
              <span className="muted text-small">红笔订正 / 批注：</span>
              <Markdown>{question.teacherAnnotation}</Markdown>
            </div>
          )}
        </div>
      )}

      <small className="muted">
        来源：
        {[
          ...new Set(question.sources.map((s) => `第 ${s.pageIndex + 1} 页`)),
        ].join("、")}
      </small>
    </section>
  );
}
