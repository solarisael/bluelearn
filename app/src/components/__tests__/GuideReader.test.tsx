// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { ReaderGuide } from "@/components/GuideReader";
import { GuideReader } from "@/components/GuideReader";

afterEach(cleanup);

function renderBody(body: string): HTMLElement {
  const guide: ReaderGuide = {
    slug: "line-breaks",
    variant_slug: null,
    title: "Line breaks",
    author: "writer",
    summary: null,
    body,
    duration_minutes: 5,
    created_at: "2026-01-01T00:00:00Z",
    prerequisites: [],
    requests: [],
    disclaimers: [],
    tags: [],
  };
  const { container } = render(<GuideReader guide={guide} />);
  return container.querySelector("article") as HTMLElement;
}

// The text nodes directly inside an element. The guide body shows each
// newline among them as a line break.
function ownText(element: Element | null): Array<string> {
  return [...(element?.childNodes ?? [])]
    .filter((node) => node.nodeType === Node.TEXT_NODE)
    .map((node) => node.textContent ?? "");
}

// The lines an element draws with `white-space: pre-wrap`: its own text, with
// each `br` as one line break.
function drawnLines(element: Element | null | undefined): string {
  return [...(element?.childNodes ?? [])]
    .map((node) => {
      if (node.nodeName === "BR") return "\n";
      return node.nodeType === Node.TEXT_NODE ? node.textContent : "";
    })
    .join("");
}

// Shapes the seeded guides do not contain: the body, the last element it
// renders for the selector, and the lines that element draws.
const KEPT_AS_WRITTEN = [
  ["spaces in a row", "a   b    c", "p", "a   b    c"],
  ["a tab", "a\tb", "p", "a\tb"],
  [
    "an old indented block",
    "Intro\n\n    line one\n        deeper  two\n    three",
    "p",
    "    line one\n\ndeeper  two\n\nthree",
  ],
  [
    "an old indented block with a blank line",
    "Intro\n\n    one\n\n    two",
    "p",
    "    one\n\n\n\ntwo",
  ],
  [
    "an old indented block after a list",
    "- a\n\n<!-- -->\n\n    one\n    two",
    "p",
    "    one\n\ntwo",
  ],
  [
    "an old indented block in a list item",
    "- a\n\n      one\n      two",
    "li p",
    "    one\n\ntwo",
  ],
  ["a raw HTML paragraph with a newline", "<p>a\nb   c</p>", "p", "a\nb   c"],
  ["a raw line break", "a<br>\nb", "p", "a\n\nb"],
  ["inline code with spaces", "x `a   b` y", "code", "a   b"],
  ["a blockquote with spaces", "> a   b", "blockquote p", "a   b"],
  ["a callout with spaces", ":::note\na   b\n:::", "p", "a   b"],
  ["a table cell with spaces", "| A |\n| - |\n| a   b |", "td", "a   b"],
  ["a soft break in a paragraph", "first\nsecond", "p", "first\nsecond"],
  ["a soft break in a list item", "* first\n  second", "li", "first\nsecond"],
  ["a heading with spaces", "## a   b", "h2", "a   b"],
] as const;

// Each hard break draws one line break, as the editor shows it.
const HARD_BREAKS = [
  ["a backslash", "a\\\nb", "p", "a\nb"],
  ["two spaces", "a  \nb", "p", "a\nb"],
  ["two in a row", "a\\\n\\\nb", "p", "a\n\nb"],
  ["a list item", "* a\\\n  b", "li", "a\nb"],
  [
    "a list item before its nested list",
    "* a\\\n  b\n  1. c",
    "ul > li",
    "a\nb",
  ],
  ["a blockquote", "> a\\\n> b", "blockquote p", "a\nb"],
] as const;

describe("GuideReader body", () => {
  it("drops the newlines between the blocks of a list", () => {
    const article = renderBody("* a\n  * b\n* c\n\n1. d\n\n   e\n2. f");

    const lists = article.querySelectorAll("ul, ol, li");
    expect(lists).toHaveLength(8);
    for (const element of lists) {
      expect(ownText(element).filter((text) => /^\s+$/.test(text))).toEqual([]);
    }
    // An item's text ends where its nested list begins.
    expect(ownText(article.querySelector("li"))).toEqual(["a"]);
  });

  it("keeps the whitespace inside paragraphs, code and the text of a list item", () => {
    const article = renderBody(
      "**a**\n**b**\n\n`   `\n\n```js\n   \n```\n\n* **c**\n  **d**"
    );

    expect(ownText(article.querySelector("p"))).toEqual(["\n"]);
    expect(article.querySelector("p code")?.textContent).toBe("   ");
    expect(article.querySelector("pre code")?.textContent).toBe("   ");
    expect(ownText(article.querySelector("li"))).toEqual(["\n"]);
  });

  it("keeps the whitespace between the blocks of a quote outside a list", () => {
    const article = renderBody("> a\n>\n> b");

    expect(ownText(article.querySelector("blockquote"))).toEqual([
      "\n",
      "\n",
      "\n",
    ]);
  });

  it.each(KEPT_AS_WRITTEN)(
    "keeps %s as written",
    (_name, body, selector, lines) => {
      const element = [...renderBody(body).querySelectorAll(selector)].at(-1);

      expect(drawnLines(element)).toBe(lines);
    }
  );

  it.each(HARD_BREAKS)(
    "draws a hard break in %s as one line break",
    (_name, body, selector, lines) => {
      const element = [...renderBody(body).querySelectorAll(selector)].at(-1);

      expect(element?.querySelector("br")).not.toBeNull();
      expect(drawnLines(element)).toBe(lines);
    }
  );

  // The editor saves a stored hard break as a soft break at the first edit.
  it("draws a hard break and the soft break the editor saves for it alike", () => {
    const hard = renderBody("A\\\nB").querySelector("p");
    const soft = renderBody("A\nB").querySelector("p");

    expect(hard?.querySelector("br")).not.toBeNull();
    expect(soft?.querySelector("br")).toBeNull();
    expect(drawnLines(hard)).toBe("A\nB");
    expect(drawnLines(soft)).toBe(drawnLines(hard));
  });
});
