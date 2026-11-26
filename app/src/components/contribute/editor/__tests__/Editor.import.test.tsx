// @vitest-environment jsdom
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { $createParagraphNode, $createTextNode, $getRoot } from "lexical";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import Editor from "../Editor";
import type { LexicalEditor } from "lexical";

vi.mock("mathlive", () => ({}));

type EditorRoot = HTMLElement & { __lexicalEditor?: LexicalEditor };

// The guide as the editor writes it.
const CANONICAL_MARKDOWN = [
  "First paragraph of the guide, before anything else.",
  "",
  "## A Heading",
  "",
  "Second paragraph with **bold** text and *italics*.",
  "",
  "> A blockquote line that should render as a quote.",
  "",
  "| Column A | Column B |",
  "| -------- | -------- |",
  "| 1        | 2        |",
].join("\n");

// The same guide as a file saved elsewhere: another emphasis marker, extra
// blank lines and a final newline.
const IMPORTED_MARKDOWN = CANONICAL_MARKDOWN.replace("*italics*", "_italics_")
  .replace("else.\n\n", "else.\n\n\n\n")
  .concat("\n");

/**
 * Mirrors how the Contribute flow owns `body`: GuideInfo unmounts and remounts
 * Content (and so Editor) when the user moves between the Content tab and the
 * Preview step, and Editor seeds itself from `value` on each mount.
 */
function ContributionHarness({
  onBodyChange,
}: {
  onBodyChange: (body: string) => void;
}) {
  const [body, setBody] = useState("");
  const [onContentStep, setOnContentStep] = useState(true);

  return (
    <div>
      <button
        data-testid="toggle-step"
        onClick={() => setOnContentStep((shown) => !shown)}
      >
        toggle step
      </button>

      {onContentStep && (
        <Editor
          value={body}
          onChange={(next) => {
            setBody(next);
            onBodyChange(next);
          }}
        />
      )}

      <div data-testid="preview-body">{body}</div>
    </div>
  );
}

function importFile(container: HTMLElement, contents: string) {
  const input = container.querySelector(
    'input[type="file"]'
  ) as HTMLInputElement;

  const file = new File([contents], "guide.md", { type: "text/markdown" });
  Object.defineProperty(input, "files", { value: [file] });

  input.dispatchEvent(new Event("change", { bubbles: true }));
}

describe("Editor .md import", () => {
  afterEach(() => {
    cleanup();
  });

  it("propagates imported markdown to the parent without waiting for the debounce", async () => {
    const onBodyChange = vi.fn();
    const { container } = render(
      <ContributionHarness onBodyChange={onBodyChange} />
    );

    await act(async () => {
      await Promise.resolve();
    });

    importFile(container, IMPORTED_MARKDOWN);

    // FileReader resolves asynchronously; poll rather than sleeping a fixed
    // amount, so the test does not get flaky when the suite is under load.
    await waitFor(() =>
      expect(onBodyChange).toHaveBeenCalledWith(CANONICAL_MARKDOWN)
    );
  });

  it("keeps imported content through the Content -> Preview -> Content round trip", async () => {
    const onBodyChange = vi.fn();
    const { container, getByTestId } = render(
      <ContributionHarness onBodyChange={onBodyChange} />
    );

    await act(async () => {
      await Promise.resolve();
    });

    importFile(container, IMPORTED_MARKDOWN);

    await waitFor(() =>
      expect(onBodyChange).toHaveBeenCalledWith(CANONICAL_MARKDOWN)
    );

    // Navigate to Preview: Editor unmounts and the preview reads `body`.
    await act(async () => {
      getByTestId("toggle-step").click();
      await Promise.resolve();
    });

    expect(getByTestId("preview-body").textContent).toBe(CANONICAL_MARKDOWN);

    // Navigate back to Content: Editor remounts and re-seeds from `body`.
    // Wait out the 1s change debounce so a re-serialized `body` would land.
    await act(async () => {
      getByTestId("toggle-step").click();
      await new Promise((resolve) => setTimeout(resolve, 1100));
    });

    expect(getByTestId("preview-body").textContent).toBe(CANONICAL_MARKDOWN);
  });

  it("sends the editor's own form of an imported file, which a reload gives back byte for byte", async () => {
    const onBodyChange = vi.fn();
    const { container, getByTestId } = render(
      <ContributionHarness onBodyChange={onBodyChange} />
    );

    await act(async () => {
      await Promise.resolve();
    });

    importFile(container, "- a\n- b\n\n\n\nText");

    await waitFor(() =>
      expect(getByTestId("preview-body").textContent).toBe("* a\n* b\n\nText")
    );

    // Leave and reopen the guide, edit it and undo the edit, then leave again:
    // the editor sends what it serializes for the reloaded text.
    act(() => {
      getByTestId("toggle-step").click();
    });
    await act(async () => {
      getByTestId("toggle-step").click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const editor = await waitFor(() => {
      const root = container.querySelector<EditorRoot>(".mdxeditor-content");
      expect(root?.__lexicalEditor).toBeDefined();
      return root?.__lexicalEditor as LexicalEditor;
    });
    onBodyChange.mockClear();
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
    act(() => {
      getByTestId("toggle-step").click();
    });

    expect(onBodyChange.mock.calls).toEqual([["* a\n* b\n\nText"]]);
  });
});
