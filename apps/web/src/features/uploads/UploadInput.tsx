import {
  DOCX_MIME,
  MARKDOWN_MIME,
  QUESTION_BANK_IMPORT_CONTENT_TYPES,
  fileTooLarge,
} from "../../../../../packages/contracts/src/file-limits.js";
import { useState, useRef, useEffect } from "react";
import { Upload, RotateCw, FileText, Camera } from "lucide-react";
import { useAuth } from "../../lib/auth";
import { api, jsonBody, errorMessage } from "../../lib/api";
import { Button } from "../../components/ui/button";
import { StatusPanel } from "../../components/StatusPanel";
import { prepareMaterialImage } from "./imagePrepare";

const KNOWLEDGE_TYPES = [
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
  "text/plain",
  MARKDOWN_MIME,
];

function markdownFile(file: File): File | undefined {
  if (file.type === MARKDOWN_MIME) return file;
  if (/\.(md|markdown)$/i.test(file.name))
    return new File([file], file.name, { type: MARKDOWN_MIME });
}

function knowledgeFile(file: File): File | null {
  const name = file.name.toLowerCase();
  const type =
    file.type === "application/pdf" || name.endsWith(".pdf")
      ? "application/pdf"
      : ["image/png", "image/jpeg", "image/webp"].includes(file.type)
        ? file.type
        : file.type === "text/plain" || name.endsWith(".txt")
          ? "text/plain"
          : null;
  if (!type) return null;
  return file.type === type ? file : new File([file], file.name, { type });
}

// 浏览器对 .docx 常给出空 MIME 或 octet-stream；按扩展名归一化。
function questionBankFile(file: File): File | null {
  const name = file.name.toLowerCase();
  const type =
    file.type === DOCX_MIME || name.endsWith(".docx")
      ? DOCX_MIME
      : file.type === "application/pdf" || name.endsWith(".pdf")
        ? "application/pdf"
        : ["image/png", "image/jpeg", "image/webp"].includes(file.type)
          ? file.type
          : null;
  if (!type) return null;
  return file.type === type ? file : new File([file], file.name, { type });
}

export function UploadInput({
  purpose,
  imagesOnly = false,
  multiple = false,
  onUploaded,
}: {
  imagesOnly?: boolean;
  multiple?: boolean;
  purpose:
    | "textbook"
    | "student_material"
    | "knowledge_source"
    | "question_bank_import";
  onUploaded: (id: string, name?: string) => Promise<void>;
}) {
  const a = useAuth();
  const ref = useRef<HTMLInputElement>(null),
    camera = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]),
    [preview, setPreview] = useState(""),
    [rotation, setRotation] = useState(0),
    [busy, setBusy] = useState(false),
    [progress, setProgress] = useState(0),
    [uploadingIndex, setUploadingIndex] = useState(0),
    [error, setError] = useState("");
  const file = files[0];
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview);
    },
    [preview],
  );
  const validateOne = (raw: File): File | string => {
    const f =
      purpose === "knowledge_source"
        ? markdownFile(raw) ?? knowledgeFile(raw)
        : purpose === "question_bank_import" || purpose === "student_material"
          ? markdownFile(raw) ?? questionBankFile(raw)
          : raw;
    const allowed: readonly string[] =
      purpose === "knowledge_source"
        ? KNOWLEDGE_TYPES
        : purpose === "question_bank_import" || purpose === "student_material"
          ? QUESTION_BANK_IMPORT_CONTENT_TYPES
          : ["application/pdf", "image/png", "image/jpeg", "image/webp"];
    if (!f || !allowed.includes(f.type) || (imagesOnly && !f.type.startsWith("image/"))) {
      if (imagesOnly) return "请选择 JPG、PNG 或 WebP 图片";
      return purpose === "knowledge_source"
        ? "请选择 TXT、Markdown、PDF、JPG、PNG 或 WebP 文件"
        : purpose === "question_bank_import" || purpose === "student_material"
          ? "请选择 Markdown、Word (.docx)、PDF、JPG、PNG 或 WebP 文件（旧版 .doc 请先另存为 .docx 或 PDF）"
          : "请选择 PDF、JPG、PNG 或 WebP 文件";
    }
    if (purpose === "textbook" && f.type !== "application/pdf") {
      return "电子教材请上传 PDF 文件";
    }
    if (fileTooLarge(purpose, f.type, f.size)) {
      return purpose === "textbook"
        ? "教材PDF必须小于50MB"
        : purpose === "knowledge_source"
          ? "文本需小于10MB，照片≤20MB，PDF小于30MB"
          : purpose === "question_bank_import" || purpose === "student_material"
            ? "文件超过限制：Markdown<10MB，Word≤20MB，照片≤20MB，PDF≤30MB"
            : "文件超过限制：照片≤20MB，PDF≤30MB";
    }
    return f;
  };
  const chooseMany = (rawList: FileList | File[] | null | undefined) => {
    if (!rawList || rawList.length === 0) return;
    setError("");
    const incoming = multiple ? Array.from(rawList) : [rawList[0]!];
    const accepted: File[] = [];
    const errors: string[] = [];
    for (const raw of incoming) {
      const checked = validateOne(raw);
      if (typeof checked === "string") {
        errors.push(`${raw.name}：${checked}`);
      } else {
        accepted.push(checked);
      }
    }
    if (errors.length) setError(errors.join("；"));
    if (!accepted.length) return;
    if (preview) URL.revokeObjectURL(preview);
    const nextFiles = multiple ? [...files, ...accepted].slice(0, 20) : [accepted[0]!];
    setFiles(nextFiles);
    setRotation(0);
    const first = nextFiles[0];
    setPreview(
      nextFiles.length === 1 && first?.type.startsWith("image/")
        ? URL.createObjectURL(first)
        : "",
    );
  };
  const uploadOne = async (target: File, rot: number) => {
    const passthrough =
      target.type === "text/plain" ||
      target.type === MARKDOWN_MIME ||
      target.type === DOCX_MIME;
    const blob = passthrough ? target : await prepareMaterialImage(target, rot);
    const type =
      target.type === "application/pdf"
        ? "application/pdf"
        : passthrough
          ? target.type
          : "image/jpeg";
    const grant = await api<{
      fileId: string;
      url: string;
      headers: Record<string, string>;
    }>(a.scoped("/api/uploads"), {
      method: "POST",
      ...jsonBody({
        name: target.name,
        contentType: type,
        size: blob.size,
        purpose,
        ...(purpose === "student_material" ? { studentId: a.studentId } : {}),
      }),
    });
    await new Promise<void>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("PUT", grant.url);
      for (const [key, value] of Object.entries(grant.headers))
        xhr.setRequestHeader(key, value);
      xhr.timeout = 120000;
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable)
          setProgress(Math.round((e.loaded / e.total) * 100));
      };
      xhr.onload = () =>
        xhr.status >= 200 && xhr.status < 300
          ? resolve()
          : reject(Error("上传未成功，请重试"));
      xhr.onerror = () => reject(Error("文件上传连接失败，请检查网络"));
      xhr.ontimeout = () => reject(Error("文件上传超时，请重试"));
      xhr.send(blob);
    });
    await api(a.scoped(`/api/uploads/${grant.fileId}/complete`), {
      method: "POST",
    });
    await onUploaded(grant.fileId, target.name);
  };
  const upload = async () => {
    if (!files.length) return;
    setBusy(true);
    setError("");
    setProgress(0);
    setUploadingIndex(0);
    try {
      for (let idx = 0; idx < files.length; idx++) {
        setUploadingIndex(idx + 1);
        setProgress(0);
        await uploadOne(files[idx]!, files.length === 1 ? rotation : 0);
      }
      setFiles([]);
      if (preview) URL.revokeObjectURL(preview);
      setPreview("");
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
      setUploadingIndex(0);
    }
  };
  if (a.capabilities && !a.capabilities.uploadsConfigured)
    return (
      <StatusPanel title="文件存储尚未启用">
        请联系管理员完成文件存储配置后再上传。已保存的学习记录仍可查看。
      </StatusPanel>
    );
  return (
    <div
      className="upload-control"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        if (!busy) chooseMany(e.dataTransfer.files);
      }}
    >
      <input
        ref={ref}
        type="file"
        multiple={multiple}
        className="sr-only"
        accept={
          imagesOnly ? "image/png,image/jpeg,image/webp" : purpose === "textbook"
            ? "application/pdf"
            : purpose === "knowledge_source"
              ? ".txt,.md,.markdown,text/markdown,.pdf,image/jpeg,image/png,image/webp"
              : purpose === "question_bank_import" ||
                  purpose === "student_material"
                ? ".md,.markdown,text/markdown,.docx,.pdf,image/jpeg,image/png,image/webp"
                : ".pdf,image/jpeg,image/png,image/webp"
        }
        onChange={(e) => {
          chooseMany(e.target.files);
          e.target.value = "";
        }}
        aria-label="选择上传文件"
      />
      <input
        ref={camera}
        type="file"
        className="sr-only"
        accept="image/*"
        capture="environment"
        onChange={(e) => {
          chooseMany(e.target.files);
          e.target.value = "";
        }}
        aria-label="拍照上传"
      />
      {files.length > 0 ? (
        <>
          {files.length === 1 && file ? (
            <div className="file-preview">
              {preview ? (
                <img
                  src={preview}
                  alt="待上传照片预览"
                  style={{ transform: `rotate(${rotation}deg)` }}
                />
              ) : (
                <FileText size={32} />
              )}
              <strong>{file.name}</strong>
              <span className="muted text-small">
                {(file.size / 1024 ** 2).toFixed(1)} MB
              </span>
            </div>
          ) : (
            <div className="form-stack" style={{ width: "100%", textAlign: "left" }}>
              <strong>已选择 {files.length} 个文件（最多一次 20 个）</strong>
              {files.map((item, idx) => (
                <div className="list-row" key={`${item.name}-${idx}`} style={{ padding: "6px 0" }}>
                  <div className="grow">
                    <span>{item.name}</span>{" "}
                    <small className="muted">
                      ({(item.size / 1024 ** 2).toFixed(1)} MB)
                    </small>
                  </div>
                  {!busy && (
                    <Button
                      variant="ghost"
                      size="small"
                      onClick={() =>
                        setFiles((prev) => prev.filter((_, i) => i !== idx))
                      }
                    >
                      移除
                    </Button>
                  )}
                </div>
              ))}
            </div>
          )}
          <div className="form-actions">
            {preview && files.length === 1 && (
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => setRotation((v) => (v + 90) % 360)}
              >
                <RotateCw size={16} />
                旋转
              </Button>
            )}
            {multiple && (
              <Button
                variant="outline"
                disabled={busy || files.length >= 20}
                onClick={() => ref.current?.click()}
              >
                继续添加文件
              </Button>
            )}
            <Button disabled={busy} onClick={() => void upload()}>
              <Upload size={16} />
              {busy
                ? files.length > 1
                  ? `上传第 ${uploadingIndex}/${files.length} 个 (${progress}%)`
                  : `上传中 ${progress}%`
                : files.length > 1
                  ? `确认上传全部 ${files.length} 个文件`
                  : "确认上传"}
            </Button>
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() => {
                setFiles([]);
                if (preview) URL.revokeObjectURL(preview);
                setPreview("");
              }}
            >
              重新选择
            </Button>
          </div>
        </>
      ) : (
        <>
          <Upload size={32} />
          <h3>
            {purpose === "textbook"
              ? "上传电子教材 PDF"
              : purpose === "knowledge_source"
                ? "上传知识点文本或资料"
                : purpose === "question_bank_import"
                  ? "批量上传试卷 / 题库"
                  : "上传题目、作业或考试资料"}
          </h3>
          <p className="muted">
            {imagesOnly ? "支持 JPG、PNG 和 WebP。" : purpose === "knowledge_source"
              ? "支持 TXT、Markdown、PDF 与照片，照片会适度压缩后识别。"
              : purpose === "question_bank_import"
                ? "支持 Markdown、.docx、PDF 与试卷照片，自动跨页拆题、配对答案并查重，审核后一键发布。"
                : "支持 Markdown、.docx、PDF 和照片，可选择或拖放文件。"}
          </p>
          <div className="form-actions">
            <Button variant="outline" onClick={() => ref.current?.click()}>
              选择文件
            </Button>
            {purpose === "student_material" && (
              <Button variant="ghost" onClick={() => camera.current?.click()}>
                <Camera size={16} />
                拍照
              </Button>
            )}
          </div>
          <small className="muted">
            {imagesOnly ? "照片≤20MB（自动压缩）" : purpose === "textbook"
              ? "教材PDF<50MB、500页；扫描页会按页使用OCR"
              : purpose === "knowledge_source"
                ? "文本<10MB，照片≤20MB（自动压缩），PDF<30MB"
                : purpose === "question_bank_import"
                  ? "Markdown<10MB，Word (.docx) ≤20MB，照片≤20MB（自动压缩），PDF≤30MB"
                  : "Markdown<10MB，Word (.docx) ≤20MB，照片≤20MB（自动压缩），PDF≤30MB、100页"}
          </small>
        </>
      )}
      {error && (
        <p role="alert" className="error-text">
          {error}
        </p>
      )}
    </div>
  );
}
