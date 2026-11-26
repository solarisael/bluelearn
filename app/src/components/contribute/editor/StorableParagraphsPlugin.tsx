import { useEffect } from "react";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import {
  addComposerChild$,
  addNestedEditorChild$,
  realmPlugin,
} from "@mdxeditor/editor";
import {
  $createParagraphNode,
  $getNodeByKey,
  $getRoot,
  $getSelection,
  $isDecoratorNode,
  $isElementNode,
  $isLineBreakNode,
  $isNodeSelection,
  $isParagraphNode,
  $isRangeSelection,
  HISTORY_MERGE_TAG,
} from "lexical";
import type { ElementNode, LexicalNode, NodeKey, ParagraphNode } from "lexical";

// Markdown has no form for an empty paragraph or for a line break at either
// end of a paragraph, and it stores two line breaks in a row as a paragraph
// break. Once the caret has left a paragraph, the editor shows it the way it
// will be stored, so the writer never sees a gap the saved guide does not have.

function $paragraphsIn(element: ElementNode): Array<ParagraphNode> {
  return element.getChildren().flatMap((child) => {
    if ($isParagraphNode(child)) return [child];
    return $isElementNode(child) ? $paragraphsIn(child) : [];
  });
}

function $startsRunOfBreaks(children: Array<LexicalNode>, index: number) {
  return (
    $isLineBreakNode(children[index]) && $isLineBreakNode(children[index + 1])
  );
}

function $hasUnstorableBreak(paragraph: ParagraphNode): boolean {
  const children = paragraph.getChildren();
  return (
    $isLineBreakNode(children[0]) ||
    $isLineBreakNode(children.at(-1)) ||
    children.some((_, index) => $startsRunOfBreaks(children, index))
  );
}

// The last block may stay empty as a place for the caret: in the document
// always, below a final list, quote, heading, code block or table; in a
// callout only below a code block or table, or as its only block.
function $keepsCaretPlace(
  blocks: Array<LexicalNode>,
  index: number,
  isDocument: boolean
): boolean {
  if (index !== blocks.length - 1) return false;
  return isDocument || index === 0 || $isDecoratorNode(blocks[index - 1]);
}

function $unstorableParagraphs(isDocument: boolean) {
  const selection = $getSelection();
  if ($isRangeSelection(selection) && !selection.isCollapsed()) {
    return { empty: [], broken: [] };
  }

  // A selected image stands in for the caret in its paragraph.
  const caret = $isRangeSelection(selection)
    ? selection.anchor.getNode()
    : $isNodeSelection(selection)
      ? selection.getNodes()[0]
      : null;
  const caretParagraph = caret
    ? [caret, ...caret.getParents()].find($isParagraphNode)
    : null;

  const blocks = $getRoot().getChildren();
  const empty: Array<NodeKey> = blocks
    .filter(
      (block, index) =>
        $isParagraphNode(block) &&
        block.isEmpty() &&
        !block.is(caretParagraph) &&
        !$keepsCaretPlace(blocks, index, isDocument)
    )
    .map((block) => block.getKey());
  const broken: Array<NodeKey> = $paragraphsIn($getRoot())
    .filter(
      (paragraph) =>
        !paragraph.is(caretParagraph) && $hasUnstorableBreak(paragraph)
    )
    .map((paragraph) => paragraph.getKey());

  return { empty, broken };
}

// Drops the line breaks at either end of the paragraph, then splits it into
// two paragraphs where two or more breaks follow each other.
function $storeLineBreaks(paragraph: ParagraphNode) {
  const children = paragraph.getChildren();
  while ($isLineBreakNode(children[0])) children.shift()?.remove();
  while ($isLineBreakNode(children.at(-1))) children.pop()?.remove();

  const runStart = children.findIndex((_, index) =>
    $startsRunOfBreaks(children, index)
  );
  if (runStart === -1) return;

  let runEnd = runStart;
  while ($isLineBreakNode(children[runEnd])) runEnd++;
  const rest = $createParagraphNode();
  paragraph.insertAfter(rest);
  rest.append(...children.slice(runEnd));
  for (const lineBreak of children.slice(runStart, runEnd)) lineBreak.remove();
  $storeLineBreaks(rest);
}

function StorableParagraphsListener({ isDocument }: { isDocument: boolean }) {
  const [editor] = useLexicalComposerContext();

  useEffect(() => {
    return editor.registerUpdateListener(({ editorState, prevEditorState }) => {
      // No caret before or after: the editor is opening or importing a guide,
      // which is not an edit.
      const caretInvolved =
        editorState.read($getSelection) !== null ||
        prevEditorState.read($getSelection) !== null;
      if (!caretInvolved) return;

      const { empty, broken } = editorState.read(() =>
        $unstorableParagraphs(isDocument)
      );
      if (empty.length === 0 && broken.length === 0) return;

      editor.update(
        () => {
          for (const key of empty) $getNodeByKey(key)?.remove();
          for (const key of broken) {
            const paragraph = $getNodeByKey(key);
            if ($isParagraphNode(paragraph)) $storeLineBreaks(paragraph);
          }
        },
        { tag: HISTORY_MERGE_TAG }
      );
    });
  }, [editor, isDocument]);

  return null;
}

export const storableParagraphsPlugin = realmPlugin({
  init: (realm) => {
    realm.pubIn({
      [addComposerChild$]: () => <StorableParagraphsListener isDocument />,
      [addNestedEditorChild$]: () => (
        <StorableParagraphsListener isDocument={false} />
      ),
    });
  },
});
