import { visit } from "unist-util-visit";

const listTags = new Set(["li", "ol", "ul"]);

// The elements the Markdown-to-HTML step writes as blocks inside a list.
const blockTags = new Set([
  "blockquote",
  "callout",
  "div",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "hr",
  "li",
  "ol",
  "p",
  "pre",
  "table",
  "ul",
]);

function isBlock(node: any): boolean {
  return node?.type === "element" && blockTags.has(node.tagName);
}

function isWhitespace(node: any): boolean {
  return node.type === "text" && /^[\t\n\f\r ]+$/.test(node.value);
}

/**
 * Rehype plugin that removes the newlines the Markdown-to-HTML step writes
 * between the blocks of a list: between items, between an item's text and its
 * nested list, and around the paragraphs of a loose item. The guide body keeps
 * `white-space: pre-wrap`, which would show each of them as an empty line.
 */
export function rehypeDropListWhitespace() {
  return (tree: any) => {
    visit(tree, "element", (node: any) => {
      if (!listTags.has(node.tagName)) return;
      node.children = node.children.filter(
        (child: any, index: number, children: Array<any>) =>
          !isWhitespace(child) ||
          (!isBlock(children[index - 1]) && !isBlock(children[index + 1]))
      );
    });
  };
}

export default rehypeDropListWhitespace;
