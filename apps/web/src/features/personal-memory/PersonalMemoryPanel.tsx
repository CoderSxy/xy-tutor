import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import {
  memoryPreferences,
  type MemoryItem,
  type MemoryProfile,
  type PersonalMemory,
} from "../../../../../packages/contracts/src/personal-memory.js";
import { Button } from "../../components/ui/button";
import { Field, Input, Select } from "../../components/ui/field";
import { StatusPanel } from "../../components/StatusPanel";
import { api, errorMessage, jsonBody } from "../../lib/api";
import { useRemote } from "../../lib/useRemote";

const empty: MemoryProfile = { goal: "", preference: null };
const labels: Record<MemoryItem["kind"], string> = {
  preference: "讲解偏好",
  goal: "学习目标",
  pitfall: "常见易错点",
  strength: "擅长与进步",
  observation: "作答记录",
};

function memoryText(item: MemoryItem) {
  if (item.kind === "observation") {
    return `${item.content.skill} · 核验正确 ${item.content.correct} 次，错误 ${item.content.incorrect} 次`;
  }
  if (item.kind === "pitfall") {
    const statusTag = item.content.status === "improved" ? "（已改善）" : "";
    const hits =
      item.content.hitCount && item.content.hitCount > 1
        ? ` · 出现 ${item.content.hitCount} 次`
        : "";
    const detail = item.content.detail ? `：${item.content.detail}` : "";
    return `${item.content.label ?? item.content.value ?? ""}${statusTag}${hits}${detail}`;
  }
  if (item.kind === "strength") {
    const detail = item.content.detail ? `：${item.content.detail}` : "";
    return `${item.content.label ?? item.content.value ?? ""}${detail}`;
  }
  return item.content.label ?? item.content.value ?? "";
}

export function PersonalMemoryPanel() {
  const path = "/api/personal-memory";
  const memory = useRemote<PersonalMemory>(path);
  const [profile, setProfile] = useState(empty);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    setProfile(memory.data?.profile ?? empty);
  }, [memory.data]);

  const mutate = async (method: string, suffix = "", input?: unknown) => {
    setBusy(true);
    setError("");
    try {
      memory.setData(
        await api<PersonalMemory>(path + suffix, {
          method,
          ...(input === undefined ? {} : jsonBody(input)),
        }),
      );
      setConfirmDelete(false);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  };

  const save = (event: FormEvent) => {
    event.preventDefault();
    void mutate("PUT", "/profile", profile);
  };

  return (
    <section
      aria-labelledby="personal-memory-title"
      className="panel section-spacer form-stack"
    >
      <div>
        <h2 id="personal-memory-title">个人记忆</h2>
        <p className="muted">
          默认开启。老师会在新会话里结合你的学习目标、讲解偏好、常见易错点与进步记录，提供更贴合的引导；你随时可以关闭或删除单条记录。
        </p>
      </div>
      {memory.error ? (
        <StatusPanel
          state="error"
          title={memory.error}
          onRetry={memory.reload}
        />
      ) : !memory.data ? (
        <StatusPanel state="loading" title="正在读取个人记忆" />
      ) : (
        <>
          <label className="checkline">
            <input
              type="checkbox"
              checked={memory.data.enabled}
              disabled={busy}
              onChange={(event) =>
                void mutate("PATCH", "", { enabled: event.target.checked })
              }
            />
            允许辅导使用个人记忆
          </label>
          {memory.data.enabled && (
            <form className="form-stack" onSubmit={save}>
              <Field label="当前学习目标">
                <Input
                  maxLength={120}
                  value={profile.goal}
                  onChange={(event) =>
                    setProfile({ ...profile, goal: event.target.value })
                  }
                />
              </Field>
              <Field label="记住的讲解偏好">
                <Select
                  value={profile.preference ?? ""}
                  onChange={(event) =>
                    setProfile({
                      ...profile,
                      preference: (event.target.value ||
                        null) as MemoryProfile["preference"],
                    })
                  }
                >
                  <option value="">沿用会话中的偏好</option>
                  {memoryPreferences.map((preference) => (
                    <option key={preference}>{preference}</option>
                  ))}
                </Select>
              </Field>
              <div className="form-actions">
                <Button disabled={busy} type="submit">
                  保存记忆设置
                </Button>
              </div>
            </form>
          )}
          {memory.data.items.map((item) => (
            <div className="list-row" key={item.id}>
              <div className="grow">
                <strong>{labels[item.kind]}</strong>
                <div>{memoryText(item)}</div>
                {item.taskId ? (
                  <Link to={`/study/${item.taskId}`}>查看来源会话</Link>
                ) : (
                  <small className="muted">本人设置</small>
                )}
              </div>
              <Button
                variant="ghost"
                disabled={busy}
                aria-label={`删除${labels[item.kind]} ${memoryText(item)}`}
                onClick={() => void mutate("DELETE", "/" + item.id)}
              >
                删除
              </Button>
            </div>
          ))}
          {memory.data.items.length > 0 && (
            <div className="form-actions">
              {confirmDelete ? (
                <>
                  <Button
                    variant="danger"
                    disabled={busy}
                    onClick={() => void mutate("DELETE")}
                  >
                    确认清空个人记忆
                  </Button>
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={() => setConfirmDelete(false)}
                  >
                    取消
                  </Button>
                </>
              ) : (
                <Button
                  variant="ghost"
                  disabled={busy}
                  onClick={() => setConfirmDelete(true)}
                >
                  清空个人记忆
                </Button>
              )}
            </div>
          )}
        </>
      )}
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
