// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  act,
  cleanup,
  fireEvent,
  render,
  waitFor,
} from "@testing-library/react";
import {
  $createNodeSelection,
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $isParagraphNode,
  $setSelection,
} from "lexical";
import { afterEach, describe, expect, it, vi } from "vitest";
import Editor from "../Editor";
import type { LexicalEditor, ParagraphNode } from "lexical";

vi.mock("mathlive", () => ({}));

// CodeMirror measures text ranges, which jsdom does not lay out.
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => new DOMRect();

type EditorRoot = HTMLElement & { __lexicalEditor?: LexicalEditor };

// Every guide body the local seed stores: string literals of the
// guide_revisions inserts, plus the generated "word word ..." bodies.
function seedBodies(): Array<string> {
  const sql = readFileSync(
    resolve(process.cwd(), "../supabase/seed.sql"),
    "utf8"
  );
  const bodies: Array<string> = [];

  for (const [, values] of sql.matchAll(
    /insert into public\.guide_revisions \([^)]*\) values([\s\S]*?)(?:on conflict|;\n)/g
  )) {
    let depth = 0;
    let literals: Array<string> = [];
    for (let i = 0; i < values.length; i++) {
      const char = values[i];
      if (char === "(") depth++;
      if (char === ")" && --depth === 0) {
        bodies.push(literals[4]);
        literals = [];
      }
      if (char !== "'") continue;

      const escaped = values[i - 1] === "E";
      let text = "";
      for (i++; ; i++) {
        if (values[i] === "'" && values[i + 1] === "'") {
          text += "'";
          i++;
        } else if (values[i] === "'") {
          break;
        } else if (escaped && values[i] === "\\") {
          const next = values[++i];
          text += next === "n" ? "\n" : next;
        } else {
          text += values[i];
        }
      }
      literals.push(text);
    }
  }

  const wordCounts = /word_counts int\[\] := array\[([\d, ]+)\]/.exec(sql);
  for (const count of wordCounts?.[1].split(",") ?? []) {
    bodies.push("word ".repeat(Number(count)).trimEnd());
  }
  return bodies;
}

async function openEditor(value: string) {
  const onChange = vi.fn();
  const view = render(<Editor value={value} onChange={onChange} />);
  const root = await waitFor(() => {
    const element =
      view.container.querySelector<EditorRoot>(".mdxeditor-content");
    expect(element?.__lexicalEditor).toBeDefined();
    return element as EditorRoot;
  });
  await settle();
  return {
    editor: root.__lexicalEditor as LexicalEditor,
    root,
    onChange,
    view,
  };
}

// Open the real editor on `value`, make an edit, undo it, close the editor,
// and return what it sent to its parent.
async function roundTrip(value: string): Promise<string> {
  const { editor, onChange, view } = await openEditor(value);
  act(() => {
    editor.update(
      () => {
        $getRoot()
          .getFirstChildOrThrow()
          .insertBefore($createParagraphNode().append($createTextNode("x")));
      },
      { discrete: true }
    );
  });
  act(() => {
    editor.update(
      () => {
        $getRoot().getFirstChildOrThrow().remove();
      },
      { discrete: true }
    );
  });
  view.unmount();
  expect(onChange).toHaveBeenCalled();
  return onChange.mock.lastCall?.[0];
}

// Let the editor commit, and run what its update listeners queued.
async function settle() {
  await act(async () => {
    await new Promise((done) => setTimeout(done, 0));
  });
}

async function update(editor: LexicalEditor, change: () => void) {
  act(() => {
    editor.update(change, { discrete: true });
  });
  await settle();
}

async function pressEnter(root: HTMLElement, shiftKey: boolean) {
  act(() => {
    fireEvent.keyDown(root, { key: "Enter", code: "Enter", shiftKey });
  });
  await settle();
}

// The top-level blocks the writer sees: a paragraph as its text, with "\n"
// for each line break, any other block as its type.
function shownBlocks(editor: LexicalEditor): Array<string> {
  return editor.getEditorState().read(() =>
    $getRoot()
      .getChildren()
      .map((block) =>
        $isParagraphNode(block) ? block.getTextContent() : block.getType()
      )
  );
}

function calloutEditor(root: HTMLElement): LexicalEditor {
  const callout = root.querySelector<EditorRoot>("[data-lexical-editor]");
  expect(callout?.__lexicalEditor).toBeDefined();
  return callout?.__lexicalEditor as LexicalEditor;
}

const CANONICAL = {
  "nested lists": "* One\n* Two\n  * Two point one\n  * Two point two\n* Three",
  callout: ":::note\nFirst line of the note.\n\nSecond paragraph.\n:::",
  table: "| A | B |\n| - | - |\n| 1 | 2 |",
  "code with blank lines": "```js\nconst a = 1;\n\n\n\nconst b = 2;\n```",
  "inline and block math": "Inline $a^2$ math.\n\n$$\nx = 1\n$$",
  "soft line break": "First line\nsecond line of the same paragraph.",
  "heading after a list": "* Item one\n* Item two\n\n## Heading",
};

const HARD_LINE_BREAKS = {
  "two spaces": "A  \nB",
  "a backslash": "A\\\nB",
};

// A paragraph "A" between "Top" and "Z": where the caret goes in it, how many
// times Shift+Enter is pressed, the text typed after, and what the paragraph
// shows while the caret is in it and after the caret has left it.
const LINE_BREAKS = [
  {
    name: "a line break at the end",
    atStart: false,
    breaks: 1,
    typed: "",
    typing: "A\n",
    left: ["A"],
  },
  {
    name: "a line break at the start",
    atStart: true,
    breaks: 1,
    typed: "",
    typing: "\nA",
    left: ["A"],
  },
  {
    name: "two line breaks in a row",
    atStart: false,
    breaks: 2,
    typed: "B",
    typing: "A\n\nB",
    left: ["A", "B"],
  },
  {
    name: "one line break between two lines",
    atStart: false,
    breaks: 1,
    typed: "B",
    typing: "A\nB",
    left: ["A\nB"],
  },
];

const FINAL_BLOCKS = {
  list: "* a\n* b",
  quote: "> q",
  heading: "## Heading",
  "code block": "```js\nx\n```",
  table: "| A | B |\n| - | - |\n| 1 | 2 |",
};

describe("Editor round trip", () => {
  afterEach(() => {
    cleanup();
  });

  it("finds the seeded guide bodies", () => {
    const bodies = seedBodies();
    expect(bodies.length).toBeGreaterThan(40);
    // The body column, not a title or summary: a known guide's first line.
    expect(
      bodies.some((body) => body.startsWith("# Utilizing LaTeX 101\n"))
    ).toBe(true);
  });

  it("is stable after one round trip for every seeded guide body", async () => {
    for (const body of seedBodies()) {
      const once = await roundTrip(body);
      expect(await roundTrip(once)).toBe(once);
    }
  }, 120_000);

  it.each(Object.entries(CANONICAL))(
    "keeps a canonical body byte for byte: %s",
    async (_name, body) => {
      expect(await roundTrip(body)).toBe(body);
    }
  );

  it.each(Object.entries(HARD_LINE_BREAKS))(
    "keeps a hard line break written with %s as a line break, stable after one round trip",
    async (_name, body) => {
      const once = await roundTrip(body);
      expect(once).toBe("A\nB");
      expect(await roundTrip(once)).toBe(once);
    }
  );

  it.each([
    ["Shift+Enter", true, "Line one\nline two"],
    ["Enter", false, "Line one\n\nline two"],
  ])(
    "stores %s at the caret in a form that reopens byte for byte",
    async (_key, shiftKey, stored) => {
      const { editor, root, onChange, view } = await openEditor("Line one");
      // The writer's keys reach a focused editor.
      act(() => {
        root.focus();
      });
      await update(editor, () => {
        $getRoot().getFirstChildOrThrow<ParagraphNode>().selectEnd();
      });
      await pressEnter(root, shiftKey);
      await update(editor, () => {
        $getRoot()
          .getLastChildOrThrow<ParagraphNode>()
          .selectEnd()
          .insertText("line two");
      });
      view.unmount();

      expect(onChange).toHaveBeenLastCalledWith(stored);
      expect(await roundTrip(stored)).toBe(stored);
    }
  );

  it.each(LINE_BREAKS)(
    "shows $name as it is stored once the caret leaves the paragraph",
    async ({ atStart, breaks, typed, typing, left }) => {
      const { editor, root, onChange, view } =
        await openEditor("Top\n\nA\n\nZ");
      act(() => {
        root.focus();
      });
      await update(editor, () => {
        const paragraph = $getRoot().getChildAtIndex<ParagraphNode>(1);
        if (atStart) paragraph?.selectStart();
        else paragraph?.selectEnd();
      });
      for (let i = 0; i < breaks; i++) await pressEnter(root, true);
      if (typed) {
        await update(editor, () => {
          $getRoot()
            .getChildAtIndex<ParagraphNode>(1)
            ?.selectEnd()
            .insertText(typed);
        });
      }
      expect(shownBlocks(editor)).toEqual(["Top", typing, "Z"]);

      await update(editor, () => {
        $getRoot().getLastChildOrThrow<ParagraphNode>().selectEnd();
      });
      expect(shownBlocks(editor)).toEqual(["Top", ...left, "Z"]);

      view.unmount();
      const reopened = await openEditor(onChange.mock.lastCall?.[0]);
      expect(shownBlocks(reopened.editor)).toEqual(["Top", ...left, "Z"]);
    }
  );

  it("keeps the line break after a selected image until the selection leaves its paragraph", async () => {
    const { editor, root } = await openEditor(
      "![First](/first.png)\n\n![Second](/second.png)"
    );
    const firstParagraph = () =>
      editor.getEditorState().read(() =>
        $getRoot()
          .getFirstChildOrThrow<ParagraphNode>()
          .getChildren()
          .map((node) => node.getType())
      );
    // A click on an image selects the image itself, not a place in the text.
    const clickImage = (index: number) =>
      update(editor, () => {
        const image = $getRoot()
          .getChildAtIndex<ParagraphNode>(index)
          ?.getFirstChildOrThrow();
        const selection = $createNodeSelection();
        if (image) selection.add(image.getKey());
        $setSelection(selection);
      });

    act(() => {
      root.focus();
    });
    await update(editor, () => {
      $getRoot().getFirstChildOrThrow<ParagraphNode>().selectEnd();
    });
    await pressEnter(root, true);
    expect(firstParagraph()).toEqual(["image", "linebreak"]);

    await clickImage(0);
    expect(firstParagraph()).toEqual(["image", "linebreak"]);

    await clickImage(1);
    expect(firstParagraph()).toEqual(["image"]);
  });

  it.each(Object.entries(FINAL_BLOCKS))(
    "keeps a place for the caret below a final %s",
    async (_name, block) => {
      const { editor, onChange, view } = await openEditor(`Intro\n\n${block}`);
      expect(shownBlocks(editor).at(-1)).toBe("");

      // A click elsewhere in the guide leaves the place where it is.
      await update(editor, () => {
        $getRoot().getFirstChildOrThrow<ParagraphNode>().selectEnd();
      });
      expect(shownBlocks(editor).at(-1)).toBe("");

      // A click below the block puts the caret there, ready to type.
      await update(editor, () => {
        $getRoot()
          .getLastChildOrThrow<ParagraphNode>()
          .selectEnd()
          .insertText("After");
      });
      view.unmount();
      expect(onChange).toHaveBeenLastCalledWith(`Intro\n\n${block}\n\nAfter`);
    }
  );

  it("canonicalizes an old body with a run of blank lines at the first edit", async () => {
    const once = await roundTrip("Old paragraph.\n\n\n\n\nNext paragraph.");
    expect(once).toBe("Old paragraph.\n\nNext paragraph.");
    expect(await roundTrip(once)).toBe(once);
  });

  it("sends nothing when the guide is opened and closed without an edit", async () => {
    const { onChange, view } = await openEditor("A\n\n\n\nB");
    view.unmount();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("sends one blank line while the caret rests in a new empty paragraph", async () => {
    const { editor, onChange, view } = await openEditor("A\n\nB");
    await update(editor, () => {
      const empty = $createParagraphNode();
      $getRoot().getFirstChildOrThrow().insertAfter(empty);
      empty.select();
    });
    expect(shownBlocks(editor)).toEqual(["A", "", "B"]);
    view.unmount();
    expect(onChange).toHaveBeenLastCalledWith("A\n\nB");
  });

  it("removes an empty paragraph once the caret has left it", async () => {
    const { editor, onChange, view } = await openEditor("A");
    await act(async () => {
      editor.update(() => {
        const left = $createParagraphNode();
        const caret = $createParagraphNode();
        $getRoot().append(left, caret);
        caret.select();
      });
      await Promise.resolve();
    });
    const paragraphs = () =>
      [...view.container.querySelectorAll(".mdxeditor-content > p")].map(
        (p) => p.textContent
      );
    expect(paragraphs()).toEqual(["A", ""]);

    await act(async () => {
      editor.update(() => {
        $getRoot().getLastChildOrThrow().selectStart().insertText("B");
      });
      await Promise.resolve();
    });
    expect(paragraphs()).toEqual(["A", "B"]);
    view.unmount();
    expect(onChange).toHaveBeenLastCalledWith("A\n\nB");
  });

  it("removes an empty last paragraph of a callout once the caret leaves it", async () => {
    const { root } = await openEditor(":::note\nA\n:::");
    const callout = calloutEditor(root);
    await update(callout, () => {
      const empty = $createParagraphNode();
      $getRoot().append(empty);
      empty.select();
    });
    expect(shownBlocks(callout)).toEqual(["A", ""]);

    await update(callout, () => {
      $getRoot().getFirstChildOrThrow<ParagraphNode>().selectEnd();
    });
    expect(shownBlocks(callout)).toEqual(["A"]);
  });

  it("keeps a place for the caret below a code block in a callout", async () => {
    const { root } = await openEditor(":::note\nA\n\n```js\nx\n```\n:::");
    const callout = calloutEditor(root);
    await update(callout, () => {
      const empty = $createParagraphNode();
      $getRoot().append(empty);
      empty.select();
    });

    await update(callout, () => {
      $getRoot().getFirstChildOrThrow<ParagraphNode>().selectEnd();
    });
    expect(shownBlocks(callout)).toEqual(["A", "codeblock", ""]);
  });
});
