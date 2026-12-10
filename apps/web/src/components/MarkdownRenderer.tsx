import { lazy, Suspense, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import "katex/dist/katex.min.css";
import { formatFriendlyMath } from "./mathFormat";
import {
  parseMathDiagramSpec,
  type MathDiagramSpec,
} from "./mathDiagramSchema";

const LazyMathDiagramCard = lazy(() =>
  import("./MathDiagram").then((m) => ({ default: m.MathDiagramCard })),
);
const LazyMathDiagramModal = lazy(() =>
  import("./MathDiagram").then((m) => ({ default: m.MathDiagramModal })),
);

export default function MarkdownRenderer({
  children,
  onFigureClick,
}: {
  children: string;
  onFigureClick?: (label: string) => void;
}) {
  const [activeDiagram, setActiveDiagram] = useState<MathDiagramSpec>();

  return (
    <div className="markdown">
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[[rehypeKatex, { strict: "ignore", trust: false }]]}
        skipHtml
        components={{
          a: ({ href, children: linkChildren }) => {
            if (href === "#xy-figure" && onFigureClick) {
              const label =
                typeof linkChildren === "string" ? linkChildren : "如图";
              return (
                <button
                  type="button"
                  className="figure-ref-chip"
                  onClick={() => onFigureClick(label)}
                  title="点击查看原图"
                >
                  {linkChildren}
                </button>
              );
            }
            return (
              <a href={href} target="_blank" rel="noopener noreferrer">
                {linkChildren}
              </a>
            );
          },
          pre: ({ children: preChildren }) => {
            const firstChild = Array.isArray(preChildren)
              ? preChildren[0]
              : preChildren;
            if (
              firstChild &&
              typeof firstChild === "object" &&
              "props" in firstChild
            ) {
              const props = firstChild.props as {
                className?: string;
                children?: unknown;
              };
              if (props.className?.includes("language-math-diagram")) {
                const raw = String(props.children ?? "");
                const spec = parseMathDiagramSpec(raw);
                if (spec) {
                  return (
                    <Suspense
                      fallback={
                        <div className="math-diagram-card muted text-small">
                          正在渲染数学示意图…
                        </div>
                      }
                    >
                      <LazyMathDiagramCard
                        spec={spec}
                        onExpand={() => setActiveDiagram(spec)}
                      />
                    </Suspense>
                  );
                }
              }
            }
            return <pre>{preChildren}</pre>;
          },
        }}
      >
        {formatFriendlyMath(children, { linkFigures: Boolean(onFigureClick) })}
      </ReactMarkdown>
      {activeDiagram && (
        <Suspense fallback={null}>
          <LazyMathDiagramModal
            spec={activeDiagram}
            onClose={() => setActiveDiagram(undefined)}
          />
        </Suspense>
      )}
    </div>
  );
}
