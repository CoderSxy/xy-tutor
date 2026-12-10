import { useEffect } from "react";
import { useLocation } from "react-router-dom";

const SITE_ORIGIN = "https://agent.nerosun.cn";
const DEFAULT_TITLE =
  "XY Tutor — AI 数学个性化学伴与错题辅导平台 | 不止做对一道题，更要学明白";
const DEFAULT_DESCRIPTION =
  "XY Tutor 是面向 K12 与初中数学的 AI 苏格拉底式个性化学伴与错题辅导平台。拒绝直接抛答案，通过分步启发引导、互动数学图形演示、图片/PDF/Word 错题识图拆题、错题复习闭环与四维个人学习记忆，帮助学生真正学明白。";

export type PageMetaOptions = {
  title: string;
  description?: string;
  canonicalPath?: string;
  noindex?: boolean;
};

function upsertMeta(name: string, content: string) {
  let el = document.querySelector<HTMLMetaElement>(`meta[name="${name}"]`);
  if (!el) {
    el = document.createElement("meta");
    el.setAttribute("name", name);
    document.head.appendChild(el);
  }
  el.setAttribute("content", content);
}

function upsertCanonical(href: string) {
  let el = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (!el) {
    el = document.createElement("link");
    el.setAttribute("rel", "canonical");
    document.head.appendChild(el);
  }
  el.setAttribute("href", href);
}

export function usePageMeta(meta: PageMetaOptions) {
  useEffect(() => {
    document.title = meta.title;
    upsertMeta("description", meta.description ?? DEFAULT_DESCRIPTION);
    upsertMeta(
      "robots",
      meta.noindex
        ? "noindex, nofollow"
        : "index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1",
    );
    upsertCanonical(
      meta.canonicalPath ? `${SITE_ORIGIN}${meta.canonicalPath}` : `${SITE_ORIGIN}/`,
    );
  }, [meta.title, meta.description, meta.canonicalPath, meta.noindex]);
}

function resolveRouteMeta(pathname: string): PageMetaOptions {
  if (pathname === "/about") {
    return {
      title: "关于 XY Tutor — 核心功能、教学理念与常见问题 | AI 数学个性化学伴",
      description:
        "了解 XY Tutor 的苏格拉底式启发教学理念、六大核心能力（交互数学图形、图/PDF/Word 错题拆题、四维个人学习记忆、教师端题库 AI 初审）及与传统搜题工具的对比。",
      canonicalPath: "/about",
      noindex: false,
    };
  }
  if (pathname === "/") {
    return {
      title: DEFAULT_TITLE,
      description: DEFAULT_DESCRIPTION,
      canonicalPath: "/",
      noindex: false,
    };
  }
  if (pathname.startsWith("/admin")) {
    return {
      title: "教研与管理后台 — XY Tutor",
      description: DEFAULT_DESCRIPTION,
      canonicalPath: "/",
      noindex: true,
    };
  }
  if (pathname === "/activate" || pathname === "/reset") {
    return {
      title: pathname === "/activate" ? "激活账号 — XY Tutor" : "重设密码 — XY Tutor",
      description: DEFAULT_DESCRIPTION,
      canonicalPath: "/",
      noindex: true,
    };
  }
  if (pathname.startsWith("/mistakes")) {
    return { title: "我的错题 — XY Tutor", canonicalPath: "/", noindex: true };
  }
  if (pathname.startsWith("/materials")) {
    return { title: "学习资料 — XY Tutor", canonicalPath: "/", noindex: true };
  }
  if (pathname.startsWith("/study")) {
    return { title: "AI 启发辅导 — XY Tutor", canonicalPath: "/", noindex: true };
  }
  if (pathname.startsWith("/history")) {
    return { title: "学习记录 — XY Tutor", canonicalPath: "/", noindex: true };
  }
  if (pathname.startsWith("/profile")) {
    return { title: "个人设置 — XY Tutor", canonicalPath: "/", noindex: true };
  }
  return {
    title: DEFAULT_TITLE,
    description: DEFAULT_DESCRIPTION,
    canonicalPath: "/",
    noindex: true,
  };
}

export function RouteMetaSync() {
  const { pathname } = useLocation();
  usePageMeta(resolveRouteMeta(pathname));
  return null;
}
