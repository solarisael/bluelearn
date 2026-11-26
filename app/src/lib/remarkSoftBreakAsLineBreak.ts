import { visit } from "unist-util-visit";

/**
 * Remark plugin that renders a soft line break inside a paragraph as a real
 * line break, as the editor shows it, so the reader needs no
 * `white-space: pre-wrap` (which also shows the newlines the renderer writes
 * between nested blocks as blank lines).
 */
export function remarkSoftBreakAsLineBreak() {
  return (tree: any) => {
    visit(tree, "paragraph", (paragraph: any) => {
      visit(
        paragraph,
        "text",
        (node: any, index: number | undefined, parent: any) => {
          if (!node.value.includes("\n") || !parent || index === undefined) {
            return;
          }

          const lines: Array<string> = node.value.split("\n");
          const nodes = lines.flatMap((line, i) =>
            i === 0
              ? [{ type: "text", value: line }]
              : [{ type: "break" }, { type: "text", value: line }]
          );
          parent.children.splice(index, 1, ...nodes);
          return index + nodes.length;
        }
      );
    });
  };
}

export default remarkSoftBreakAsLineBreak;
