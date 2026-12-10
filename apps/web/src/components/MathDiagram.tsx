import * as Dialog from "@radix-ui/react-dialog";
import { Maximize2, X } from "lucide-react";
import {
  Circle,
  Coordinates,
  Line,
  Mafs,
  Plot,
  Point,
  Polygon,
  Text,
  Vector,
} from "mafs";
import "mafs/core.css";
import { Button } from "./ui/button";
import {
  computeDiagramViewBox,
  evaluateMathExpr,
  type MathDiagramSpec,
} from "./mathDiagramSchema";

const DEFAULT_COLOR = "#0284c7";

function rightAngleSegments(
  vertex: [number, number],
  p1: [number, number],
  p2: [number, number],
  size = 0.35,
): [[number, number], [number, number]][] {
  const [vx, vy] = vertex;
  const dx1 = p1[0] - vx;
  const dy1 = p1[1] - vy;
  const len1 = Math.hypot(dx1, dy1);
  const dx2 = p2[0] - vx;
  const dy2 = p2[1] - vy;
  const len2 = Math.hypot(dx2, dy2);
  if (len1 < 1e-6 || len2 < 1e-6) return [];
  const u1: [number, number] = [(dx1 / len1) * size, (dy1 / len1) * size];
  const u2: [number, number] = [(dx2 / len2) * size, (dy2 / len2) * size];
  const a: [number, number] = [vx + u1[0], vy + u1[1]];
  const b: [number, number] = [vx + u1[0] + u2[0], vy + u1[1] + u2[1]];
  const c: [number, number] = [vx + u2[0], vy + u2[1]];
  return [
    [a, b],
    [b, c],
  ];
}

function polygonCenter(points: [number, number][]): [number, number] {
  const n = points.length;
  const sx = points.reduce((acc, p) => acc + p[0], 0);
  const sy = points.reduce((acc, p) => acc + p[1], 0);
  return [sx / n, sy / n];
}

export function MathDiagramCanvas({
  spec,
  height = 220,
  interactive = false,
}: {
  spec: MathDiagramSpec;
  height?: number;
  interactive?: boolean;
}) {
  const viewBox = computeDiagramViewBox(spec);
  const showGrid =
    spec.grid === true || (spec.grid !== false && spec.functions.length > 0);

  return (
    <div className="math-diagram-canvas">
      <Mafs
        viewBox={viewBox}
        height={height}
        pan={interactive}
        zoom={interactive ? { min: 0.4, max: 4 } : false}
        preserveAspectRatio="contain"
      >
        {showGrid && <Coordinates.Cartesian />}

        {spec.polygons.map((poly, idx) => {
          const center = polygonCenter(poly.points);
          return (
            <g key={`poly-${idx}`}>
              <Polygon
                points={poly.points}
                color={poly.color ?? DEFAULT_COLOR}
                fillOpacity={poly.fillOpacity ?? 0.14}
                strokeStyle={poly.strokeStyle ?? "solid"}
              />
              {poly.label && (
                <Text x={center[0]} y={center[1]} size={15}>
                  {poly.label}
                </Text>
              )}
            </g>
          );
        })}

        {spec.circles.map((circle, idx) => (
          <Circle
            key={`circle-${idx}`}
            center={circle.center}
            radius={circle.radius}
            color={circle.color ?? DEFAULT_COLOR}
            fillOpacity={circle.fillOpacity ?? 0.08}
            strokeStyle={circle.strokeStyle ?? "solid"}
          />
        ))}

        {spec.functions.map((fn, idx) => (
          <Plot.OfX
            key={`fn-${idx}`}
            y={(x) => evaluateMathExpr(fn.expr, x)}
            color={fn.color ?? DEFAULT_COLOR}
          />
        ))}

        {spec.segments.map((seg, idx) => {
          const midX = (seg.from[0] + seg.to[0]) / 2;
          const midY = (seg.from[1] + seg.to[1]) / 2;
          return (
            <g key={`seg-${idx}`}>
              <Line.Segment
                point1={seg.from}
                point2={seg.to}
                style={seg.style ?? "solid"}
                color={seg.color ?? "var(--mafs-fg)"}
                weight={seg.weight ?? 2}
              />
              {seg.label && (
                <Text x={midX} y={midY} attach="n" attachDistance={14} size={14}>
                  {seg.label}
                </Text>
              )}
            </g>
          );
        })}

        {spec.rightAngles.flatMap((ra, idx) =>
          rightAngleSegments(ra.vertex, ra.p1, ra.p2, ra.size).map(
            ([p1, p2], sIdx) => (
              <Line.Segment
                key={`ra-${idx}-${sIdx}`}
                point1={p1}
                point2={p2}
                color={ra.color ?? "#f59e0b"}
                weight={1.8}
              />
            ),
          ),
        )}

        {spec.vectors.map((vec, idx) => (
          <Vector
            key={`vec-${idx}`}
            tail={vec.from}
            tip={vec.to}
            color={vec.color ?? DEFAULT_COLOR}
          />
        ))}

        {spec.points.map((pt, idx) => (
          <g key={`pt-${idx}`}>
            {!pt.hidden && (
              <Point
                x={pt.x}
                y={pt.y}
                color={pt.color ?? DEFAULT_COLOR}
              />
            )}
            {pt.label && (
              <Text
                x={pt.x}
                y={pt.y}
                attach={pt.attach ?? "ne"}
                attachDistance={14}
                size={15}
              >
                {pt.label}
              </Text>
            )}
          </g>
        ))}

        {spec.labels.map((lbl, idx) => (
          <Text
            key={`lbl-${idx}`}
            x={lbl.x}
            y={lbl.y}
            attach={lbl.attach}
            color={lbl.color}
            size={14}
          >
            {lbl.text}
          </Text>
        ))}
      </Mafs>
    </div>
  );
}

export function MathDiagramCard({
  spec,
  onExpand,
}: {
  spec: MathDiagramSpec;
  onExpand: () => void;
}) {
  return (
    <div className="math-diagram-card">
      <div className="math-diagram-head">
        <span className="math-diagram-title" title={spec.title || "数学示意图"}>
          {spec.title || "数学示意图"}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="small"
          className="math-diagram-expand"
          onClick={onExpand}
        >
          <Maximize2 size={13} />
          放大
        </Button>
      </div>
      <div
        className="math-diagram-preview"
        role="button"
        tabIndex={0}
        aria-label="放大查看数学示意图"
        onClick={onExpand}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onExpand();
          }
        }}
      >
        <MathDiagramCanvas spec={spec} height={220} interactive={false} />
      </div>
    </div>
  );
}

export function MathDiagramModal({
  spec,
  onClose,
}: {
  spec?: MathDiagramSpec;
  onClose: () => void;
}) {
  return (
    <Dialog.Root
      open={Boolean(spec)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay" />
        <Dialog.Content className="document-dialog math-diagram-dialog">
          <div className="section-head">
            <Dialog.Title asChild>
              <h2>{spec?.title || "数学示意图"}</h2>
            </Dialog.Title>
            <Dialog.Close asChild>
              <Button size="icon" variant="ghost" aria-label="关闭示意图">
                <X size={16} />
              </Button>
            </Dialog.Close>
          </div>
          <Dialog.Description className="muted text-small">
            支持双指/滚轮缩放与拖拽平移，方便核对图形与标注。
          </Dialog.Description>
          {spec && (
            <div className="math-diagram-modal-body">
              <MathDiagramCanvas spec={spec} height={380} interactive />
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
