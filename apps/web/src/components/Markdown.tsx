import { lazy, Suspense } from "react";
const Renderer = lazy(() => import("./MarkdownRenderer"));
export function Markdown({
  children,
  onFigureClick,
}: {
  children: string;
  onFigureClick?: (label: string) => void;
}) {
  return (
    <Suspense
      fallback={
        <div className="markdown" style={{ whiteSpace: "pre-wrap" }}>
          {children}
        </div>
      }
    >
      <Renderer onFigureClick={onFigureClick}>{children}</Renderer>
    </Suspense>
  );
}
