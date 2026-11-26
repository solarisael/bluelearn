import { useEffect } from "react";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import {
  addComposerChild$,
  addNestedEditorChild$,
  realmPlugin,
} from "@mdxeditor/editor";
import {
  $getNodeByKey,
  $getRoot,
  $getSelection,
  $isDecoratorNode,
  $isParagraphNode,
  $isRangeSelection,
  HISTORY_MERGE_TAG,
} from "lexical";

// Markdown cannot store an empty paragraph, so one without the caret would
// show the writer a gap that the saved guide does not have.
function $strayEmptyParagraphKeys(): Array<string> {
  const selection = $getSelection();
  if ($isRangeSelection(selection) && !selection.isCollapsed()) return [];

  const blocks = $getRoot().getChildren();
  if (blocks.length < 2) return [];

  const caretBlock = $isRangeSelection(selection)
    ? selection.anchor.getNode().getTopLevelElement()
    : null;

  return blocks
    .filter(
      (block, index) =>
        $isParagraphNode(block) &&
        block.isEmpty() &&
        !block.is(caretBlock) &&
        // MDXEditor keeps this paragraph after a closing code block, table or
        // callout so the writer can still type below it.
        !(index === blocks.length - 1 && $isDecoratorNode(blocks[index - 1]))
    )
    .map((block) => block.getKey());
}

function EmptyParagraphListener() {
  const [editor] = useLexicalComposerContext();

  useEffect(() => {
    return editor.registerUpdateListener(({ editorState, prevEditorState }) => {
      // No caret before or after: the editor is opening or importing a guide,
      // which is not an edit.
      const caretInvolved =
        editorState.read($getSelection) !== null ||
        prevEditorState.read($getSelection) !== null;
      if (!caretInvolved) return;

      const strayKeys = editorState.read($strayEmptyParagraphKeys);
      if (strayKeys.length === 0) return;

      editor.update(
        () => {
          for (const key of strayKeys) $getNodeByKey(key)?.remove();
        },
        { tag: HISTORY_MERGE_TAG }
      );
    });
  }, [editor]);

  return null;
}

export const emptyParagraphPlugin = realmPlugin({
  init: (realm) => {
    realm.pubIn({
      [addComposerChild$]: EmptyParagraphListener,
      [addNestedEditorChild$]: EmptyParagraphListener,
    });
  },
});
