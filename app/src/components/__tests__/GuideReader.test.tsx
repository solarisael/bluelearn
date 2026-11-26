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

// Shapes the seeded guides do not contain: the body, the last element it
// renders for the selector, and that element's text and line breaks.
const KEPT_AS_WRITTEN = [
  ["spaces in a row", "a   b    c", "p", "a   b    c", 0],
  ["a tab", "a\tb", "p", "a\tb", 0],
  [
    "an old indented block",
    "Intro\n\n    line one\n        deeper  two\n    three",
    "p",
    "    line one\ndeeper  two\nthree",
    2,
  ],
  [
    "a raw HTML paragraph with a newline",
    "<p>a\nb   c</p>",
    "p",
    "a\nb   c",
    0,
  ],
  ["inline code with spaces", "x `a   b` y", "code", "a   b", 0],
  ["a blockquote with spaces", "> a   b", "blockquote p", "a   b", 0],
  ["a callout with spaces", ":::note\na   b\n:::", "p", "a   b", 0],
  ["a table cell with spaces", "| A |\n| - |\n| a   b |", "td", "a   b", 0],
  ["a soft break in a paragraph", "first\nsecond", "p", "first\nsecond", 0],
  [
    "a soft break in a list item",
    "* first\n  second",
    "li",
    "first\nsecond",
    0,
  ],
  ["a heading with spaces", "## a   b", "h2", "a   b", 0],
  ["a hard break", "a\\\nb", "p", "a\nb", 1],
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

  it.each(KEPT_AS_WRITTEN)(
    "keeps %s as written",
    (_name, body, selector, text, lineBreaks) => {
      const element = [...renderBody(body).querySelectorAll(selector)].at(-1);

      expect(element?.textContent).toBe(text);
      expect(element?.querySelectorAll("br")).toHaveLength(lineBreaks);
    }
  );
});
