import { useState, useEffect, useCallback, useRef } from "react";
import { api, jsonBody, errorMessage } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import type { MessageHistory } from "../../lib/types";
import type { ImageSubmission } from "../../../../../packages/contracts/src/conversation-images.js";
type Run = { id: string; status: string; content: string | null };
// 计时的收尾事件。计时出问题时它可以是空的，答案照样要能交。
type TimingHandoff = { episodeId?: string; timingFinalEvent?: unknown };
export function useTutorRun(conversationId?: string) {
  const a = useAuth();
  const [messages, setMessages] = useState<MessageHistory[]>([]),
    [stream, setStream] = useState(""),
    [runId, setRunId] = useState<string>(),
    [status, setStatus] = useState("idle"),
    [error, setError] = useState(""),
    [timingWarning, setTimingWarning] = useState(""),
    [messagesLoading, setMessagesLoading] = useState(false);
  const lastId = useRef("0");
  const activeConversation = useRef(conversationId);
  activeConversation.current = conversationId;
  const reload = useCallback(async () => {
    if (!conversationId) return;
    const list = await api<MessageHistory[]>(
      a.scoped(`/api/conversations/${conversationId}/messages`),
    );
    // 切换会话后旧请求可能后到，不能让它把新会话的消息覆盖掉
    if (activeConversation.current === conversationId) setMessages(list);
  }, [conversationId, a.studentId]);
  useEffect(() => {
    setStream("");
    setRunId(undefined);
    setStatus("idle");
    if (!conversationId) {
      setMessages([]);
      setMessagesLoading(false);
      return;
    }
    setMessagesLoading(true);
    void reload()
      .catch((e) => setError(errorMessage(e)))
      .finally(() => {
        if (activeConversation.current === conversationId)
          setMessagesLoading(false);
      });
    const key = `xy.run.${conversationId}`;
    void api<Run | null>(
      a.scoped(`/api/conversations/${conversationId}/latest-run`),
    )
      .then((r) => {
        if (
          r &&
          ["queued", "running", "failed", "interrupted", "cancelled"].includes(
            r.status,
          )
        ) {
          lastId.current = "0";
          setRunId(r.id);
          setStatus(r.status);
          sessionStorage.setItem(key, r.id);
        }
      })
      .catch(() => {});
    const old = sessionStorage.getItem(key);
    if (old)
      void api<Run>(a.scoped(`/api/runs/${old}`))
        .then((r) => {
          if (["queued", "running"].includes(r.status)) {
            lastId.current = "0";
            setRunId(old);
            setStatus(r.status);
          } else {
            sessionStorage.removeItem(key);
            if (["failed", "interrupted", "cancelled"].includes(r.status)) {
              setRunId(old);
              setStatus(r.status);
            } else {
              void reload();
            }
          }
        })
        .catch(() => sessionStorage.removeItem(key));
  }, [conversationId, reload]);
  useEffect(() => {
    if (!runId || !conversationId) return;
    const source = new EventSource(
      a.scoped(`/api/runs/${runId}/events?after=${lastId.current}`),
    );
    const handle = (event: MessageEvent) => {
      const value = JSON.parse(event.data);
      if (value.id && BigInt(value.id) <= BigInt(lastId.current)) return;
      if (value.id) lastId.current = value.id;
      const data = value.data ?? {};
      if (value.type === "text_delta") {
        setStatus("running");
        setStream((s) => s + String(data.text ?? ""));
      }
      if (value.type === "started") setStatus("running");
      if (value.type === "message_completed") {
        setStream("");
        void reload();
      }
      if (
        value.type === "done" ||
        value.type === "failed" ||
        value.type === "cancelled"
      ) {
        source.close();
        setStatus(value.type === "done" ? "idle" : value.type);
        setStream("");
        sessionStorage.removeItem(`xy.run.${conversationId}`);
        void reload();
        if (value.type === "failed")
          setError(data.message ?? "回答中断，可以继续提问");
      }
    };
    for (const name of [
      "queued",
      "started",
      "text_delta",
      "message_completed",
      "done",
      "failed",
      "cancelled",
    ])
      source.addEventListener(name, handle as EventListener);
    source.onerror = () => {
      setStatus("reconnecting");
      void api<Run>(a.scoped(`/api/runs/${runId}`))
        .then((r) => {
          if (!["queued", "running"].includes(r.status)) {
            source.close();
            setStatus(r.status === "succeeded" ? "idle" : r.status);
            sessionStorage.removeItem(`xy.run.${conversationId}`);
            setStream("");
            void reload();
          }
        })
        .catch(() => {});
    };
    return () => source.close();
  }, [runId, conversationId, reload, a.studentId]);
  const submit = async (
    input: string | ImageSubmission,
    questionVersionId?: string,
    timing?: () => Promise<TimingHandoff>,
    intent?: "answer" | "question",
  ) => {
    if (!conversationId) return false;
    const submission: ImageSubmission =
      typeof input === "string" ? { message: input, attachmentIds: [] } : input;
    const message = submission.message;
    const attachments = submission.attachmentIds;
    const question =
      intent === "question"
        ? undefined
        : (submission.questionVersionId ?? questionVersionId);
    setError("");
    setTimingWarning("");
    let handoff: TimingHandoff | undefined;
    if (timing && question) {
      // 计时只是附带证据：它自己出错时不能拦住这次提交。
      try {
        const value = await timing();
        if (value?.episodeId || value?.timingFinalEvent) handoff = value;
      } catch {
        handoff = undefined;
      }
    }
    const pendingKey = `xy.pending.${conversationId}`;
    const signature = JSON.stringify([message, question ?? null, attachments]);
    let pending: { signature: string; requestKey: string } | undefined;
    try {
      pending =
        JSON.parse(sessionStorage.getItem(pendingKey) ?? "null") ?? undefined;
    } catch {
      /* discard invalid local state */
    }
    if (pending?.signature !== signature)
      pending = { signature, requestKey: crypto.randomUUID() };
    sessionStorage.setItem(pendingKey, JSON.stringify(pending));
    try {
      const result = await api<{ runId: string; timingWarning?: string | null }>(
        a.scoped(`/api/conversations/${conversationId}/runs`),
        {
          method: "POST",
            ...jsonBody({
            message,
            requestKey: pending!.requestKey,
            intent: intent ?? (question ? "answer" : "question"),
            ...(question ? { questionVersionId: question } : {}),
            attachmentIds: attachments,
            ...(handoff ?? {}),
          }),
        },
      );
      lastId.current = "0";
      setStream("");
      setStatus("queued");
      setRunId(result.runId);
      sessionStorage.setItem(`xy.run.${conversationId}`, result.runId);
      sessionStorage.removeItem(pendingKey);
      if (result.timingWarning) setTimingWarning(result.timingWarning);
      void reload().catch((e) => setError(errorMessage(e)));
      return true;
    } catch (e) {
      setError(errorMessage(e));
      return false;
    }
  };
  const cancel = async () => {
    if (runId) {
      await api(a.scoped(`/api/runs/${runId}/cancel`), { method: "POST" });
      setStatus("cancelled");
    }
  };
  const retry = async () => {
    if (!runId || !conversationId) return;
    const key = `xy.retry.${runId}`;
    let retryKey = sessionStorage.getItem(key);
    if (!retryKey) {
      retryKey = crypto.randomUUID();
      sessionStorage.setItem(key, retryKey);
    }
    try {
      const result = await api<{ runId: string }>(
        a.scoped(`/api/runs/${runId}/retry`),
        { method: "POST", ...jsonBody({ requestKey: retryKey }) },
      );
      lastId.current = "0";
      setError("");
      setStream("");
      setStatus("queued");
      setRunId(result.runId);
      sessionStorage.setItem(`xy.run.${conversationId}`, result.runId);
      sessionStorage.removeItem(key);
      void reload().catch((e) => setError(errorMessage(e)));
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  return {
    messages,
    messagesLoading,
    stream,
    status,
    error,
    timingWarning,
    setError,
    submit,
    cancel,
    retry,
    reload,
    busy: ["queued", "running", "reconnecting"].includes(status),
  };
}
