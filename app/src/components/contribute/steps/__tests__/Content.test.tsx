// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Content } from "@/components/contribute/steps/Content";

vi.mock("mathlive", () => ({}));

const BODY = "Start from one node.";

const writingSurface = () =>
  waitFor(
    () => {
      const surface = document.querySelector<HTMLElement>(
        '[contenteditable="true"]'
      );
      expect(surface).not.toBeNull();
      return surface!;
    },
    { timeout: 5000 }
  );

// The editor places the caret on the task after it opens.
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

// jsdom does not move document.activeElement when a caret lands in a
// contenteditable, as a browser does; the caret itself is the evidence.
const caretIn = (surface: HTMLElement) => {
  const selection = window.getSelection();
  return !!selection?.anchorNode && surface.contains(selection.anchorNode);
};

afterEach(() => {
  cleanup();
  window.getSelection()?.removeAllRanges();
});

describe("Content opens the editor", () => {
  it("with the caret after the last word when asked to take it", async () => {
    render(<Content body={BODY} onBodyChange={() => {}} autoFocus />);

    const surface = await writingSurface();
    await waitFor(() => expect(caretIn(surface)).toBe(true));

    const selection = window.getSelection()!;
    expect(selection.isCollapsed).toBe(true);
    expect(selection.anchorNode?.textContent).toBe(BODY);
    expect(selection.anchorOffset).toBe(BODY.length);
  });

  it("leaves the cursor in the title when not asked to take it", async () => {
    render(
      <>
        <input aria-label="Title" autoFocus />
        <Content body={BODY} onBodyChange={() => {}} autoFocus={false} />
      </>
    );

    const title = screen.getByLabelText("Title");
    expect(document.activeElement).toBe(title);

    const surface = await writingSurface();
    await settle();
    expect(caretIn(surface)).toBe(false);
    expect(document.activeElement).toBe(title);
  });

  it("keeps the first answer when the ask changes before the editor opens", async () => {
    // A fresh module graph, so the editor is still loading at the change.
    vi.resetModules();
    const { Content: FreshContent } =
      await import("@/components/contribute/steps/Content");
    const { rerender } = render(
      <>
        <input aria-label="Title" autoFocus />
        <FreshContent body={BODY} onBodyChange={() => {}} autoFocus={false} />
      </>
    );
    expect(document.querySelector('[contenteditable="true"]')).toBeNull();
    rerender(
      <>
        <input aria-label="Title" autoFocus />
        <FreshContent body={BODY} onBodyChange={() => {}} autoFocus />
      </>
    );

    const surface = await writingSurface();
    await settle();
    expect(caretIn(surface)).toBe(false);
    expect(document.activeElement).toBe(screen.getByLabelText("Title"));
  });

  it("leaves the caret out of a guide opened for editing", async () => {
    render(<Content body={BODY} onBodyChange={() => {}} />);

    const surface = await writingSurface();
    await settle();
    expect(caretIn(surface)).toBe(false);
  });
});
