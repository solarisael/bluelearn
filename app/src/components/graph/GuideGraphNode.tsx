import { Handle, Position } from "@xyflow/react";
import type { ReactNode } from "react";
import type { GraphDirection } from "@/lib/graphDirection";
import { Card, CardHeader } from "@/components/ui/card";
import { GRAPH_HANDLES } from "@/lib/graphDirection";
import { cn } from "@/lib/utils";

// The walkthrough's GraphNodeData satisfies this as is; the design canvas has
// no level or duration, so the footer waits for both.
export type GuideGraphNodeData = {
  title: string;
  summary?: string | null;
  level?: number;
  duration_minutes?: number;
  isTarget: boolean;
  isHovered: boolean;
  isDimmed: boolean;
  direction: GraphDirection;
  // Long enough along the port side for each arrow to keep its own port.
  faceLength?: number;
};

// A pill lying along the side it sits on, pushed half out of the card.
const DOT_ON_SIDE = {
  [Position.Top]: "-top-1 h-2 w-8",
  [Position.Bottom]: "-bottom-1 h-2 w-8",
  [Position.Left]: "-left-1 h-8 w-2",
  [Position.Right]: "-right-1 h-8 w-2",
};

type GuideGraphNodeProps = {
  data: GuideGraphNodeData;
  isSelected: boolean;
  // Sits left of the title, for per-graph controls like the curation checkbox.
  leading?: ReactNode;
  // Floats over the card's top-right corner.
  badge?: ReactNode;

  isRequest?: boolean;

  handleClassName?: string; // Replaces the pill, as the canvas dot does.
  fixedWidth?: boolean; // Match the canvas column.
  compact?: boolean;
  focusOnHover?: boolean; // Canvas glow; other graphs keep the hover tint.
};

export function GuideGraphNode({
  data,
  isSelected,
  leading,
  badge,
  isRequest = false,
  handleClassName,
  fixedWidth = false,
  compact = false,
  focusOnHover = false,
}: GuideGraphNodeProps) {
  const {
    isTarget,
    title,
    summary,
    duration_minutes,
    level,
    isHovered,
    isDimmed,
    direction,
    faceLength,
  } = data;
  const handles = GRAPH_HANDLES[direction];
  const faceSize =
    direction === "horizontal"
      ? { minHeight: faceLength }
      : { minWidth: faceLength };

  // The target inverts, so its dividers and labels ride on the fill instead of
  // the page.
  const divider = isTarget ? "border-white/25" : "border-border";
  const label = isTarget ? "text-white/70" : "text-muted-foreground";

  let kind = isRequest ? "Guide request" : "Guide";
  if (isTarget) kind = isRequest ? "Target request" : "Target guide";

  let border = isSelected ? "border-brand-bright-blue" : "border-foreground";
  if (isRequest) border = "border-dashed border-foreground/60";

  const width = compact
    ? "w-40"
    : fixedWidth
      ? "w-[260px]"
      : "w-max min-w-[260px]";
  // The canvas stacks cards a fixed distance apart, so a long title or request
  // summary is clamped rather than grown into the next card.
  const titleWrap =
    fixedWidth || compact ? "line-clamp-2" : "whitespace-nowrap";
  const glow =
    focusOnHover && isHovered
      ? "ring-2 ring-brand-bright-blue shadow-[0_0_16px_0] shadow-brand-bright-blue/40"
      : "";

  return (
    <div
      className={`relative ${width} cursor-pointer transition-opacity duration-150 select-none ${
        isDimmed ? "opacity-30" : ""
      }`}
    >
      <Card
        style={faceSize}
        className={`group relative justify-between gap-0 rounded-md border py-0 ring-0 transition-colors ${
          isTarget
            ? isHovered
              ? "bg-brand-dark-navy/90 text-white"
              : "bg-brand-dark-navy text-white"
            : isHovered || isSelected
              ? "bg-muted"
              : "bg-background"
        } ${border} ${glow}`}
      >
        <CardHeader
          className={cn(
            "[container-type:normal] gap-1",
            compact ? "px-2 py-1.5" : "py-3.5"
          )}
        >
          <div className="flex items-start gap-3">
            {leading}
            <div>
              <p className={compact ? "sr-only" : `mono-micro ${label}`}>
                {kind}
              </p>
              <h3
                className={cn(
                  "font-semibold tracking-tight",
                  compact ? "text-base leading-tight" : "text-lg",
                  titleWrap
                )}
              >
                {title}
              </h3>
              {isRequest && summary && (
                <p className={`line-clamp-2 text-sm ${label}`}>{summary}</p>
              )}
            </div>
          </div>
        </CardHeader>

        {level !== undefined && duration_minutes !== undefined && (
          <div className={`grid grid-cols-2 border-t ${divider}`}>
            <div className={`border-r px-4 py-2.5 ${divider}`}>
              <p className={`mono-micro ${label}`}>Level</p>
              <p className="text-sm font-semibold">{level}</p>
            </div>
            <div className="px-4 py-2.5">
              <p className={`mono-micro ${label}`}>Duration</p>
              <p className="text-sm font-semibold">
                {duration_minutes > 0 ? `${duration_minutes} min` : "--"}
              </p>
            </div>
          </div>
        )}
      </Card>

      {badge}

      {/* After the Card, so the handles paint over it and stay clickable. */}
      <Handle
        type="target"
        position={handles.target}
        className={
          handleClassName ??
          cn(
            DOT_ON_SIDE[handles.target],
            "rounded-full !border-none !bg-primary/40"
          )
        }
      />

      <Handle
        type="source"
        position={handles.source}
        className={
          handleClassName ??
          cn(
            DOT_ON_SIDE[handles.source],
            "rounded-full !border-none !bg-primary/40"
          )
        }
      />
    </div>
  );
}
