import type { GraphDirection } from "@/lib/graphDirection";
import { GuideGraphNode } from "@/components/graph/GuideGraphNode";

// Matches GuideGraphNode's fixedWidth w-[260px], so the layout centres what is
// drawn.
export const OBJECTIVE_NODE_WIDTH = 260;

export type ObjectiveNodeData = {
  title: string;
  summary?: string;
  isTarget: boolean;
  isHovered: boolean;
  isDimmed: boolean;
  direction: GraphDirection;
};

type ObjectiveNodeProps = {
  data: ObjectiveNodeData;
};

const CANVAS_DOT =
  "!h-3 !w-3 !cursor-crosshair rounded-full !border-none !bg-primary/70 transition-[width,height,background-color] hover:!h-4.5 hover:!w-4.5 hover:!bg-primary";

export function ObjectiveGuideNode({ data }: ObjectiveNodeProps) {
  return (
    <GuideGraphNode
      data={data}
      isSelected={false}
      handleClassName={CANVAS_DOT}
      fixedWidth
      focusOnHover
    />
  );
}

export function ObjectiveRequestNode({ data }: ObjectiveNodeProps) {
  return (
    <GuideGraphNode
      data={data}
      isSelected={false}
      handleClassName={CANVAS_DOT}
      fixedWidth
      focusOnHover
      isRequest
    />
  );
}
