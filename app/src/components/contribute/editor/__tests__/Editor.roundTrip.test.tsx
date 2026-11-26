// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
} from "lexical";
import { afterEach, describe, expect, it, vi } from "vitest";
import Editor from "../Editor";
import type { LexicalEditor } from "lexical";

vi.mock("mathlive", () => ({}));

// CodeMirror measures text ranges, which jsdom does not lay out.
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => new DOMRect();

type EditorRoot = HTMLElement & { __lexicalEditor?: LexicalEditor };

// Every guide body the local seed stores: string literals of the
// guide_revisions inserts, plus the generated "word word ..." bodies.
function seedBodies(): Array<string> {
  const sql = readFileSync(resolve(process.cwd(), "../supabase/seed.sql"), "utf8");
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
    const element = view.container.querySelector<EditorRoot>(
      ".mdxeditor-content"
    );
    expect(element?.__lexicalEditor).toBeDefined();
    return element as EditorRoot;
  });
  await act(async () => {
    await new Promise((done) => setTimeout(done, 0));
  });
  return { editor: root.__lexicalEditor as LexicalEditor, onChange, view };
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

const CANONICAL = {
  "nested lists": "* One\n* Two\n  * Two point one\n  * Two point two\n* Three",
  callout: ":::note\nFirst line of the note.\n\nSecond paragraph.\n:::",
  table: "| A | B |\n| - | - |\n| 1 | 2 |",
  "code with blank lines": "```js\nconst a = 1;\n\n\n\nconst b = 2;\n```",
  "inline and block math": "Inline $a^2$ math.\n\n$$\nx = 1\n$$",
  "line break": "First line\nsecond line of the same paragraph.",
  "heading after a list": "* Item one\n* Item two\n\n## Heading",
};

describe("Editor round trip", () => {
  afterEach(() => {
    cleanup();
  });

  it("finds the seeded guide bodies", () => {
    expect(seedBodies().length).toBeGreaterThan(40);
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
    act(() => {
      editor.update(
        () => {
          const empty = $createParagraphNode();
          $getRoot().getFirstChildOrThrow().insertAfter(empty);
          empty.select();
        },
        { discrete: true }
      );
    });
    expect(view.container.querySelectorAll(".mdxeditor-content > p")).toHaveLength(3);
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
});
