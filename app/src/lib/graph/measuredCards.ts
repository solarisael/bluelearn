import type { Node } from "@xyflow/react";

export function measuredCards(nodes: Array<Node>) {
  return nodes.flatMap(({ id, position, measured }) => {
    const { width, height } = measured ?? {};

    return width && height ? [{ id, ...position, width, height }] : [];
  });
}

export type MeasuredCard = ReturnType<typeof measuredCards>[number];
